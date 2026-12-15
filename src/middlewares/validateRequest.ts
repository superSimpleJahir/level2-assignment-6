import type { RequestHandler } from "express";
import type { ZodType } from "zod";

// Validates { body, params, query } against one Zod schema, then writes the parsed
// (coerced, defaulted, stripped) values back so controllers only see clean data.
// A ZodError goes to globalErrorHandler, which returns 400 with one entry per issue.
export const validateRequest =
  (schema: ZodType<{ body?: unknown; params?: unknown; query?: unknown }>): RequestHandler =>
  async (req, _res, next) => {
    const parsed = await schema.parseAsync({ body: req.body, params: req.params, query: req.query });

    if (parsed.body !== undefined) req.body = parsed.body;
    if (parsed.params !== undefined) req.params = parsed.params as typeof req.params;
    if (parsed.query !== undefined) {
      // Express 5 exposes req.query as a getter, so shadow it on the instance.
      Object.defineProperty(req, "query", {
        value: parsed.query,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
    next();
  };
