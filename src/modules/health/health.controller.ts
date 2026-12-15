import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { pingRedis } from "../../lib/redis";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";

const pingDatabase = async (): Promise<{ status: "up" | "down"; latencyMs?: number }> => {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "up", latencyMs: Date.now() - started };
  } catch (err) {
    console.error("[health] database ping failed", err);
    return { status: "down" };
  }
};

const root = catchAsync(async (_req, res) => {
  sendResponse(res, {
    message: "Welcome to the SprintDesk API",
    data: {
      name: "SprintDesk API",
      description: "Multi-tenant project management SaaS backend",
      version: "v1",
      baseUrl: "/api/v1",
      health: "/api/v1/health",
      docs: "/api/v1/docs",
    },
  });
});

const health = catchAsync(async (_req, res) => {
  const [db, redis] = await Promise.all([pingDatabase(), pingRedis()]);
  const ok = db.status === "up";

  res.status(ok ? 200 : 503).json({
    success: ok,
    message: ok ? "Service is healthy" : "Service is degraded",
    data: {
      status: ok ? "ok" : "degraded",
      environment: env.NODE_ENV,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      db: db.status,
      dbLatencyMs: db.latencyMs,
      // Redis is optional (the API falls back to the database), so it doesn't make the service unhealthy.
      redis,
    },
  });
});

export const HealthController = { root, health };
