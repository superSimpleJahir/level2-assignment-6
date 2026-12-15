import app from "./app";
import { env } from "./config/env";
import { prisma } from "./lib/prisma";

// On Vercel the platform calls the exported app as a serverless handler, so we only listen locally.
if (!process.env.VERCEL) {
  const server = app.listen(env.PORT, () => {
    console.info(`🚀 SprintDesk API running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = (signal: string) => {
    console.info(`${signal} received, shutting down...`);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

export default app;
