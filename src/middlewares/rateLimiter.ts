import type { Response } from "express";
import {
  type ClientRateLimitInfo,
  type IncrementResponse,
  ipKeyGenerator,
  MemoryStore,
  type Options,
  rateLimit,
  type Store,
} from "express-rate-limit";
import { type RedisReply, RedisStore } from "rate-limit-redis";
import { getRedis, runRedis } from "../lib/redis";

const message = "Too many requests, please try again later";

const handler = (_req: unknown, res: Response) => {
  res.status(429).json({ success: false, message, errors: [{ field: "", message }] });
};

// Redis first, so the counters are shared by every serverless instance (keys rl:<name>:...).
// If Redis is down or slow, this instance keeps counting in memory instead: the API stays up and
// still rate limited, and no request waits for Redis.
class RedisWithMemoryFallback implements Store {
  readonly prefix: string;
  private warned = false;

  constructor(
    private readonly redis: RedisStore,
    private readonly memory: MemoryStore,
    name: string,
  ) {
    this.prefix = `rl:${name}:`;
  }

  private async attempt<T>(primary: () => Promise<T>, fallback: () => T | Promise<T>): Promise<T> {
    try {
      const result = await primary();
      this.warned = false; // log again if Redis goes down a second time
      return result;
    } catch (err) {
      if (!this.warned) {
        this.warned = true;
        console.warn(`[rate-limit] Redis unavailable, counting in memory: ${(err as Error).message}`);
      }
      return fallback();
    }
  }

  init(options: Options) {
    this.memory.init(options);
    // A failed script upload is retried by RedisStore on first use, so it is safe to ignore here.
    this.redis.init(options).catch(() => undefined);
  }

  get(key: string): Promise<ClientRateLimitInfo | undefined> {
    return this.attempt(
      () => this.redis.get(key),
      () => this.memory.get(key),
    );
  }

  increment(key: string): Promise<IncrementResponse> {
    return this.attempt(
      () => this.redis.increment(key),
      () => this.memory.increment(key),
    );
  }

  decrement(key: string): Promise<void> {
    return this.attempt(
      () => this.redis.decrement(key),
      () => this.memory.decrement(key),
    );
  }

  resetKey(key: string): Promise<void> {
    return this.attempt(
      () => this.redis.resetKey(key),
      () => this.memory.resetKey(key),
    );
  }
}

// No REDIS_URL → plain memory store (express-rate-limit's default).
const store = (name: string): Store | undefined => {
  if (!getRedis()) return undefined;
  const redis = new RedisStore({
    prefix: `rl:${name}:`,
    // Bounded like every other Redis call, so a slow Redis fails fast and the memory store takes over.
    sendCommand: (command: string, ...args: string[]) =>
      runRedis((r) => r.call(command, ...args) as Promise<RedisReply>),
  });
  return new RedisWithMemoryFallback(redis, new MemoryStore(), name);
};

export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  store: store("global"),
  handler,
});

// Brute-force protection for register / login / refresh-token: 10 requests per 15 minutes,
// counted per IP *and* per route, so a burst of logins doesn't also block token refreshes.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? "unknown")}:${req.path}`,
  store: store("auth"),
  handler,
});

// Starting a Stripe checkout: 10 per 10 minutes per user (runs after auth(), so it keys on the user id).
export const checkoutLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? "unknown"),
  store: store("checkout"),
  handler,
});
