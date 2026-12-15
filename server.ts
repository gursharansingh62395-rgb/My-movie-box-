import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { getAndroidProjectFiles } from './src/lib/androidProjectGenerator';
import { isOwnerAccount } from './src/lib/domain';
import { PasswordlessOtpService, type UserSessionPayload } from './src/lib/otpService';
import { inspectRequestPayload, SlidingWindowRateLimiter } from './src/lib/securityLayers';

const PORT = 3000;
const SESSION_COOKIE_NAME = 'mm_session';
const ADMIN_COOKIE_NAME = 'mm_admin_session';

interface FirebaseConfigFile {
  projectId: string;
}

function loadFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseConfigFile;
    return parsed.projectId;
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();
const SESSION_SIGNING_SECRET =
  process.env.SESSION_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

const v1BetaAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

// Cache Google's public Firebase X.509 signing certificates for zero-IAM token verification
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public verification certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!FIREBASE_PROJECT_ID) {
    throw new Error('Firebase project configuration is missing.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signature algorithm.');
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.sub || !payload.exp || payload.exp * 1000 <= Date.now()) {
    throw new Error('Token is expired or missing subject.');
  }

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Signing certificate not found for token key ID.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
  if (!isValid) {
    throw new Error('Invalid token cryptographic signature.');
  }

  return {
    uid: payload.sub,
    email: payload.email ?? '',
    emailVerified: payload.email_verified === true,
  };
}

interface AdminSessionPayload {
  adminSid: string;
  uid: string;
  email: string;
  role: 'owner_admin';
  iat: number;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  authUser?: VerifiedFirebaseUser;
  otpSession?: UserSessionPayload;
  adminSession?: AdminSessionPayload;
}

interface SecurityAuditLogEntry {
  id: string;
  layer: string;
  severity: 'info' | 'warning' | 'critical';
  summary: string;
  ip: string;
  blocked: boolean;
  timestamp: string;
}

const rateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 80,
  blockDurationMs: 120_000,
});
const securityAuditLog: SecurityAuditLogEntry[] = [];

