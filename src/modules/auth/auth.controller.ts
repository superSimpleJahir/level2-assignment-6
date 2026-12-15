import type { CookieOptions, Request, Response } from "express";
import { isProduction } from "../../config/env";
import { AppError } from "../../utils/AppError";
import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { REFRESH_COOKIE_MAX_AGE_MS } from "../../utils/tokens";
import { AuthService } from "./auth.service";

export const REFRESH_COOKIE = "refreshToken";

// httpOnly so scripts can't read it; scoped to the auth routes, the only place it is needed.
// In production the API and any frontend are on different sites, which needs SameSite=None + Secure.
const refreshCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? "none" : "lax",
  path: "/api/v1/auth",
};

export const setRefreshCookie = (res: Response, token: string) =>
  res.cookie(REFRESH_COOKIE, token, { ...refreshCookieOptions, maxAge: REFRESH_COOKIE_MAX_AGE_MS });

export const clearRefreshCookie = (res: Response) => res.clearCookie(REFRESH_COOKIE, refreshCookieOptions);

const register = catchAsync(async (req, res) => {
  const result = await AuthService.register(req.body, getRequestContext(req));
  setRefreshCookie(res, result.refreshToken);
  sendResponse(res, { statusCode: 201, message: "Account created successfully", data: result });
});

const login = catchAsync(async (req, res) => {
  const result = await AuthService.login(req.body, getRequestContext(req));
  setRefreshCookie(res, result.refreshToken);
  sendResponse(res, { message: "Logged in successfully", data: result });
});

const readRefreshToken = (req: Request): string | undefined =>
  req.body?.refreshToken ?? req.cookies?.[REFRESH_COOKIE] ?? undefined;

const refreshToken = catchAsync(async (req, res) => {
  const tokens = await AuthService.refresh(readRefreshToken(req), getRequestContext(req));
  setRefreshCookie(res, tokens.refreshToken);
  sendResponse(res, { message: "Tokens refreshed successfully", data: tokens });
});

const logout = catchAsync(async (req, res) => {
  const result = await AuthService.logout(getAuthUser(req).id, readRefreshToken(req));
  clearRefreshCookie(res);
  sendResponse(res, { message: "Logged out successfully", data: result });
});

const changePassword = catchAsync(async (req, res) => {
  const tokens = await AuthService.changePassword(getAuthUser(req).id, req.body, getRequestContext(req));
  setRefreshCookie(res, tokens.refreshToken);
  sendResponse(res, {
    message: "Password changed. All other sessions were signed out",
    data: tokens,
  });
});

const GOOGLE_NONCE_COOKIE = "g_oauth_nonce";
// SameSite=Lax is enough here: Google sends the user back with a top-level GET redirect.
const nonceCookieOptions: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: "lax",
  path: "/api/v1/auth/google",
};

const googleStart = catchAsync(async (req, res) => {
  const { role } = getQuery<{ role: "MANAGER" | "MEMBER" }>(req);
  const { url, nonce } = AuthService.googleAuthUrl(role);
  res.cookie(GOOGLE_NONCE_COOKIE, nonce, { ...nonceCookieOptions, maxAge: 10 * 60 * 1000 });
  res.redirect(302, url);
});

const googleCallback = catchAsync(async (req, res) => {
  const { code, state, error } = getQuery<{ code?: string; state?: string; error?: string }>(req);
  if (error) throw new AppError(400, `Google sign-in was cancelled (${error})`);
  if (!code || !state) throw new AppError(400, "Missing 'code' or 'state' in the Google callback");

  const result = await AuthService.googleCallback(
    { code, state, nonceCookie: req.cookies?.[GOOGLE_NONCE_COOKIE] },
    getRequestContext(req),
  );
  res.clearCookie(GOOGLE_NONCE_COOKIE, nonceCookieOptions);
  setRefreshCookie(res, result.refreshToken);
  sendResponse(res, {
    statusCode: result.isNewUser ? 201 : 200,
    message: result.isNewUser ? "Account created with Google" : "Logged in with Google",
    data: result,
  });
});

export const AuthController = {
  register,
  login,
  refreshToken,
  logout,
  changePassword,
  googleStart,
  googleCallback,
};
