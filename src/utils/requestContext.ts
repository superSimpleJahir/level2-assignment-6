import type { Request } from "express";
import { AppError } from "./AppError";

// Who is calling and from where. Controllers build it; services receive it, so services never touch req.
export type RequestContext = { ipAddress?: string; userAgent?: string };

export const getRequestContext = (req: Request): RequestContext => ({
  ipAddress: req.ip,
  userAgent: req.get("user-agent")?.slice(0, 255),
});

export type AuthUser = NonNullable<Request["user"]>;

// For routes behind auth(): returns the logged-in user (and narrows the type).
export const getAuthUser = (req: Request): AuthUser => {
  if (!req.user) throw new AppError(401, "You are not logged in");
  return req.user;
};
