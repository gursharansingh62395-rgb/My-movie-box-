export interface SecurityInspectionResult {
  allowed: boolean;
  blockedReason?: string;
  layer?: string;
  severity?: 'info' | 'warning' | 'critical';
}

export interface RateLimitEntry {
  timestamps: number[];
  blockedUntil: number;
}

const SUSPICIOUS_PATTERNS: RegExp[] = [
  /<script[\s>]/i,
  /javascript:/i,
  /(\bunion\b.*\bselect\b|\bdrop\b\s+\btable\b|;\s*--)/i,
  /\.\.[/\\]\.\./,
  /__proto__|constructor\s*\[/i,
];

export function inspectRequestPayload(payload: unknown, maxBytes = 128_000): SecurityInspectionResult {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload ?? '');
  if (serialized.length > maxBytes) {
    return {
      allowed: false,
      blockedReason: `Payload exceeds maximum ${maxBytes} byte limit.`,
      layer: 'Layer 3: Firewall & Payload Filter',
      severity: 'warning',
    };
  }

  for (const pattern of SUSPICIOUS_PATTERNS) {
    if (pattern.test(serialized)) {
      return {
        allowed: false,
        blockedReason: 'Malicious or anomalous payload signature blocked by request firewall.',
        layer: 'Layer 4: Hack & Anomaly Detection',
        severity: 'critical',
      };
    }
  }

  return { allowed: true };
}

export class SlidingWindowRateLimiter {
  private readonly store = new Map<string, RateLimitEntry>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly blockDurationMs: number;

  constructor(options?: { windowMs?: number; maxRequests?: number; blockDurationMs?: number }) {
    this.windowMs = options?.windowMs ?? 60_000;
    this.maxRequests = options?.maxRequests ?? 60;
    this.blockDurationMs = options?.blockDurationMs ?? 300_000;
  }

  check(key: string, now = Date.now()): SecurityInspectionResult {
    const existing = this.store.get(key) ?? { timestamps: [], blockedUntil: 0 };

    if (existing.blockedUntil > now) {
      const remainingSec = Math.ceil((existing.blockedUntil - now) / 1000);
      return {
        allowed: false,
        blockedReason: `Temporary IP rate-limit block active (${remainingSec}s remaining).`,
        layer: 'Layer 5: Rate Limiting & Temp IP Block',
        severity: 'warning',
      };
    }

    const cutoff = now - this.windowMs;
    const recent = existing.timestamps.filter((ts) => ts > cutoff);
    recent.push(now);

    if (recent.length > this.maxRequests) {
      this.store.set(key, { timestamps: recent, blockedUntil: now + this.blockDurationMs });
      return {
        allowed: false,
        blockedReason: 'Rate limit exceeded. Temporary block applied and logged.',
        layer: 'Layer 5: Rate Limiting & Temp IP Block',
        severity: 'critical',
      };
    }

    this.store.set(key, { timestamps: recent, blockedUntil: 0 });
    return { allowed: true };
  }

  getBlockedCount(now = Date.now()): number {
    let count = 0;
    for (const entry of this.store.values()) {
      if (entry.blockedUntil > now) count++;
    }
    return count;
  }
}

export function verifyOtpFormat(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export function validateShadowFunctionCode(code: string): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!code.trim()) issues.push('Function code cannot be empty.');
  if (code.length > 4000) issues.push('Function code exceeds 4,000 character sandbox limit.');
  if (/\b(eval|Function|process\.exit|child_process|require\s*\(\s*['"]fs['"]\s*\))/.test(code)) {
    issues.push('Prohibited system or dynamic execution primitive detected.');
  }
  if (!/function\s+\w+|const\s+\w+\s*=/.test(code)) {
    issues.push('Code must define a named function or handler.');
  }
  return { valid: issues.length === 0, issues };
}
