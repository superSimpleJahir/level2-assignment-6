import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

const MAX_ATTEMPTS = 3;

// For checks that must not race (plan limits, seat counts): run the whole read-check-write
// at SERIALIZABLE isolation. If Postgres aborts one of two concurrent transactions (P2034),
// retry it; the retry then sees the committed data and the check fails cleanly.
export const runSerializable = async <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 10_000,
      });
    } catch (err) {
      const retryable = err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034";
      if (!retryable || attempt >= MAX_ATTEMPTS) throw err;
    }
  }
};
