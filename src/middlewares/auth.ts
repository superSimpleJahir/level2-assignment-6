import type { Role } from "@prisma/client";
import type { RequestHandler } from "express";
import { prisma } from "../lib/prisma";
import { AppError } from "../utils/AppError";
import { CACHE_TTL, cacheKeys, getOrSet } from "../utils/cache";
import { verifyAccessToken } from "../utils/tokens";

// auth()                      → any logged-in user
// auth("ADMIN")               → admins only
// auth("MANAGER", "MEMBER")   → managers and members
//
// The token only proves identity. Role and status come from the database on every request,
// so a role change or a suspension takes effect immediately, even for tokens already issued.
// The lookup is cached in Redis for 60 s (auth:user:<id>), and the cache entry is dropped whenever the
// role, status or profile changes, so the database isn't hit on every request.
export const auth =
  (...roles: Role[]): RequestHandler =>
  async (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new AppError(401, "You are not logged in. Send an 'Authorization: Bearer <accessToken>' header");
    }

    const payload = verifyAccessToken(header.slice(7).trim());

    const { data: user } = await getOrSet(cacheKeys.authUser(payload.sub), CACHE_TTL.authUser, () =>
      prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true, name: true, role: true, status: true, deletedAt: true },
      }),
    );
    if (!user || user.deletedAt) throw new AppError(401, "The account for this token no longer exists");
    if (user.status === "SUSPENDED") throw new AppError(403, "Your account is suspended. Contact support");

    if (roles.length && !roles.includes(user.role)) {
      throw new AppError(403, "You do not have permission to perform this action");
    }

    req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
    next();
  };
