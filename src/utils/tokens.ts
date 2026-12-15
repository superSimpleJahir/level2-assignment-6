import { createHash, randomBytes } from "node:crypto";
import type { Role } from "@prisma/client";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "./AppError";

const DAY_MS = 24 * 60 * 60 * 1000;

// ───────────── Access token (JWT) ─────────────
export type AccessTokenPayload = { sub: string; role: Role };

export const signAccessToken = (payload: AccessTokenPayload): string =>
  jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    algorithm: "HS256",
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions["expiresIn"],
  });

// Throws TokenExpiredError / JsonWebTokenError, which globalErrorHandler maps to 401.
export const verifyAccessToken = (token: string): AccessTokenPayload => {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
  if (typeof decoded === "string" || typeof decoded.sub !== "string") {
    throw new AppError(401, "Invalid token");
  }
  return { sub: decoded.sub, role: decoded.role as Role };
};

// ───────────── Opaque tokens (refresh + invitation) ─────────────
// Only the SHA-256 hash is stored in the database, so a leaked table can't be replayed.
export const generateOpaqueToken = (bytes = 64): string => randomBytes(bytes).toString("hex");

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export const refreshTokenExpiresAt = (): Date => new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * DAY_MS);

export const REFRESH_COOKIE_MAX_AGE_MS = env.JWT_REFRESH_EXPIRES_DAYS * DAY_MS;

// ───────────── Google OAuth state (signed, 10 min) ─────────────
// The state carries the requested role through Google's redirect and a nonce that is also
// stored in a short-lived cookie, so a callback can't be forged from another browser.
export type OAuthState = { role: "MANAGER" | "MEMBER"; nonce: string };

export const signStateToken = (state: OAuthState): string =>
  jwt.sign(state, env.JWT_STATE_SECRET, { algorithm: "HS256", expiresIn: "10m" });

export const verifyStateToken = (token: string): OAuthState => {
  try {
    const decoded = jwt.verify(token, env.JWT_STATE_SECRET, { algorithms: ["HS256"] });
    if (typeof decoded === "string") throw new Error("bad state");
    const role = decoded.role === "MANAGER" ? "MANAGER" : "MEMBER";
    return { role, nonce: String(decoded.nonce ?? "") };
  } catch {
    throw new AppError(400, "Invalid or expired OAuth state. Start again from /api/v1/auth/google");
  }
};
