import type { CookieOptions, Response } from "express";
import { isProduction } from "../../config/env";
import { catchAsync } from "../../utils/catchAsync";
import { getRequestContext } from "../../utils/requestContext";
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

export const AuthController = { register, login };
