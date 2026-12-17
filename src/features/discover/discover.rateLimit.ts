import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../utils/AppError.ts";

export type RateLimitOptions = {
  maxRequests?: number;
  windowMs?: number;
  now?: () => number;
};

type RateLimitBucket = {
  count: number;
  resetAt: number;
};

const DEFAULT_MAX_REQUESTS = 20;
const DEFAULT_WINDOW_MS = 60_000;

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

function getClientKey(req: Request): string {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

/**
 * Simple in-memory fixed-window rate limiter keyed by `req.ip` to protect
 * the public `/discover/search` endpoint from automated abuse and AI spend spikes.
 */
export function createDiscoverRateLimiter(options: RateLimitOptions = {}) {
  const maxRequests =
    options.maxRequests ??
    parsePositiveInt(process.env.DISCOVER_RATE_LIMIT_MAX, DEFAULT_MAX_REQUESTS);
  const windowMs =
    options.windowMs ??
    parsePositiveInt(process.env.DISCOVER_RATE_LIMIT_WINDOW_MS, DEFAULT_WINDOW_MS);
  const now = options.now ?? (() => Date.now());

  const buckets = new Map<string, RateLimitBucket>();

  function pruneExpired(currentTime: number) {
    if (buckets.size < 1000) return;
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= currentTime) {
        buckets.delete(key);
      }
    }
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const currentTime = now();
    pruneExpired(currentTime);

    const key = getClientKey(req);
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= currentTime) {
      buckets.set(key, { count: 1, resetAt: currentTime + windowMs });
      res.setHeader("X-RateLimit-Limit", String(maxRequests));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, maxRequests - 1)));
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((existing.resetAt - currentTime) / 1000),
      );
      res.setHeader("Retry-After", String(retryAfterSec));
      res.setHeader("X-RateLimit-Limit", String(maxRequests));
      res.setHeader("X-RateLimit-Remaining", "0");
      next(
        new AppError(
          "Too many search requests. Please wait a minute and try again.",
          429,
        ),
      );
      return;
    }

    existing.count += 1;
    res.setHeader("X-RateLimit-Limit", String(maxRequests));
    res.setHeader(
      "X-RateLimit-Remaining",
      String(Math.max(0, maxRequests - existing.count)),
    );
    next();
  };
}
