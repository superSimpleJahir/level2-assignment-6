import type { NextFunction, Request, RequestHandler, Response } from "express";

// Express 5 already forwards rejected promises to the error handler.
// This wrapper keeps that explicit and works the same way in every controller.
export const catchAsync =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
