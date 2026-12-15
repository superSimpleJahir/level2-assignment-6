import type { Prisma, PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { writeAudit } from "../../utils/audit";
import type { RequestContext } from "../../utils/requestContext";
import { publicUserSelect } from "../../utils/selects";
import { generateOpaqueToken, hashToken, refreshTokenExpiresAt, signAccessToken } from "../../utils/tokens";
import type { ChangePasswordInput, LoginInput, RegisterInput } from "./auth.validation";

type Db = Prisma.TransactionClient | PrismaClient;

export type AuthTokens = { accessToken: string; refreshToken: string };

// Creates a short-lived access JWT and a long-lived opaque refresh token (stored hashed).
const issueTokens = async (
  db: Db,
  user: { id: string; role: Role },
  ctx: RequestContext,
): Promise<AuthTokens> => {
  const refreshToken = generateOpaqueToken();
  await db.refreshToken.create({
    data: {
      tokenHash: hashToken(refreshToken),
      userId: user.id,
      expiresAt: refreshTokenExpiresAt(),
      userAgent: ctx.userAgent,
      ipAddress: ctx.ipAddress,
    },
  });
  return { accessToken: signAccessToken({ sub: user.id, role: user.role }), refreshToken };
};

const register = async (input: RegisterInput, ctx: RequestContext) => {
  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing)
    throw new AppError(409, "An account with this email already exists", [
      { field: "body.email", message: "Email is already registered" },
    ]);

  const password = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { name: input.name, email: input.email, password, role: input.role, provider: "LOCAL" },
      select: publicUserSelect,
    });
    await writeAudit(tx, {
      actorId: user.id,
      action: "USER_REGISTERED",
      entityType: "USER",
      entityId: user.id,
      metadata: { provider: "LOCAL", role: user.role },
      ctx,
    });
    const tokens = await issueTokens(tx, user, ctx);
    return { user, ...tokens };
  });
};

const login = async (input: LoginInput, ctx: RequestContext) => {
  const found = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...publicUserSelect, password: true, deletedAt: true },
  });

  // Same message for "no such user" and "wrong password", so emails can't be enumerated.
  const invalid = new AppError(401, "Invalid email or password");
  if (!found || found.deletedAt) throw invalid;
  if (!found.password) {
    throw new AppError(400, "This account uses Google sign-in. Log in with /api/v1/auth/google");
  }
  if (!(await bcrypt.compare(input.password, found.password))) throw invalid;
  // Checked after the password, so the account status is only revealed to its real owner.
  if (found.status === "SUSPENDED") throw new AppError(403, "Your account is suspended. Contact support");

  const { password: _password, deletedAt: _deletedAt, ...rest } = found;
  const lastLoginAt = new Date();

  return prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: found.id }, data: { lastLoginAt } });
    const tokens = await issueTokens(tx, found, ctx);
    return { user: { ...rest, lastLoginAt }, ...tokens };
  });
};

// Ends every active session of a user (password change, reuse detection, suspension).
// Active rows are deleted, not marked: `revokedAt` is reserved for *rotated* tokens, so that only
// replaying a rotated token counts as reuse. An old token from a logged-out device just gets 401.
const revokeAllUserTokens = (db: Db, userId: string) =>
  db.refreshToken.deleteMany({ where: { userId, revokedAt: null } });

// Rotation: every refresh token works exactly once. Presenting a token that was already rotated
// means it was copied (stolen or replayed), so every session of that user is revoked.
const refresh = async (rawToken: string | undefined, ctx: RequestContext): Promise<AuthTokens> => {
  if (!rawToken) throw new AppError(401, "Refresh token is required (cookie or body.refreshToken)");

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      user: { select: { id: true, role: true, status: true, deletedAt: true } },
    },
  });
  if (!stored) throw new AppError(401, "Invalid refresh token");

  if (stored.revokedAt) {
    await revokeAllUserTokens(prisma, stored.user.id);
    throw new AppError(
      401,
      "Refresh token reuse detected. All sessions were signed out, please log in again",
    );
  }
  if (stored.expiresAt <= new Date()) throw new AppError(401, "Refresh token expired, please log in again");
  if (stored.user.deletedAt) throw new AppError(401, "The account for this token no longer exists");
  if (stored.user.status === "SUSPENDED")
    throw new AppError(403, "Your account is suspended. Contact support");

  return prisma.$transaction(async (tx) => {
    // Guarded update: if two requests race with the same token, only one of them wins.
    const { count } = await tx.refreshToken.updateMany({
      where: { id: stored.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new AppError(401, "Refresh token was already used, please log in again");
    return issueTokens(tx, stored.user, ctx);
  });
};

const logout = async (userId: string, rawToken: string | undefined) => {
  if (!rawToken) return { revoked: 0 };
  const { count } = await prisma.refreshToken.deleteMany({
    where: { tokenHash: hashToken(rawToken), userId, revokedAt: null },
  });
  return { revoked: count };
};

// Signs out every other device: all refresh tokens are revoked and a fresh pair is returned.
const changePassword = async (userId: string, input: ChangePasswordInput, ctx: RequestContext) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, password: true },
  });
  if (!user) throw new AppError(404, "User not found");
  if (!user.password) {
    throw new AppError(400, "This account uses Google sign-in and has no password to change");
  }
  if (!(await bcrypt.compare(input.currentPassword, user.password))) {
    throw new AppError(400, "Current password is incorrect", [
      { field: "body.currentPassword", message: "Current password is incorrect" },
    ]);
  }

  const password = await bcrypt.hash(input.newPassword, env.BCRYPT_SALT_ROUNDS);

  return prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { password } });
    const { count } = await revokeAllUserTokens(tx, userId);
    await writeAudit(tx, {
      actorId: userId,
      action: "USER_PASSWORD_CHANGED",
      entityType: "USER",
      entityId: userId,
      metadata: { revokedSessions: count },
      ctx,
    });
    return issueTokens(tx, user, ctx);
  });
};

export const AuthService = {
  issueTokens,
  revokeAllUserTokens,
  register,
  login,
  refresh,
  logout,
  changePassword,
};
