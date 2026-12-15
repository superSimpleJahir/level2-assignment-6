import { ipKeyGenerator, rateLimit } from "express-rate-limit";

const message = "Too many requests, please try again later";

const handler = (_req: unknown, res: import("express").Response) => {
  res.status(429).json({ success: false, message, errors: [{ field: "", message }] });
};

// Memory store for now. Day 3 swaps in a Redis store so limits are shared across serverless instances.
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler,
});

// Brute-force protection for register / login / refresh-token: 10 requests per 15 minutes,
// counted per IP *and* per route, so a burst of logins doesn't also block token refreshes.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? "unknown")}:${req.path}`,
  handler,
});
