import crypto from 'node:crypto';
import {
  isValidSixDigitOtp,
  maskIdentifier,
  type OtpChannel,
  validateEmailAddress,
  validatePhoneWithCountryCode,
} from './otpValidation';

export interface OtpChallengeRecord {
  challengeId: string;
  channel: OtpChannel;
  identifierKey: string; // normalized email or E.164 phone
  maskedDestination: string;
  salt: string;
  otpHash: string; // scrypt hash ONLY — plaintext OTP is NEVER stored
  createdAt: number;
  expiresAt: number;
  resendAvailableAt: number;
  attempts: number;
  maxAttempts: number;
  consumed: boolean;
}

export interface UserAccountRecord {
  uid: string;
  channel: OtpChannel;
  identifierKey: string;
  maskedIdentifier: string;
  displayName: string;
  role: 'viewer'; // OTP login ALWAYS creates/assigns standard viewer role — never Admin
  membershipPlan: 'free' | 'monthly' | 'quarterly';
  createdAt: string;
  lastLoginAt: string;
}

export interface UserSessionPayload {
  sid: string;
  uid: string;
  channel: OtpChannel;
  maskedIdentifier: string;
  displayName: string;
  role: 'viewer';
  iat: number;
  exp: number;
}

export interface OtpDeliveryTransport {
  sendEmailOtp(toEmail: string, otp: string, expiresMinutes: number): Promise<'email_provider' | 'sandbox_preview'>;
  sendSmsOtp(toE164: string, otp: string, expiresMinutes: number): Promise<'sms_provider' | 'sandbox_preview'>;
}

export interface OtpServiceOptions {
  sessionSecret?: string;
  otpTtlMs?: number;
  resendCooldownMs?: number;
  maxAttemptsPerChallenge?: number;
  maxRequestsPerWindow?: number;
  requestWindowMs?: number;
  lockoutDurationMs?: number;
  sessionTtlMs?: number;
  allowSandboxPreview?: boolean;
  transport?: OtpDeliveryTransport;
  onSecurityAudit?: (event: {
    layer: string;
    severity: 'info' | 'warning' | 'critical';
    summary: string;
    ip: string;
    blocked: boolean;
  }) => void;
}

export interface RequestOtpResult {
  ok: boolean;
  status: number;
  error?: string;
  challengeId?: string;
  channel?: OtpChannel;
  maskedDestination?: string;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  deliveryMode?: 'email_provider' | 'sms_provider' | 'sandbox_preview';
  sandboxPreviewOtp?: string;
}

export interface VerifyOtpResult {
  ok: boolean;
  status: number;
  error?: string;
  remainingAttempts?: number;
  isNewAccount?: boolean;
  sessionToken?: string;
  account?: UserAccountRecord;
  session?: UserSessionPayload;
}

export class PasswordlessOtpService {
  private readonly sessionSecret: string;
  private readonly otpTtlMs: number;
  private readonly resendCooldownMs: number;
  private readonly maxAttemptsPerChallenge: number;
  private readonly maxRequestsPerWindow: number;
  private readonly requestWindowMs: number;
  private readonly lockoutDurationMs: number;
  private readonly sessionTtlMs: number;
  private readonly allowSandboxPreview: boolean;
  private readonly transport: OtpDeliveryTransport;
  private readonly onSecurityAudit?: OtpServiceOptions['onSecurityAudit'];

  private readonly challenges = new Map<string, OtpChallengeRecord>();
  private readonly latestChallengeByIdentifier = new Map<string, string>();
  private readonly requestTimestamps = new Map<string, number[]>();
  private readonly lockouts = new Map<string, number>();
  private readonly accountsByIdentifier = new Map<string, UserAccountRecord>();
  private readonly revokedSessionIds = new Set<string>();

