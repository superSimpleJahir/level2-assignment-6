import { PrismaClient } from "@prisma/client";
import { isProduction } from "../config/env";

// One client per process. On serverless, a warm instance reuses it across invocations,
// and in development it survives tsx hot reloads.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: isProduction ? ["error"] : ["warn", "error"],
  });

globalForPrisma.prisma = prisma;
