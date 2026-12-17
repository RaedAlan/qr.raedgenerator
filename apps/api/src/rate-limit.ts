import type { RequestHandler } from "express";
import { fail } from "./http.js";

export const redirectLimit = () => rateLimit(1500, 10);

// One synchronous check per request in the single API process. Each limiter
// has one window length, so insertion order is also expiry order.
export function rateLimit(max: number, seconds = 60, byUser = false): RequestHandler {
  const buckets = new Map<string, { until: number; used: number }>();
  return (req, res, next) => {
    const key = byUser ? res.locals.user.id : req.ip ?? "unknown";
    const now = Date.now();
    for (const [id, bucket] of buckets) {
      if (bucket.until > now) break;
      buckets.delete(id);
    }
    let bucket = buckets.get(key);
    if (!bucket) {
      if (buckets.size >= 16384) buckets.delete(buckets.keys().next().value!);
      bucket = { until: now + seconds * 1000, used: 0 };
      buckets.set(key, bucket);
    }
    if (++bucket.used > max) {
      res.set("Retry-After", String(Math.ceil((bucket.until - now) / 1000)));
      return fail(res, 429, "RATE_LIMITED", "Too many requests. Please try again shortly.");
    }
    next();
  };
}
