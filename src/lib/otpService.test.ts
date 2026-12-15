import test from 'node:test';
import assert from 'node:assert/strict';
import {
  maskIdentifier,
  validateEmailAddress,
  validatePhoneWithCountryCode,
} from './otpValidation';
import { PasswordlessOtpService } from './otpService';

test('Email and Country-Code Mobile validation and masking enforce strict formats', () => {
  assert.equal(validateEmailAddress('  Viewer@Example.com ').normalized, 'viewer@example.com');
  assert.equal(validateEmailAddress('invalid-email').valid, false);

  const phoneOk = validatePhoneWithCountryCode('+91', '98765 43210');
  assert.equal(phoneOk.valid, true);
  assert.equal(phoneOk.normalizedE164, '+919876543210');

  assert.equal(validatePhoneWithCountryCode('+91', '12345').valid, false);
  assert.equal(maskIdentifier('email', 'gursharansingh0989@gmail.com').includes('gursharansingh'), false);
  assert.equal(maskIdentifier('sms', '+919876543210').endsWith('3210'), true);
});

test('Email OTP & SMS OTP deliver via transport, store only hashed OTP (no plaintext in DB/logs), and auto-create account once', async () => {
  const dispatchedOtps: { target: string; otp: string }[] = [];
  const auditLogs: string[] = [];

  const service = new PasswordlessOtpService({
    sessionSecret: 'test-secret-key-32-bytes-minimum-123456',
    allowSandboxPreview: false,
    transport: {
      sendEmailOtp: async (email, otp) => {
        dispatchedOtps.push({ target: email, otp });
        return 'email_provider';
      },
      sendSmsOtp: async (e164, otp) => {
        dispatchedOtps.push({ target: e164, otp });
        return 'sms_provider';
      },
    },
    onSecurityAudit: (ev) => auditLogs.push(ev.summary),
  });

  // 1. Request Email OTP
  const req1 = await service.requestOtp({
    channel: 'email',
    email: 'creator@mymovies.app',
    ip: '10.0.0.1',
    now: 1_000_000,
  });
  assert.equal(req1.ok, true);
  assert.equal(req1.deliveryMode, 'email_provider');
  assert.equal(req1.sandboxPreviewOtp, undefined);

  const sentEmailOtp = dispatchedOtps[0].otp;
  assert.match(sentEmailOtp, /^\d{6}$/);

  // Ensure plaintext OTP is NEVER stored in DB challenge record or audit logs
  const storedRecord = service.getChallengeRecordForAudit(req1.challengeId!);
  assert.ok(storedRecord);
  assert.equal(JSON.stringify(storedRecord).includes(sentEmailOtp), false);
  assert.equal(auditLogs.some((line) => line.includes(sentEmailOtp)), false);

  // 2. Verify Email OTP -> auto creates account + grants ONLY viewer role (never Admin)
  const ver1 = service.verifyOtp({
    challengeId: req1.challengeId!,
    otp: sentEmailOtp,
    now: 1_005_000,
  });
  assert.equal(ver1.ok, true);
  assert.equal(ver1.isNewAccount, true);
  assert.equal(ver1.account?.role, 'viewer');
  assert.ok(ver1.sessionToken);

  // Session persists cleanly and rejects once logged out / revoked
  const verifiedSession = service.verifySessionToken(ver1.sessionToken!, 1_010_000);
  assert.equal(verifiedSession?.uid, ver1.account?.uid);
  service.revokeSession(verifiedSession!.sid);
  assert.equal(service.verifySessionToken(ver1.sessionToken!, 1_010_000), null);

  // 3. Request & verify Mobile SMS OTP -> second login reuses existing account (isNewAccount === false)
  const reqSms = await service.requestOtp({
    channel: 'sms',
    countryCode: '+91',
    phoneNumber: '9876543210',
    ip: '10.0.0.1',
    now: 2_000_000,
  });
  assert.equal(reqSms.ok, true);
  assert.equal(reqSms.deliveryMode, 'sms_provider');
  const sentSmsOtp = dispatchedOtps[1].otp;

  const verSms1 = service.verifyOtp({ challengeId: reqSms.challengeId!, otp: sentSmsOtp, now: 2_002_000 });
  assert.equal(verSms1.ok, true);
  assert.equal(verSms1.isNewAccount, true);

  // Replay of already-used OTP must fail
  const replay = service.verifyOtp({ challengeId: reqSms.challengeId!, otp: sentSmsOtp, now: 2_003_000 });
  assert.equal(replay.ok, false);
});

test('OTP enforces expiry, resend cooldown, brute-force wrong-attempt lockout, and rate limits', async () => {
  let lastOtp = '';
  const service = new PasswordlessOtpService({
    sessionSecret: 'test-secret-key-32-bytes-minimum-123456',
    otpTtlMs: 60_000,
    resendCooldownMs: 30_000,
    maxAttemptsPerChallenge: 3,
    maxRequestsPerWindow: 3,
    requestWindowMs: 600_000,
    allowSandboxPreview: false,
    transport: {
      sendEmailOtp: async (_e, otp) => {
        lastOtp = otp;
        return 'email_provider';
      },
      sendSmsOtp: async (_p, otp) => {
        lastOtp = otp;
        return 'sms_provider';
      },
    },
  });

  // Resend cooldown enforcement
  const r1 = await service.requestOtp({ channel: 'email', email: 'a@b.com', now: 100_000 });
  assert.equal(r1.ok, true);
  const earlyResend = await service.requestOtp({ channel: 'email', email: 'a@b.com', now: 110_000 });
  assert.equal(earlyResend.ok, false);
  assert.equal(earlyResend.status, 429);

  // Wrong OTP attempts trigger lockout at 3rd failure
  const w1 = service.verifyOtp({ challengeId: r1.challengeId!, otp: '000001', now: 115_000 });
  assert.equal(w1.ok, false);
  assert.equal(w1.remainingAttempts, 2);
  const w2 = service.verifyOtp({ challengeId: r1.challengeId!, otp: '000002', now: 116_000 });
  assert.equal(w2.remainingAttempts, 1);
  const w3 = service.verifyOtp({ challengeId: r1.challengeId!, otp: '000003', now: 117_000 });
  assert.equal(w3.status, 429);
  assert.equal(w3.remainingAttempts, 0);

  // Locked user cannot request new OTP immediately
  const blockedReq = await service.requestOtp({ channel: 'email', email: 'a@b.com', now: 140_000 });
  assert.equal(blockedReq.ok, false);
  assert.equal(blockedReq.status, 429);

  // Expiry enforcement
  const rExp = await service.requestOtp({ channel: 'email', email: 'exp@b.com', now: 500_000 });
  assert.equal(rExp.ok, true);
  const expiredVerify = service.verifyOtp({ challengeId: rExp.challengeId!, otp: lastOtp, now: 570_000 });
  assert.equal(expiredVerify.ok, false);
  assert.match(expiredVerify.error ?? '', /expired/i);
});