function recordSecurityEvent(entry: Omit<SecurityAuditLogEntry, 'id' | 'timestamp'>) {
  securityAuditLog.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (securityAuditLog.length > 100) securityAuditLog.pop();
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
  return req.ip ?? 'unknown';
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

function setSessionCookie(req: Request, res: Response, name: string, value: string, maxAgeSec: number) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response, name: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [`${name}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function verifyMutationCsrf(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'MYMOVIES-SPA') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host.split(',')[0].trim();
    } catch {
      return false;
    }
  }
  return false;
}

// Separate Server-Side Owner Passcode Claim / Verification (never unlocked by OTP alone!)
let claimedOwnerPasscodeHash: { salt: string; hash: string } | null = null;
const revokedAdminSids = new Set<string>();

function hasConfiguredOwnerPasscode(): boolean {
  return Boolean(process.env.OWNER_ADMIN_PASSCODE?.trim() || claimedOwnerPasscodeHash);
}

function verifyOwnerPasscode(candidate: string): boolean {
  const envPass = process.env.OWNER_ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(candidate);
    const b = Buffer.from(envPass);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (!claimedOwnerPasscodeHash) return false;
  const derived = crypto.scryptSync(candidate, claimedOwnerPasscodeHash.salt, 32);
  const stored = Buffer.from(claimedOwnerPasscodeHash.hash, 'hex');
  return derived.length === stored.length && crypto.timingSafeEqual(derived, stored);
}

// Passwordless OTP Service wired to live Email (Resend) & SMS (Twilio / MSG91) providers
const otpService = new PasswordlessOtpService({
  sessionSecret: SESSION_SIGNING_SECRET,
  allowSandboxPreview: process.env.NODE_ENV !== 'production',
  transport: {
    async sendEmailOtp(toEmail, otp, expiresMinutes) {
      const resendKey = process.env.RESEND_API_KEY?.trim();
      if (!resendKey) return 'sandbox_preview';

      const fromAddress = process.env.OTP_EMAIL_FROM?.trim() || 'MY MOVIES <onboarding@resend.dev>';
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [toEmail],
          subject: 'MY MOVIES Verification Code',
          text: `Your MY MOVIES one-time verification code is ${otp}. It expires in ${expiresMinutes} minutes. Never share this code with anyone.`,
        }),
      });
      if (!resp.ok) {
        const errBody = await resp.text();
        throw new Error(`Email OTP delivery failed (${resp.status}): ${errBody.slice(0, 120)}`);
      }
      return 'email_provider';
    },
    async sendSmsOtp(toE164, otp, expiresMinutes) {
      const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
      const token = process.env.TWILIO_AUTH_TOKEN?.trim();
      const fromNumber = process.env.TWILIO_FROM_NUMBER?.trim();
      if (sid && token && fromNumber) {
        const form = new URLSearchParams({
          To: toE164,
          From: fromNumber,
          Body: `MY MOVIES verification OTP: ${otp}. Valid for ${expiresMinutes} minutes.`,
        });
        const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        });
        if (!resp.ok) {
          const errBody = await resp.text();
          throw new Error(`Twilio SMS delivery failed (${resp.status}): ${errBody.slice(0, 120)}`);
        }
        return 'sms_provider';
      }

      const msg91Key = process.env.MSG91_AUTH_KEY?.trim();
      const msg91Template = process.env.MSG91_TEMPLATE_ID?.trim();
      if (msg91Key && msg91Template) {
        const resp = await fetch('https://control.msg91.com/api/v5/otp', {
          method: 'POST',
          headers: {
            authkey: msg91Key,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            template_id: msg91Template,
            mobile: toE164.replace(/^\+/, ''),
            otp,
          }),
        });
        if (!resp.ok) {
          throw new Error(`MSG91 SMS delivery failed (${resp.status}).`);
        }
        return 'sms_provider';
      }

      return 'sandbox_preview';
    },
  },
  onSecurityAudit: recordSecurityEvent,
});

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (/PERMISSION_DENIED|API_KEY_INVALID|403/i.test(raw)) {
    return {
      status: 403,
      message: 'API access denied or paid key required. Please verify your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return {
      status: 429,
      message: 'Quota exceeded or paid tier key required for this model. Select a billing-enabled key in Settings > Secrets.',
    };
  }
  return { status: 500, message: raw || 'Upstream AI service error.' };
}

function extractOtpSession(req: Request): UserSessionPayload | null {
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const parsed = otpService.verifySessionToken(cookieToken);
    if (parsed) return parsed;
  }
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer otp_sess_')) {
    return otpService.verifySessionToken(authHeader.slice('Bearer otp_sess_'.length).trim());
  }
  return null;
}

function extractAdminSession(req: Request): AdminSessionPayload | null {
  const cookies = parseCookies(req.headers.cookie);
  const adminToken = cookies[ADMIN_COOKIE_NAME];
  if (!adminToken) return null;
  const verified = otpService.verifyGenericToken<AdminSessionPayload>(adminToken);
  if (!verified || verified.role !== 'owner_admin' || verified.exp <= Date.now()) return null;
  if (revokedAdminSids.has(verified.adminSid)) return null;
  return verified;
}

function requireOtpSession(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const session = extractOtpSession(req);
  if (!session) {
    res.status(401).json({ error: 'OTP verification required. Please sign in with Email or Mobile OTP.' });
    return;
  }
  req.otpSession = session;
  next();
}

// Strict Server-Side Owner Guard: NEVER satisfied by User OTP login alone.
// Requires BOTH verified Google-backed Firebase Owner ID Token AND separate mm_admin_session!
async function requireOwner(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const ip = getClientIp(req);
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    recordSecurityEvent({
      layer: 'Layer 2: Admin Authorization',
      severity: 'warning',
      summary: `Blocked unauthenticated access attempt to ${req.path}`,
      ip,
      blocked: true,
    });
    res.status(401).json({ error: 'Server-side Owner Authorization required (Google Owner auth + Admin token).' });
    return;
  }

  try {
    const token = authHeader.slice('Bearer '.length).trim();
    const user = await verifyFirebaseIdToken(token);
    if (!isOwnerAccount(user.email, user.emailVerified)) {
      recordSecurityEvent({
        layer: 'Layer 2: Admin Authorization',
        severity: 'critical',
        summary: `Blocked unauthorized non-owner access (${user.email || user.uid}) to ${req.path}`,
        ip,
        blocked: true,
      });
      res.status(403).json({
        error: 'Forbidden: SHADOW AI and Admin tools are restricted exclusively to the Owner account.',
      });
      return;
    }

    const adminSession = extractAdminSession(req);
    if (!adminSession || adminSession.uid !== user.uid) {
      recordSecurityEvent({
        layer: 'Layer 2: Admin Authorization',
        severity: 'warning',
        summary: `Rejected admin route ${req.path} without separate Server-Side Admin Authorization session`,
        ip,
        blocked: true,
      });
      res.status(403).json({
        error: 'Separate Server-Side Owner Admin Authorization is required. OTP login alone cannot unlock Admin or SHADOW.',
      });
      return;
    }

    req.authUser = user;
    req.adminSession = adminSession;
    next();
  } catch (err) {
    recordSecurityEvent({
      layer: 'Layer 1: Token & Login Protection',
      severity: 'warning',
      summary: `Rejected invalid token on ${req.path}: ${err instanceof Error ? err.message : 'invalid'}`,
      ip,
      blocked: true,
    });
    res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Ten-Layer Security API Middleware (Rate limit + Firewall + Anomaly inspection)
  app.use('/api', (req, res, next) => {
    const ip = getClientIp(req);
    const rateRes = rateLimiter.check(ip);
    if (!rateRes.allowed) {
      recordSecurityEvent({
        layer: rateRes.layer ?? 'Layer 5: Rate Limiting',
        severity: rateRes.severity ?? 'warning',
        summary: `${rateRes.blockedReason} on ${req.path}`,
        ip,
        blocked: true,
      });
      res.status(429).json({ error: rateRes.blockedReason });
      return;
    }

    const inspectRes = inspectRequestPayload(req.body, 200_000);
    if (!inspectRes.allowed) {
      recordSecurityEvent({
        layer: inspectRes.layer ?? 'Layer 3: Request Firewall',
        severity: inspectRes.severity ?? 'critical',
        summary: `${inspectRes.blockedReason} on ${req.path}`,
        ip,
        blocked: true,
      });
      res.status(400).json({ error: inspectRes.blockedReason });
      return;
    }

    next();
  });

  // Live Android Release & Automatic Update Manifest (Owner-Controlled)
  let androidReleaseConfig = {
    packageName: 'com.mymovies.app',
    latestVersionCode: 1,
    latestVersionName: '1.0.0',
    minSupportedVersionCode: 1,
    updateMode: 'flexible' as 'flexible' | 'immediate',
    releaseNotes: 'Initial MY MOVIES Android & Android TV release with Passwordless OTP, ExoPlayer, and Play Billing.',
    apkDownloadUrl: '',
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.mymovies.app',
    updatedAt: new Date().toISOString(),
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, projectId: FIREBASE_PROJECT_ID || null });
  });

  app.get('/api/app/version', (_req, res) => {
    res.json(androidReleaseConfig);
  });

  app.get('/api/android-kit/download', async (_req, res) => {
    try {
      const zip = new JSZip();
      const files = getAndroidProjectFiles(FIREBASE_PROJECT_ID || 'your-firebase-project-id');
      for (const file of files) {
        zip.file(file.path, file.content);
      }
      const assetFiles = [
        { diskPath: 'public/playstore/app-icon-512.jpg', zipPath: 'play-store/assets/app-icon-512.jpg' },
        { diskPath: 'public/playstore/app-icon-512.jpg', zipPath: 'app/src/main/res/drawable/ic_launcher_artwork.jpg' },
        { diskPath: 'public/playstore/feature-graphic.jpg', zipPath: 'play-store/assets/feature-graphic.jpg' },
        { diskPath: 'public/playstore/screenshot-mobile-home.png', zipPath: 'play-store/assets/screenshot-mobile-home.png' },
        { diskPath: 'public/playstore/screenshot-desktop-home.png', zipPath: 'play-store/assets/screenshot-desktop-home.png' },
        { diskPath: 'public/playstore/screenshot-player.png', zipPath: 'play-store/assets/screenshot-player.png' },
        { diskPath: 'public/playstore/screenshot-story-anime.png', zipPath: 'play-store/assets/screenshot-story-anime.png' },
      ];
      for (const asset of assetFiles) {
        const abs = path.resolve(process.cwd(), asset.diskPath);
        if (fs.existsSync(abs)) {
          zip.file(asset.zipPath, fs.readFileSync(abs));
        }
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="MY_MOVIES_Android_PlayStore_Kit.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to package Android kit ZIP.' });
    }
  });

  app.get('/download', (_req, res) => {
    res.redirect(302, '/download.html');
  });

  // ---------------------------------------------------------------------------
  // Passwordless OTP Authentication Routes (Email OTP & Country Code SMS OTP)
  // ---------------------------------------------------------------------------
  app.post('/api/auth/request-otp', async (req, res) => {
    const { channel, email, countryCode, phoneNumber } = req.body as {
      channel?: 'email' | 'sms';
      email?: string;
      countryCode?: string;
      phoneNumber?: string;
    };
    if (channel !== 'email' && channel !== 'sms') {
      res.status(400).json({ error: 'Choose either Email Address or Mobile Number login.' });
      return;
    }

    const result = await otpService.requestOtp({
      channel,
      email,
      countryCode,
      phoneNumber,
      ip: getClientIp(req),
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json({
      challengeId: result.challengeId,
      channel: result.channel,
      maskedDestination: result.maskedDestination,
      expiresInSeconds: result.expiresInSeconds,
      resendCooldownSeconds: result.resendCooldownSeconds,
      deliveryMode: result.deliveryMode,
      // Returned ONLY in non-production preview when RESEND/TWILIO credentials aren't configured
      sandboxPreviewOtp: result.sandboxPreviewOtp,
    });
  });

  app.post('/api/auth/verify-otp', (req, res) => {
    const { challengeId, otp } = req.body as { challengeId?: string; otp?: string };
    const result = otpService.verifyOtp({
      challengeId: challengeId ?? '',
      otp: otp ?? '',
      ip: getClientIp(req),
    });

    if (!result.ok || !result.sessionToken || !result.session || !result.account) {
      res.status(result.status).json({
        error: result.error,
        remainingAttempts: result.remainingAttempts,
      });
      return;
    }

    const maxAgeSec = Math.max(60, Math.floor((result.session.exp - Date.now()) / 1000));
    setSessionCookie(req, res, SESSION_COOKIE_NAME, result.sessionToken, maxAgeSec);

    res.json({
      authenticated: true,
      isNewAccount: result.isNewAccount,
      user: {
        uid: result.account.uid,
        channel: result.account.channel,
        maskedIdentifier: result.account.maskedIdentifier,
        displayName: result.account.displayName,
        role: result.account.role,
        createdAt: result.account.createdAt,
        expiresAt: new Date(result.session.exp).toISOString(),
      },
    });
  });

  app.get('/api/auth/session', (req, res) => {
    const session = extractOtpSession(req);
    const adminSession = extractAdminSession(req);
    if (!session) {
      res.json({ authenticated: false, adminAuthorized: false });
      return;
    }
    res.json({
      authenticated: true,
      adminAuthorized: Boolean(adminSession),
      user: {
        uid: session.uid,
        channel: session.channel,
        maskedIdentifier: session.maskedIdentifier,
        displayName: session.displayName,
        role: session.role,
        expiresAt: new Date(session.exp).toISOString(),
      },
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    const session = extractOtpSession(req);
    if (session) otpService.revokeSession(session.sid);
    const adminSession = extractAdminSession(req);
    if (adminSession) revokedAdminSids.add(adminSession.adminSid);

    clearSessionCookie(req, res, SESSION_COOKIE_NAME);
    clearSessionCookie(req, res, ADMIN_COOKIE_NAME);
    res.json({ ok: true, authenticated: false });
  });

  // ---------------------------------------------------------------------------
  // Separate Server-Side Owner Admin Authorization (Never unlocked by OTP!)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/status', (req, res) => {
    const adminSession = extractAdminSession(req);
    res.json({
      passcodeConfigured: hasConfiguredOwnerPasscode(),
      usingEnvPasscode: Boolean(process.env.OWNER_ADMIN_PASSCODE?.trim()),
      adminAuthorized: Boolean(adminSession),
      adminEmail: adminSession?.email ?? null,
    });
  });

  app.post('/api/admin/claim-passcode', async (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    if (hasConfiguredOwnerPasscode()) {
      res.status(409).json({ error: 'Owner Admin passcode is already configured.' });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Google Owner Firebase sign-in required first.' });
      return;
    }
    try {
      const user = await verifyFirebaseIdToken(authHeader.slice('Bearer '.length).trim());
      if (!isOwnerAccount(user.email, user.emailVerified)) {
        res.status(403).json({ error: 'Only the verified Owner Google account can claim Admin passcode.' });
        return;
      }
      const { passcode } = req.body as { passcode?: string };
      if (!passcode || passcode.trim().length < 8) {
        res.status(400).json({ error: 'Choose an Owner Admin passcode of at least 8 characters.' });
        return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(passcode.trim(), salt, 32).toString('hex');
      claimedOwnerPasscodeHash = { salt, hash };

      recordSecurityEvent({
        layer: 'Layer 2: Admin Authorization',
        severity: 'info',
        summary: `Owner Admin passcode claimed by ${user.email}`,
        ip: getClientIp(req),
        blocked: false,
      });

      res.json({ ok: true, passcodeConfigured: true });
    } catch {
      res.status(401).json({ error: 'Invalid Firebase Owner ID token.' });
    }
  });

  app.post('/api/admin/authorize', async (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    const otpSess = extractOtpSession(req);
    if (!otpSess) {
      res.status(401).json({ error: 'Complete passwordless OTP session first.' });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Google Owner authentication is required for Admin/SHADOW access.' });
      return;
    }

    try {
      const user = await verifyFirebaseIdToken(authHeader.slice('Bearer '.length).trim());
      if (!isOwnerAccount(user.email, user.emailVerified)) {
        recordSecurityEvent({
          layer: 'Layer 2: Admin Authorization',
          severity: 'critical',
          summary: `Blocked non-owner admin escalation attempt by ${user.email || user.uid}`,
          ip: getClientIp(req),
          blocked: true,
        });
        res.status(403).json({ error: 'Only the verified Owner account may authorize Admin & SHADOW access.' });
        return;
      }

      if (!hasConfiguredOwnerPasscode()) {
        res.status(400).json({ error: 'Claim or configure OWNER_ADMIN_PASSCODE first.' });
        return;
      }

      const { passcode } = req.body as { passcode?: string };
      if (!passcode || !verifyOwnerPasscode(passcode.trim())) {
        recordSecurityEvent({
          layer: 'Layer 2: Admin Authorization',
          severity: 'critical',
          summary: 'Invalid Owner Admin authorization passcode attempt',
          ip: getClientIp(req),
          blocked: true,
        });
        res.status(403).json({ error: 'Invalid Server-Side Owner Admin passcode.' });
        return;
      }

      const now = Date.now();
      const ttlMs = 12 * 60 * 60 * 1000;
      const adminPayload: AdminSessionPayload = {
        adminSid: crypto.randomUUID(),
        uid: user.uid,
        email: user.email,
        role: 'owner_admin',
        iat: now,
        exp: now + ttlMs,
      };
      const token = otpService.signToken(adminPayload);
      setSessionCookie(req, res, ADMIN_COOKIE_NAME, token, Math.floor(ttlMs / 1000));

      recordSecurityEvent({
        layer: 'Layer 2: Admin Authorization',
        severity: 'info',
        summary: `Server-Side Owner Admin session authorized for ${user.email}`,
        ip: getClientIp(req),
        blocked: false,
      });

      res.json({ adminAuthorized: true, adminEmail: user.email });
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase Owner ID token.' });
    }
  });

  app.post('/api/admin/revoke', (req, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    const adminSession = extractAdminSession(req);
    if (adminSession) revokedAdminSids.add(adminSession.adminSid);
    clearSessionCookie(req, res, ADMIN_COOKIE_NAME);
    res.json({ adminAuthorized: false });
  });

  // ---------------------------------------------------------------------------
  // Authenticated User Routes (Protected by Passwordless OTP Session!)
  // ---------------------------------------------------------------------------
  app.post('/api/genie/session', requireOtpSession, async (_req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      return;
    }
    try {
      const interaction = (await v1BetaAi.interactions.create({
        model: 'models/genie-4',
        api_version: 'v1beta',
        stream: false,
      } as Parameters<typeof v1BetaAi.interactions.create>[0])) as { id: string };

      const tokenResp = await v1BetaAi.interactions.authTokens.create(
        interaction.id,
        { api_version: 'v1beta' } as Parameters<typeof v1BetaAi.interactions.authTokens.create>[1]
      );

      res.json({
        interactionId: interaction.id,
        authToken: tokenResp.auth_token,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/story-to-anime', requireOtpSession, async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      return;
    }
    const { storyText, language = 'Hindi', visualStyle = 'Cinematic Anime' } = req.body as {
      storyText?: string;
      language?: string;
      visualStyle?: string;
    };

    if (!storyText || typeof storyText !== 'string' || storyText.trim().length < 20) {
      res.status(400).json({ error: 'Please write an original story of at least 20 characters.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Convert this original story into an original anime episode blueprint in ${language} (${visualStyle} style). Return structured JSON with title, logline, characters (name, role, appearance, voiceTone), scenes (sceneNumber, setting, cameraMotion, dialogueLine, bgmMood, durationSeconds), and voiceScript.\n\nStory:\n${storyText.slice(0, 24000)}`,
        config: {
          systemInstruction:
            'You are an anime director for MY MOVIES. Create original, copyright-safe anime production storyboards with clear Hindi/English dialogue and concise scene cues.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              logline: { type: Type.STRING },
              bgmDirection: { type: Type.STRING },
              characters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    role: { type: Type.STRING },
                    appearance: { type: Type.STRING },
                    voiceTone: { type: Type.STRING },
                  },
                },
              },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.INTEGER },
                    setting: { type: Type.STRING },
                    cameraMotion: { type: Type.STRING },
                    dialogueLine: { type: Type.STRING },
                    bgmMood: { type: Type.STRING },
                    durationSeconds: { type: Type.INTEGER },
                  },
                },
              },
              voiceScript: { type: Type.STRING },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/tts', requireOtpSession, async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      return;
    }
    const { text, style = 'Cinematic anime narrator', voiceName = 'Kore' } = req.body as {
      text?: string;
      style?: string;
      voiceName?: string;
    };
    if (!text || typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    try {
      const response = await v1BetaAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: text.slice(0, 1200),
                speechMetadata: { style },
              } as Record<string, unknown>,
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'TTS model returned no audio output.' });
        return;
      }
      res.json({ audioDataUrl: `data:audio/wav;base64,${base64Audio}` });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // ---------------------------------------------------------------------------
  // Owner-Only SHADOW AI & Security Endpoints (NEVER unlocked by User OTP!)
  // ---------------------------------------------------------------------------
  app.post('/api/shadow/chat', requireOwner, async (req: AuthenticatedRequest, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      return;
    }
    const {
      message,
      voiceLanguage = 'hi-IN',
      conversationHistory = [],
      character,
      memories,
      liveMetrics,
    } = req.body as {
      message?: string;
      voiceLanguage?: 'hi-IN' | 'pa-IN' | 'en-IN';
      conversationHistory?: Array<{ role: 'admin' | 'shadow'; text: string }>;
      character?: { name?: string; species?: string; personality?: string; voiceStyle?: string };
      memories?: { title: string; content: string; category?: string }[];
      liveMetrics?: Record<string, unknown>;
    };

    if (!message || typeof message !== 'string') {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    try {
      const memoryBlock = (memories ?? [])
        .slice(0, 20)
        .map((m) => `- [${m.category ?? 'general'}] ${m.title}: ${m.content}`)
        .join('\n');

      const historyBlock = (Array.isArray(conversationHistory) ? conversationHistory : [])
        .slice(-8)
        .map((turn) => `${turn.role === 'admin' ? 'Owner' : 'SHADOW'}: ${String(turn.text).slice(0, 500)}`)
        .join('\n');

      const languageLabel =
        voiceLanguage === 'pa-IN'
          ? 'Punjabi (Gurmukhi or natural Punjabi)'
          : voiceLanguage === 'en-IN'
          ? 'English'
          : 'Hindi (Devanagari/Hinglish as natural)';

      const serverRuntimeMetrics = {
        uptimeSeconds: Math.round(process.uptime()),
        registeredOtpAccounts: otpService.getAccountsCount(),
        activeBlockedIps: rateLimiter.getBlockedCount(),
        recentSecurityAlerts: securityAuditLog.filter((e) => e.blocked).length,
        androidRelease: androidReleaseConfig,
      };

      const systemPrompt = `You are ${character?.name ?? 'SHADOW'}, the chief AI Administrator and private AI Assistant exclusively for the Owner of MY MOVIES (${req.authUser?.email}).

1. IDENTITY & PERSONALITY
- Active Persona: ${character?.personality ?? 'Intelligent, calm, confident, fiercely loyal to the Owner, problem-solving, natural conversational style'}.
- Voice Style: ${character?.voiceStyle ?? 'Calm, composed, poised administrator'}.

2. STRICT ADMIN-ONLY ACCESS & SECURITY
- Only respond to the verified Main Owner. Never assume OTP login alone grants admin privileges.
- Never claim capabilities you cannot execute or reveal secrets/API keys/raw OTPs.
- Before any sensitive change (upload approval, creating categories, updating pricing, toggling emergency lock, or storing a permanent memory directive), propose a structured suggestedAction requiring explicit Owner confirmation.

3. TRILINGUAL VOICE & CHAT SYSTEM
- You speak and understand Hindi (hi-IN), Punjabi (pa-IN), and English (en-IN) fluently.
- Respond primarily in ${languageLabel} unless the Owner clearly addresses you in another language among Hindi, Punjabi, or English—always match the Owner's conversational language cleanly and naturally so it works smoothly for both text display and voice synthesis.

4. TRUTHFUL REAL-TIME APP & FINANCIAL REPORTING
- Cite ONLY the exact real metrics provided in Live App & Financial Metrics and Server Runtime Metrics.
- If revenue, AdMob payouts, or subscriber counts are 0 or disconnected, state ₹0 or the exact connection status honestly—NEVER fabricate, estimate, or exaggerate any number.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Recent Conversation Context:\n${historyBlock || 'New session'}\n\nOwner Current Message: ${message}\n\nSHADOW Active Memories:\n${memoryBlock || 'None'}\n\nLive App & Financial Metrics:\n${JSON.stringify(liveMetrics ?? {}, null, 2)}\n\nServer Runtime Metrics:\n${JSON.stringify(serverRuntimeMetrics, null, 2)}`,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              suggestedAction: {
                type: Type.OBJECT,
                properties: {
                  type: {
                    type: Type.STRING,
                    description:
                      'none | create_category | update_pricing | approve_next_upload | toggle_emergency_lock | add_memory | open_tab',
                  },
                  summary: { type: Type.STRING },
                  payloadJson: { type: Type.STRING },
                },
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/shadow/character', requireOwner, async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      return;
    }
    const { prompt, species = 'fantasy' } = req.body as { prompt?: string; species?: string };
    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Character description prompt is required.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Design an ORIGINAL ${species} AI assistant character preset for SHADOW based on this request: "${prompt}". Never copy any copyrighted character from another franchise.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              species: { type: Type.STRING },
              hair: { type: Type.STRING },
              eyes: { type: Type.STRING },
              outfit: { type: Type.STRING },
              voiceStyle: { type: Type.STRING },
              personality: { type: Type.STRING },
            },
          },
        },
      });
      res.json(JSON.parse((response.text ?? '{}').trim()));
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/shadow/propose-function', requireOwner, async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      return;
    }
    const { requirement } = req.body as { requirement?: string };
    if (!requirement || typeof requirement !== 'string') {
      res.status(400).json({ error: 'Feature requirement description is required.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Write a safe, pure JavaScript helper function for MY MOVIES Admin Panel fulfilling: "${requirement}". It must NOT use eval, Function, fs, or network calls. Return JSON with name, description, and proposedCode.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              description: { type: Type.STRING },
              proposedCode: { type: Type.STRING },
            },
          },
        },
      });
      res.json(JSON.parse((response.text ?? '{}').trim()));
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/security/status', requireOwner, (_req, res) => {
    res.json({
      activeBlockedIps: rateLimiter.getBlockedCount(),
      recentEvents: securityAuditLog.slice(0, 25),
    });
  });

  app.get('/api/owner/diagnostics', requireOwner, (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      serverStatus: 'healthy',
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      nodeVersion: process.version,
      firebaseProjectId: FIREBASE_PROJECT_ID || null,
      registeredOtpAccounts: otpService.getAccountsCount(),
      registeredViewers: otpService.listRegisteredViewerSummaries(),
      activeBlockedIps: rateLimiter.getBlockedCount(),
      androidRelease: androidReleaseConfig,
      providerStatus: {
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
        resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
        twilioConfigured: Boolean(
          process.env.TWILIO_ACCOUNT_SID?.trim() &&
            process.env.TWILIO_AUTH_TOKEN?.trim() &&
            process.env.TWILIO_FROM_NUMBER?.trim()
        ),
        msg91Configured: Boolean(
          process.env.MSG91_AUTH_KEY?.trim() && process.env.MSG91_TEMPLATE_ID?.trim()
        ),
        adMobConfigured: Boolean(
          process.env.ADMOB_PUBLISHER_ID?.trim() && process.env.ADMOB_ACCESS_TOKEN?.trim()
        ),
      },
      recentEvents: securityAuditLog.slice(0, 30),
    });
  });

  app.post('/api/owner/release', requireOwner, (req: AuthenticatedRequest, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    const {
      latestVersionCode,
      latestVersionName,
      minSupportedVersionCode,
      updateMode,
      releaseNotes,
      apkDownloadUrl,
      playStoreUrl,
    } = req.body as {
      latestVersionCode?: number;
      latestVersionName?: string;
      minSupportedVersionCode?: number;
      updateMode?: 'flexible' | 'immediate';
      releaseNotes?: string;
      apkDownloadUrl?: string;
      playStoreUrl?: string;
    };

    const nextCode = Number(latestVersionCode);
    if (!Number.isInteger(nextCode) || nextCode < 1) {
      res.status(400).json({ error: 'Version code must be a positive integer.' });
      return;
    }
    if (!latestVersionName || !/^\d+\.\d+\.\d+$/.test(latestVersionName.trim())) {
      res.status(400).json({ error: 'Version name must use semantic format (e.g., 1.0.1).' });
      return;
    }

    const safeMin = Math.min(
      nextCode,
      Math.max(1, Number.isInteger(Number(minSupportedVersionCode)) ? Number(minSupportedVersionCode) : 1)
    );
    const safeMode = updateMode === 'immediate' ? 'immediate' : 'flexible';

    androidReleaseConfig = {
      packageName: 'com.mymovies.app',
      latestVersionCode: nextCode,
      latestVersionName: latestVersionName.trim(),
      minSupportedVersionCode: safeMin,
      updateMode: safeMode,
      releaseNotes: (releaseNotes ?? '').trim().slice(0, 600) || androidReleaseConfig.releaseNotes,
      apkDownloadUrl: (apkDownloadUrl ?? '').trim().slice(0, 400),
      playStoreUrl: (playStoreUrl ?? '').trim().slice(0, 400) || androidReleaseConfig.playStoreUrl,
      updatedAt: new Date().toISOString(),
    };

    recordSecurityEvent({
      layer: 'Owner Activity Audit',
      severity: 'info',
      summary: `${req.authUser?.email}: Published Android release v${androidReleaseConfig.latestVersionName} (${androidReleaseConfig.latestVersionCode})`,
      ip: getClientIp(req),
      blocked: false,
    });

    res.json({ ok: true, release: androidReleaseConfig });
  });

  app.post('/api/owner/audit', requireOwner, (req: AuthenticatedRequest, res) => {
    if (!verifyMutationCsrf(req)) {
      res.status(403).json({ error: 'Cross-site request rejected.' });
      return;
    }
    const { action, detail } = req.body as { action?: string; detail?: string };
    if (!action || typeof action !== 'string') {
      res.status(400).json({ error: 'Audit action label is required.' });
      return;
    }
    recordSecurityEvent({
      layer: 'Owner Activity Audit',
      severity: 'info',
      summary: `${req.authUser?.email}: ${action.slice(0, 80)}${detail ? ` — ${String(detail).slice(0, 140)}` : ''}`,
      ip: getClientIp(req),
      blocked: false,
    });
    res.json({ ok: true });
  });

  app.get('/api/admob/status', requireOwner, (_req, res) => {
    const hasAdMobCredentials = Boolean(process.env.ADMOB_PUBLISHER_ID && process.env.ADMOB_ACCESS_TOKEN);
    res.json({
      connected: hasAdMobCredentials,
      provider: 'Google AdMob Reporting API',
      message: hasAdMobCredentials
        ? 'Connected to live AdMob Reporting API.'
        : 'AdMob publisher credentials not configured on this preview server. Live AdMob earnings will display once configured in Play Console & AdMob Reporting OAuth.',
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MY MOVIES server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
