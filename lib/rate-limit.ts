import { Redis } from "@upstash/redis";

export type RateLimitResult = { allowed: boolean; limit: number; remaining: number; resetAt: number };

let redis: Redis | null = null;
const localBuckets = new Map<string, { count: number; resetAt: number }>();

function centralConfigured() {
  return !!((process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN));
}

function getRedis() {
  if (redis) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error("Central rate-limit storage is not configured.");
  redis = new Redis({ url, token });
  return redis;
}

/** Fixed-window distributed limiter. In production it is deliberately strict:
 * there is no process-memory fallback because serverless instances do not
 * share memory. Local development may use the tiny in-memory fallback. */
export async function enforceRateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
  const now = Date.now();
  const resetAt = now + windowSeconds * 1000;
  if (centralConfigured()) {
    const bucket = Math.floor(now / (windowSeconds * 1000));
    const redisKey = `ai-guru:rl:${key}:${bucket}`;
    const r = getRedis();
    const count = Number(await r.incr(redisKey));
    if (count === 1) await r.expire(redisKey, windowSeconds + 2);
    return { allowed: count <= limit, limit, remaining: Math.max(0, limit - count), resetAt: (bucket + 1) * windowSeconds * 1000 };
  }

  if (process.env.NODE_ENV === "production" || process.env.AI_GURU_PRODUCTION === "1") {
    throw new Error("Production rate limiting requires UPSTASH_REDIS_REST_URL/TOKEN or KV_REST_API_URL/TOKEN.");
  }

  const existing = localBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    localBuckets.set(key, { count: 1, resetAt });
    return { allowed: true, limit, remaining: limit - 1, resetAt };
  }
  existing.count += 1;
  return { allowed: existing.count <= limit, limit, remaining: Math.max(0, limit - existing.count), resetAt: existing.resetAt };
}
