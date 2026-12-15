import { Redis } from "ioredis";
import { env } from "../config/env";

// Redis is optional: caching and shared rate-limit counters use it when REDIS_URL is set
// (Docker locally, Upstash in production). When it is missing or down, the API keeps working
// on the database alone. The cache is never a single point of failure.

let client: Redis | null | undefined;
let lastErrorLoggedAt = 0;
// Set when the connection fails, cleared when it is ready again. While it is set, commands skip Redis at
// once instead of waiting in ioredis' offline queue for a reconnect.
let connectionFailed = false;

const logOnce = (message: string) => {
  // At most one log line per 30 s, so a Redis outage doesn't flood the logs.
  if (Date.now() - lastErrorLoggedAt > 30_000) {
    lastErrorLoggedAt = Date.now();
    console.warn(message);
  }
};

export const getRedis = (): Redis | null => {
  if (client !== undefined) return client;
  if (!env.REDIS_URL) {
    client = null;
    return client;
  }

  client = new Redis(env.REDIS_URL, {
    // Fail a queued command after one reconnect attempt instead of keeping it forever.
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
  });
  client.on("ready", () => {
    connectionFailed = false;
    console.info("[redis] connected");
  });
  client.on("error", (err) => {
    connectionFailed = true;
    logOnce(`[redis] unavailable, falling back to the database: ${err.message}`);
  });
  return client;
};

// Ready, or still making the very first connection (a cold start): use it. Failed and reconnecting: skip it.
const isUsable = (redis: Redis) => redis.status === "ready" || !connectionFailed;

// Runs fn against Redis with a time limit. Throws when Redis is not configured, down or too slow.
export const runRedis = async <T>(fn: (redis: Redis) => Promise<T>, timeoutMs = 1_000): Promise<T> => {
  const redis = getRedis();
  if (!redis) throw new Error("Redis is not configured");
  if (!isUsable(redis)) throw new Error("Redis is unavailable");

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(redis),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Redis did not answer within ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

// Same, but any problem returns null: for the cache, where Redis is only an optimisation.
export const withRedis = async <T>(
  fn: (redis: Redis) => Promise<T>,
  timeoutMs = 1_000,
): Promise<T | null> => {
  if (!getRedis()) return null;
  try {
    return await runRedis(fn, timeoutMs);
  } catch (err) {
    logOnce(`[redis] command skipped, falling back to the database: ${(err as Error).message}`);
    return null;
  }
};

export const pingRedis = async (): Promise<"up" | "down" | "not_configured"> => {
  if (!getRedis()) return "not_configured";
  const pong = await withRedis((r) => r.ping(), 1_500);
  return pong === "PONG" ? "up" : "down";
};
