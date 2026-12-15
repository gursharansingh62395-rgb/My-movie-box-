import { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, Mail, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallBanner';
import {
  COUNTRY_CODES,
  isValidSixDigitOtp,
  type OtpChannel,
  validateEmailAddress,
  validatePhoneWithCountryCode,
} from '../lib/otpValidation';

export interface AuthenticatedOtpUser {
  uid: string;
  channel: OtpChannel;
  maskedIdentifier: string;
  displayName: string;
  role: 'viewer';
  createdAt?: string;
  expiresAt: string;
}

interface PasswordlessAuthGateProps {
  onAuthenticated: (payload: { user: AuthenticatedOtpUser; isNewAccount: boolean }) => void;
}

export function PasswordlessAuthGate({ onAuthenticated }: PasswordlessAuthGateProps) {
  const [channel, setChannel] = useState<OtpChannel>('email');
  const [email, setEmail] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [step, setStep] = useState<'enter_identifier' | 'verify_otp'>('enter_identifier');
  const [challengeId, setChallengeId] = useState('');
  const [maskedDestination, setMaskedDestination] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<'email_provider' | 'sms_provider' | 'sandbox_preview' | ''>('');
  const [sandboxOtp, setSandboxOtp] = useState<string | null>(null);

  const [expiresRemaining, setExpiresRemaining] = useState(0);
  const [resendRemaining, setResendRemaining] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    if (step !== 'verify_otp') return;
    const timer = window.setInterval(() => {
      setExpiresRemaining((prev) => Math.max(0, prev - 1));
      setResendRemaining((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const requestOtpChallenge = async () => {
    setErrorMsg('');
    setStatusMsg('');

    if (channel === 'email') {
      const check = validateEmailAddress(email);
      if (!check.valid) {
        setErrorMsg(check.error ?? 'Enter a valid email address.');
        return;
      }
    } else {
      const check = validatePhoneWithCountryCode(countryCode, phoneNumber);
      if (!check.valid) {
        setErrorMsg(check.error ?? 'Enter a valid mobile number with country code.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MYMOVIES-SPA',
        },
        credentials: 'include',
        body: JSON.stringify(
          channel === 'email'
            ? { channel: 'email', email }
            : { channel: 'sms', countryCode, phoneNumber }
        ),
      });
      const data = (await resp.json()) as {
        error?: string;
        challengeId?: string;
        maskedDestination?: string;
        expiresInSeconds?: number;
        resendCooldownSeconds?: number;
        deliveryMode?: 'email_provider' | 'sms_provider' | 'sandbox_preview';
        sandboxPreviewOtp?: string;
      };

      if (!resp.ok || !data.challengeId) {
        setErrorMsg(data.error ?? 'Unable to send OTP right now.');
        return;
      }

      setChallengeId(data.challengeId);
      setMaskedDestination(data.maskedDestination ?? '');
      setExpiresRemaining(data.expiresInSeconds ?? 300);
      setResendRemaining(data.resendCooldownSeconds ?? 30);
      setDeliveryMode(data.deliveryMode ?? '');
      setSandboxOtp(data.sandboxPreviewOtp ?? null);
      setOtpInput('');
      setStep('verify_otp');
      setStatusMsg(
        channel === 'email'
          ? `Verification OTP sent to ${data.maskedDestination}.`
          : `SMS OTP sent to ${data.maskedDestination}.`
      );
    } catch {
      setErrorMsg('Network error while requesting OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void requestOtpChallenge();
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!isValidSixDigitOtp(otpInput)) {
      setErrorMsg('Please enter the 6-digit verification OTP.');
      return;
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MYMOVIES-SPA',
        },
        credentials: 'include',
        body: JSON.stringify({ challengeId, otp: otpInput.trim() }),
      });
      const data = (await resp.json()) as {
        error?: string;
        authenticated?: boolean;
        isNewAccount?: boolean;
        user?: AuthenticatedOtpUser;
      };

      if (!resp.ok || !data.authenticated || !data.user) {
        setErrorMsg(data.error ?? 'OTP verification failed.');
        return;
      }

      onAuthenticated({
        user: data.user,
        isNewAccount: Boolean(data.isNewAccount),
      });
    } catch {
      setErrorMsg('Network error while verifying OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const formatSec = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-[#f3f5fa] flex flex-col">
      <header className="h-14 border-b border-[#192235] px-4 md:px-6 flex items-center justify-between gap-3">
        <span className="text-lg font-extrabold tracking-tight text-white font-display whitespace-nowrap">
          MY MOVIES
        </span>
        <div className="flex items-center gap-3">
          <PWAInstallButton compact showAlwaysOnWeb />
          <span className="hidden sm:inline text-xs text-[#9aa8c4]">Passwordless OTP Sign In</span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-[#101624] border border-[#1f293d] rounded-2xl p-6 md:p-8 space-y-6">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-white [text-wrap:balance]">
              Sign in with Email or Mobile OTP
            </h1>
            <p className="text-sm text-[#9aa8c4] leading-relaxed">
              No password or username needed. Your account activates automatically on your first verified OTP.
            </p>
          </div>

          {step === 'enter_identifier' ? (
            <>
              {/* Strictly ONLY two login options: Email Address OR Mobile Number */}
              <div
                className="grid grid-cols-2 gap-1.5 p-1 bg-[#090d16] border border-[#1d273b] rounded-xl"
                role="tablist"
                aria-label="Passwordless login options"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={channel === 'email'}
                  onClick={() => {
                    setChannel('email');
                    setErrorMsg('');
                  }}
                  className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold min-h-[44px] ${
                    channel === 'email'
                      ? 'bg-[#6d5efc] text-white'
                      : 'text-[#9aa8c4] hover:text-white'
                  }`}
                >
                  <Mail className="w-4 h-4" aria-hidden="true" />
                  Email Address
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={channel === 'sms'}
                  onClick={() => {
                    setChannel('sms');
                    setErrorMsg('');
                  }}
                  className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold min-h-[44px] ${
                    channel === 'sms'
                      ? 'bg-[#6d5efc] text-white'
                      : 'text-[#9aa8c4] hover:text-white'
                  }`}
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                  Mobile Number
                </button>
              </div>

              <form onSubmit={handleRequestSubmit} className="space-y-4">
                {channel === 'email' ? (
                  <div>
                    <label htmlFor="otp-email-input" className="block text-xs font-medium text-[#cbd5eb] mb-1.5">
                      Email Address
                    </label>
                    <input
                      id="otp-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#090d16] border border-[#243047] text-sm text-white placeholder:text-[#6f7d99] focus:outline-none focus:border-[#6d5efc] min-h-[44px]"
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="otp-country-code" className="block text-xs font-medium text-[#cbd5eb] mb-1.5">
                        Country Code
                      </label>
                      <select
                        id="otp-country-code"
                        value={countryCode}
                        onChange={(e) => setCountryCode(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#090d16] border border-[#243047] text-sm text-white focus:outline-none focus:border-[#6d5efc] min-h-[44px]"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.dialCode}>
                            {c.country} ({c.dialCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="otp-phone-input" className="block text-xs font-medium text-[#cbd5eb] mb-1.5">
                        Mobile Number
                      </label>
                      <div className="flex gap-2">
                        <span className="px-3.5 py-2.5 rounded-xl bg-[#0b101d] border border-[#243047] text-sm font-mono text-[#cbd5eb] flex items-center shrink-0">
                          {countryCode}
                        </span>
                        <input
                          id="otp-phone-input"
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          required
                          value={phoneNumber}
                          onChange={(e) => setPhoneNumber(e.target.value)}
                          placeholder="9876543210"
                          className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#090d16] border border-[#243047] text-sm font-mono text-white placeholder:text-[#6f7d99] focus:outline-none focus:border-[#6d5efc] min-h-[44px]"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <p className="text-xs text-[#ffb3c1]" role="alert">
                    {errorMsg}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] disabled:opacity-60 text-white text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {submitting
                    ? 'Sending OTP...'
                    : channel === 'email'
                      ? 'Send Email Verification OTP'
                      : 'Send SMS Verification OTP'}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifySubmit} className="space-y-4">
              <div className="flex items-center justify-between text-xs text-[#9aa8c4]">
                <button
                  type="button"
                  onClick={() => {
                    setStep('enter_identifier');
                    setErrorMsg('');
                    setSandboxOtp(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-[#a79dff] hover:text-white min-h-[36px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Change {channel === 'email' ? 'Email' : 'Mobile Number'}
                </button>
                <span className="font-mono tabular-nums">
                  {expiresRemaining > 0 ? `Expires ${formatSec(expiresRemaining)}` : 'OTP Expired'}
                </span>
              </div>

              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5 text-xs text-[#cbd5eb]">
                Sent 6-digit code to <strong className="text-white">{maskedDestination}</strong>
              </div>

              {deliveryMode === 'sandbox_preview' && sandboxOtp && (
                <div
                  className="bg-[#141b2e] border border-[#3a4775] rounded-xl p-3.5 space-y-1.5"
                  data-testid="sandbox-otp-notice"
                >
                  <div className="text-xs font-semibold text-[#c4bfff]">
                    Preview Test OTP (Live Email/SMS secrets not configured yet)
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base font-mono font-bold tracking-widest text-white">
                      {sandboxOtp}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOtpInput(sandboxOtp)}
                      className="px-2.5 py-1 rounded-lg bg-[#243054] text-xs font-medium text-white hover:bg-[#31406e]"
                    >
                      Fill Code
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="otp-code-input" className="block text-xs font-medium text-[#cbd5eb] mb-1.5">
                  Enter 6-Digit OTP
                </label>
                <div className="relative">
                  <KeyRound
                    className="w-4 h-4 text-[#7c8aa6] absolute left-3.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="otp-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    required
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit code"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#090d16] border border-[#243047] text-base font-mono tracking-widest text-white focus:outline-none focus:border-[#6d5efc] min-h-[44px]"
                  />
                </div>
              </div>

              {statusMsg && <p className="text-xs text-[#86efac]">{statusMsg}</p>}
              {errorMsg && (
                <p className="text-xs text-[#ffb3c1]" role="alert">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || expiresRemaining <= 0}
                className="w-full py-2.5 px-4 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] disabled:opacity-60 text-white text-sm font-semibold transition-colors min-h-[44px]"
              >
                {submitting ? 'Verifying OTP...' : 'Verify OTP & Continue'}
              </button>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={submitting || resendRemaining > 0}
                  onClick={() => void requestOtpChallenge()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#a79dff] disabled:text-[#6e7c99] min-h-[36px]"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  {resendRemaining > 0 ? `Resend OTP in ${resendRemaining}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}

          <div className="pt-3 border-t border-[#192235] space-y-2 text-xs text-[#8c9ab5]">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[#8b7cff] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                OTPs are cryptographically hashed, expire in 5 minutes, and are rate-limited against brute-force attempts.
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span>MY MOVIES · Official Streaming App</span>
              <div className="flex items-center gap-3">
                <a href="/download.html" className="text-[#86efac] hover:text-white underline">
                  Download App &amp; Kit
                </a>
                <a href="/official.html" className="text-[#a79dff] hover:text-white underline">
                  Official Website
                </a>
              </div>
            </div>
          </div>
        </div>
      </main>
      <OfflineIndicator />
    </div>
  );
}
