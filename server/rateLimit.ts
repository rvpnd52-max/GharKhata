import type { NextFunction, Request, Response } from 'express';

export interface RateLimitOptions {
  /** Sliding window size in milliseconds */
  windowMs: number;
  /** Maximum allowed requests per key within windowMs */
  max: number;
  /** Prefix separating buckets across route groups */
  name: string;
  /** Extract client key (authenticated uid preferred, else IP) */
  keyFn?: (req: Request) => string;
  /** Custom 429 JSON error message */
  message?: string;
}

interface BucketEntry {
  count: number;
  resetAtMs: number;
}

const MAX_BUCKETS = 20_000;

/**
 * Lightweight per-instance sliding-window rate limiter for Express API routes.
 * Note: Cloud Run scales horizontally; pair with Cloud Armor or a distributed store
 * (Redis/Firestore) when enforcing strict global quotas across many instances.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const {
    windowMs,
    max,
    name,
    keyFn = (req) => {
      const authUid = (req as Request & { authUid?: string }).authUid;
      return authUid ? `uid:${authUid}` : `ip:${req.ip || 'unknown'}`;
    },
    message = 'Too many requests. Please wait a moment and try again.',
  } = options;

  const buckets = new Map<string, BucketEntry>();

  const prune = (nowMs: number) => {
    for (const [k, entry] of buckets) {
      if (nowMs >= entry.resetAtMs) {
        buckets.delete(k);
      }
    }
    if (buckets.size > MAX_BUCKETS) {
      const overflow = buckets.size - MAX_BUCKETS;
      let removed = 0;
      for (const k of buckets.keys()) {
        buckets.delete(k);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  };

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    const nowMs = Date.now();
    if (buckets.size > 1_000) {
      prune(nowMs);
    }
    const key = `${name}:${keyFn(req)}`;
    const existing = buckets.get(key);

    if (!existing || nowMs >= existing.resetAtMs) {
      buckets.set(key, { count: 1, resetAtMs: nowMs + windowMs });
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - 1)));
      next();
      return;
    }

    if (existing.count >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.status(429).json({
        error: message,
        errorCode: 'RATE_LIMITED',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - existing.count)));
    next();
  };
}
