import type { Prisma } from "@prisma/client";

// The user fields that are safe to return. `password` and `googleId` are never selected.
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
  role: true,
  status: true,
  provider: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

// A short user reference for nested objects (assignee, owner, inviter ...).
export const userSummarySelect = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;
