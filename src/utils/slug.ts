import { randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "./AppError";

// "Acme Studio!" → "acme-studio"
export const slugify = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100) || "org";

// Slugs stay unique forever (also after a soft delete), so a taken slug gets a short random suffix.
export const generateUniqueOrgSlug = async (db: Prisma.TransactionClient | PrismaClient, name: string) => {
  const base = slugify(name);
  let candidate = base;
  for (let i = 0; i < 5; i++) {
    const taken = await db.organization.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
    candidate = `${base}-${randomBytes(3).toString("hex")}`;
  }
  throw new AppError(409, "Could not generate a unique slug, please try a different name");
};