  constructor(options: OtpServiceOptions = {}) {
    this.sessionSecret = options.sessionSecret || crypto.randomBytes(32).toString('hex');
    this.otpTtlMs = options.otpTtlMs ?? 5 * 60 * 1000;
    this.resendCooldownMs = options.resendCooldownMs ?? 30 * 1000;
    this.maxAttemptsPerChallenge = options.maxAttemptsPerChallenge ?? 5;
    this.maxRequestsPerWindow = options.maxRequestsPerWindow ?? 5;
    this.requestWindowMs = options.requestWindowMs ?? 10 * 60 * 1000;
    this.lockoutDurationMs = options.lockoutDurationMs ?? 10 * 60 * 1000;
    this.sessionTtlMs = options.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000;
    this.allowSandboxPreview = options.allowSandboxPreview ?? false;
    this.onSecurityAudit = options.onSecurityAudit;
    this.transport = options.transport ?? {
      sendEmailOtp: async () => 'sandbox_preview',
      sendSmsOtp: async () => 'sandbox_preview',
    };
  }

  private hashOtp(otp: string, salt: string): string {
    return crypto.scryptSync(`${otp}:${salt}`, salt, 32).toString('hex');
  }

  private verifyOtpHash(otp: string, salt: string, storedHex: string): boolean {
    const candidateHex = this.hashOtp(otp, salt);
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(storedHex, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private audit(
    layer: string,
    severity: 'info' | 'warning' | 'critical',
    summary: string,
    ip: string,
    blocked: boolean
  ) {
    this.onSecurityAudit?.({ layer, severity, summary, ip, blocked });
  }

  async requestOtp(params: {
    channel: OtpChannel;
    email?: string;
    countryCode?: string;
    phoneNumber?: string;
    ip?: string;
    now?: number;
  }): Promise<RequestOtpResult> {
    const now = params.now ?? Date.now();
    const ip = params.ip ?? 'unknown';

    let identifierKey = '';
    if (params.channel === 'email') {
      const check = validateEmailAddress(params.email ?? '');
      if (!check.valid) {
        return { ok: false, status: 400, error: check.error };
      }
      identifierKey = `email:${check.normalized}`;
    } else if (params.channel === 'sms') {
      const check = validatePhoneWithCountryCode(params.countryCode ?? '', params.phoneNumber ?? '');
      if (!check.valid) {
        return { ok: false, status: 400, error: check.error };
      }
      identifierKey = `sms:${check.normalizedE164}`;
    } else {
      return { ok: false, status: 400, error: 'Unsupported login channel. Use email or sms.' };
    }

    const rawIdentifier = identifierKey.slice(identifierKey.indexOf(':') + 1);
    const maskedDestination = maskIdentifier(params.channel, rawIdentifier);

    // Check active brute-force lockout for this identifier or IP
    const idLockUntil = this.lockouts.get(identifierKey) ?? 0;
    if (idLockUntil > now) {
      const waitSec = Math.ceil((idLockUntil - now) / 1000);
      this.audit('Layer 6: OTP Anti-Brute-Force', 'warning', `Locked OTP request for ${maskedDestination}`, ip, true);
      return {
        ok: false,
        status: 429,
        error: `Too many failed attempts. Try again in ${waitSec} seconds.`,
      };
    }

    // Check resend cooldown on active challenge
    const prevChallengeId = this.latestChallengeByIdentifier.get(identifierKey);
    if (prevChallengeId) {
      const prev = this.challenges.get(prevChallengeId);
      if (prev && !prev.consumed && prev.expiresAt > now && prev.resendAvailableAt > now) {
        const waitSec = Math.ceil((prev.resendAvailableAt - now) / 1000);
        return {
          ok: false,
          status: 429,
          error: `Please wait ${waitSec}s before requesting another OTP.`,
        };
      }
    }

    // Rate limit OTP issuance per identifier + IP window
    const rateKey = `${identifierKey}|${ip}`;
    const recent = (this.requestTimestamps.get(rateKey) ?? []).filter(
      (ts) => ts > now - this.requestWindowMs
    );
    if (recent.length >= this.maxRequestsPerWindow) {
      this.lockouts.set(identifierKey, now + this.lockoutDurationMs);
      this.audit('Layer 5: OTP Rate Limit', 'critical', `OTP request rate limit exceeded for ${maskedDestination}`, ip, true);
      return {
        ok: false,
        status: 429,
        error: 'OTP request limit exceeded. Please wait before requesting another code.',
      };
    }
    recent.push(now);
    this.requestTimestamps.set(rateKey, recent);

    // Invalidate any prior unconsumed challenge for this identifier
    if (prevChallengeId) {
      const prev = this.challenges.get(prevChallengeId);
      if (prev) prev.consumed = true;
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const challengeId = crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = this.hashOtp(otp, salt);

    const record: OtpChallengeRecord = {
      challengeId,
      channel: params.channel,
      identifierKey,
      maskedDestination,
      salt,
      otpHash,
      createdAt: now,
      expiresAt: now + this.otpTtlMs,
      resendAvailableAt: now + this.resendCooldownMs,
      attempts: 0,
      maxAttempts: this.maxAttemptsPerChallenge,
      consumed: false,
    };

    this.challenges.set(challengeId, record);
    this.latestChallengeByIdentifier.set(identifierKey, challengeId);

    const expiresMinutes = Math.max(1, Math.round(this.otpTtlMs / 60_000));
    let deliveryMode: 'email_provider' | 'sms_provider' | 'sandbox_preview';
    try {
      deliveryMode =
        params.channel === 'email'
          ? await this.transport.sendEmailOtp(rawIdentifier, otp, expiresMinutes)
          : await this.transport.sendSmsOtp(rawIdentifier, otp, expiresMinutes);
    } catch (err) {
      this.challenges.delete(challengeId);
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : 'Failed to deliver OTP.',
      };
    }

    if (deliveryMode === 'sandbox_preview' && !this.allowSandboxPreview) {
      this.challenges.delete(challengeId);
      return {
        ok: false,
        status: 503,
        error:
          params.channel === 'email'
            ? 'Email OTP provider is not configured on the server (set RESEND_API_KEY in Settings > Secrets).'
            : 'SMS OTP provider is not configured on the server (set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER in Settings > Secrets).',
      };
    }

    this.audit('Layer 6: OTP Challenge Issued', 'info', `Issued ${params.channel.toUpperCase()} OTP challenge to ${maskedDestination}`, ip, false);

    return {
      ok: true,
      status: 200,
      challengeId,
      channel: params.channel,
      maskedDestination,
      expiresInSeconds: Math.floor(this.otpTtlMs / 1000),
      resendCooldownSeconds: Math.floor(this.resendCooldownMs / 1000),
      deliveryMode,
      ...(deliveryMode === 'sandbox_preview' && this.allowSandboxPreview ? { sandboxPreviewOtp: otp } : {}),
    };
  }

  verifyOtp(params: {
    challengeId: string;
    otp: string;
    ip?: string;
    now?: number;
  }): VerifyOtpResult {
    const now = params.now ?? Date.now();
    const ip = params.ip ?? 'unknown';

    if (!params.challengeId || typeof params.challengeId !== 'string') {
      return { ok: false, status: 400, error: 'Missing OTP challenge ID.' };
    }
    const cleanOtp = (params.otp ?? '').trim();
    if (!isValidSixDigitOtp(cleanOtp)) {
      return { ok: false, status: 400, error: 'Enter the 6-digit verification OTP.' };
    }

    const challenge = this.challenges.get(params.challengeId);
    if (!challenge) {
      return { ok: false, status: 400, error: 'Invalid or unknown OTP challenge. Request a new code.' };
    }
    if (challenge.consumed) {
      return { ok: false, status: 400, error: 'This OTP has already been used or replaced. Request a new code.' };
    }
    if (challenge.expiresAt <= now) {
      challenge.consumed = true;
      return { ok: false, status: 400, error: 'OTP has expired. Please request a new verification code.' };
    }

    const lockUntil = this.lockouts.get(challenge.identifierKey) ?? 0;
    if (lockUntil > now) {
      const waitSec = Math.ceil((lockUntil - now) / 1000);
      return { ok: false, status: 429, error: `Verification temporarily locked (${waitSec}s remaining).` };
    }

    const valid = this.verifyOtpHash(cleanOtp, challenge.salt, challenge.otpHash);
    if (!valid) {
      challenge.attempts += 1;
      const remaining = Math.max(0, challenge.maxAttempts - challenge.attempts);
      this.audit(
        'Layer 6: OTP Verification Failed',
        remaining === 0 ? 'critical' : 'warning',
        `Invalid OTP attempt for ${challenge.maskedDestination} (${remaining} remaining)`,
        ip,
        remaining === 0
      );
      if (challenge.attempts >= challenge.maxAttempts) {
        challenge.consumed = true;
        this.lockouts.set(challenge.identifierKey, now + this.lockoutDurationMs);
        return {
          ok: false,
          status: 429,
          remainingAttempts: 0,
          error: 'Too many wrong OTP attempts. Verification locked temporarily; request a new OTP later.',
        };
      }
      return {
        ok: false,
        status: 401,
        remainingAttempts: remaining,
        error: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      };
    }

    challenge.consumed = true;

    let account = this.accountsByIdentifier.get(challenge.identifierKey);
    let isNewAccount = false;
    const rawIdentifier = challenge.identifierKey.slice(challenge.identifierKey.indexOf(':') + 1);
    if (!account) {
      isNewAccount = true;
      const uidHash = crypto
        .createHash('sha256')
        .update(challenge.identifierKey)
        .digest('hex')
        .slice(0, 20);
      const displayName =
        challenge.channel === 'email'
          ? rawIdentifier.split('@')[0].slice(0, 40) || 'Viewer'
          : `Viewer ${rawIdentifier.slice(-4)}`;

      account = {
        uid: `otp_${challenge.channel}_${uidHash}`,
        channel: challenge.channel,
        identifierKey: challenge.identifierKey,
        maskedIdentifier: challenge.maskedDestination,
        displayName,
        // CRITICAL: Passwordless OTP ALWAYS grants standard viewer role — never Admin/Owner
        role: 'viewer',
        membershipPlan: 'free',
        createdAt: new Date(now).toISOString(),
        lastLoginAt: new Date(now).toISOString(),
      };
      this.accountsByIdentifier.set(challenge.identifierKey, account);
    } else {
      account = { ...account, lastLoginAt: new Date(now).toISOString() };
      this.accountsByIdentifier.set(challenge.identifierKey, account);
    }

    const sessionPayload: UserSessionPayload = {
      sid: crypto.randomUUID(),
      uid: account.uid,
      channel: account.channel,
      maskedIdentifier: account.maskedIdentifier,
      displayName: account.displayName,
      role: 'viewer',
      iat: now,
      exp: now + this.sessionTtlMs,
    };

    const sessionToken = this.signToken(sessionPayload);
    this.audit('Layer 1: Passwordless Login Success', 'info', `Verified ${challenge.channel.toUpperCase()} OTP for ${challenge.maskedDestination}`, ip, false);

    return {
      ok: true,
      status: 200,
      isNewAccount,
      sessionToken,
      account,
      session: sessionPayload,
    };
  }

  signToken<T extends object>(payload: T): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  verifySessionToken(token: string, now = Date.now()): UserSessionPayload | null {
    const verified = this.verifyGenericToken<UserSessionPayload>(token);
    if (!verified) return null;
    if (!verified.sid || !verified.uid || !verified.exp || verified.exp <= now) return null;
    if (this.revokedSessionIds.has(verified.sid)) return null;
    return verified;
  }

  verifyGenericToken<T>(token: string): T | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as T;
    } catch {
      return null;
    }
  }

  revokeSession(sid: string) {
    if (sid) this.revokedSessionIds.add(sid);
  }

  // Test/inspection helper: returns stored challenge metadata (confirming zero plaintext OTP exists)
  getChallengeRecordForAudit(challengeId: string): OtpChallengeRecord | undefined {
    return this.challenges.get(challengeId);
  }

  getAccountsCount(): number {
    return this.accountsByIdentifier.size;
  }

  // Safe admin diagnostic read: returns ONLY masked identifiers & plan status (never raw email/phone or OTP secrets)
  listRegisteredViewerSummaries(): Array<{
    uid: string;
    channel: OtpChannel;
    maskedIdentifier: string;
    displayName: string;
    role: 'viewer';
    membershipPlan: 'free' | 'monthly' | 'quarterly';
    createdAt: string;
    lastLoginAt: string;
  }> {
    return Array.from(this.accountsByIdentifier.values()).map((acc) => ({
      uid: acc.uid,
      channel: acc.channel,
      maskedIdentifier: acc.maskedIdentifier,
      displayName: acc.displayName,
      role: acc.role,
      membershipPlan: acc.membershipPlan,
      createdAt: acc.createdAt,
      lastLoginAt: acc.lastLoginAt,
    }));
  }
}

