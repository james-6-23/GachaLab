export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Minimal in-memory sliding-window rate limiter keyed by client IP + route bucket.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastSweep = Date.now();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number,
  ) {}

  check(key: string, now = Date.now()): RateLimitResult {
    const cutoff = now - this.windowMs;
    if (now - this.lastSweep > Math.max(this.windowMs, 60_000)) {
      this.sweep(cutoff);
      this.lastSweep = now;
    }

    const bucket = this.hits.get(key) ?? [];
    const active = bucket.filter((ts) => ts > cutoff);
    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, active);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    active.push(now);
    this.hits.set(key, active);
    return { allowed: true, remaining: Math.max(0, this.maxRequests - active.length), retryAfterSec: 0 };
  }

  private sweep(cutoff: number): void {
    for (const [key, list] of this.hits.entries()) {
      const active = list.filter((ts) => ts > cutoff);
      if (active.length === 0) this.hits.delete(key);
      else this.hits.set(key, active);
    }
  }
}
