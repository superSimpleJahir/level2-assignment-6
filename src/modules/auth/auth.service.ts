import type { Prisma, PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { writeAudit } from "../../utils/audit";
import type { RequestContext } from "../../utils/requestContext";
import { publicUserSelect } from "../../utils/selects";
import { generateOpaqueToken, hashToken, refreshTokenExpiresAt, signAccessToken } from "../../utils/tokens";
import type { LoginInput, RegisterInput } from "./auth.validation";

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

export const AuthService = { issueTokens, register, login };
