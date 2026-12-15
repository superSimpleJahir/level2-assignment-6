import { rateLimit } from "express-rate-limit";

const message = "Too many requests, please try again later";

// Memory store for now. Day 3 swaps in a Redis store so limits are shared across serverless instances.
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ success: false, message, errors: [{ field: "", message }] });
  },
});
