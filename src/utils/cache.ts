import { withRedis } from "../lib/redis";

// Cache keys in one place, so whoever writes and whoever invalidates always agree.
export const cacheKeys = {
  authUser: (userId: string) => `auth:user:${userId}`,
  projectAnalytics: (projectId: string) => `analytics:project:${projectId}`,
  orgAnalytics: (orgId: string) => `analytics:org:${orgId}`,
  adminDashboard: () => "admin:dashboard-stats",
};

export const CACHE_TTL = {
  authUser: 60,
  analytics: 120,
  adminDashboard: 60,
} as const;

// Cache-aside: return the cached value if there is one, otherwise compute it, store it with a TTL and
// return it. `cached` tells the client which one happened (sent as meta.cached).
// Values go through JSON, so Dates come back as ISO strings, which is what the response needs anyway.
export const getOrSet = async <T>(
  key: string,
  ttlSeconds: number,
  compute: () => Promise<T>,
): Promise<{ data: T; cached: boolean }> => {
  const hit = await withRedis((r) => r.get(key));
  if (hit !== null) {
    try {
      return { data: JSON.parse(hit) as T, cached: true };
    } catch {
      // A corrupt entry is treated as a miss and overwritten below.
    }
  }
  const data = await compute();
  await withRedis((r) => r.set(key, JSON.stringify(data), "EX", ttlSeconds));
  return { data, cached: false };
};

export const invalidate = async (...keys: string[]) => {
  if (keys.length) await withRedis((r) => r.del(...keys));
};

// Analytics change whenever tasks, sprints or projects change. Dropping the keys after the write commits
// means the next read recomputes them; stale data never outlives a change.
export const invalidateAnalytics = async (scope: { projectIds?: string[]; organizationId?: string }) => {
  const keys = (scope.projectIds ?? []).map(cacheKeys.projectAnalytics);
  if (scope.organizationId) keys.push(cacheKeys.orgAnalytics(scope.organizationId));
  await invalidate(...keys);
};
