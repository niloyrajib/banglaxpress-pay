import { Request, Response, NextFunction } from 'express';
import { GATEWAY_CONFIG } from '../config/env.ts';

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

export function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
  const key = req.headers.authorization
    ? `auth:${req.headers.authorization.slice(0, 28)}`
    : `ip:${req.ip || 'unknown'}`;

  const now = Date.now();
  const windowMs = GATEWAY_CONFIG.rateLimitWindowMs;
  const maxRequests = GATEWAY_CONFIG.rateLimitMaxRequests;

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const remaining = Math.max(0, maxRequests - bucket.count);
  res.setHeader('X-RateLimit-Limit', String(maxRequests));
  res.setHeader('X-RateLimit-Remaining', String(remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

  if (bucket.count > maxRequests) {
    return res.status(429).json({
      error: {
        code: 'rate_limit_exceeded',
        message: 'Too many requests. Please retry after rate limit window resets.',
      },
    });
  }

  return next();
}
