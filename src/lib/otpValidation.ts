export interface CountryCodeOption {
  code: string;
  country: string;
  dialCode: string;
  minDigits: number;
  maxDigits: number;
}

export const COUNTRY_CODES: CountryCodeOption[] = [
  { code: 'IN', country: 'India', dialCode: '+91', minDigits: 10, maxDigits: 10 },
  { code: 'US', country: 'United States / Canada', dialCode: '+1', minDigits: 10, maxDigits: 10 },
  { code: 'GB', country: 'United Kingdom', dialCode: '+44', minDigits: 10, maxDigits: 11 },
  { code: 'AE', country: 'United Arab Emirates', dialCode: '+971', minDigits: 9, maxDigits: 9 },
  { code: 'SG', country: 'Singapore', dialCode: '+65', minDigits: 8, maxDigits: 8 },
  { code: 'AU', country: 'Australia', dialCode: '+61', minDigits: 9, maxDigits: 9 },
  { code: 'DE', country: 'Germany', dialCode: '+49', minDigits: 10, maxDigits: 11 },
  { code: 'JP', country: 'Japan', dialCode: '+81', minDigits: 10, maxDigits: 11 },
];

export type OtpChannel = 'email' | 'sms';

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateEmailAddress(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizeEmail(raw);
  if (!normalized) {
    return { valid: false, normalized, error: 'Please enter your email address.' };
  }
  if (normalized.length > 200) {
    return { valid: false, normalized, error: 'Email address is too long.' };
  }
  const emailRegex = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
  if (!emailRegex.test(normalized)) {
    return { valid: false, normalized, error: 'Please enter a valid email address.' };
  }
  return { valid: true, normalized };
}

export function validatePhoneWithCountryCode(
  countryDialCode: string,
  rawNumber: string
): { valid: boolean; normalizedE164: string; error?: string } {
  const dial = countryDialCode.trim();
  if (!/^\+\d{1,4}$/.test(dial)) {
    return { valid: false, normalizedE164: '', error: 'Please select a valid country code.' };
  }

  const digits = rawNumber.replace(/[\s\-().]/g, '').replace(/^0+/, '');
  if (!/^\d+$/.test(digits)) {
    return { valid: false, normalizedE164: '', error: 'Mobile number must contain digits only.' };
  }

  const matched = COUNTRY_CODES.find((c) => c.dialCode === dial);
  const minLen = matched?.minDigits ?? 7;
  const maxLen = matched?.maxDigits ?? 14;
  if (digits.length < minLen || digits.length > maxLen) {
    return {
      valid: false,
      normalizedE164: '',
      error: `Enter a valid mobile number (${minLen === maxLen ? `${minLen} digits` : `${minLen}-${maxLen} digits`} for ${dial}).`,
    };
  }

  return { valid: true, normalizedE164: `${dial}${digits}` };
}

export function maskIdentifier(channel: OtpChannel, identifier: string): string {
  if (channel === 'email') {
    const [local = '', domain = ''] = identifier.split('@');
    if (local.length <= 2) return `${local[0] ?? '*'}***@${domain}`;
    return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}@${domain}`;
  }
  if (identifier.length <= 6) return '***';
  return `${identifier.slice(0, 3)} ${'*'.repeat(Math.max(4, identifier.length - 7))}${identifier.slice(-4)}`;
}

export function isValidSixDigitOtp(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}
