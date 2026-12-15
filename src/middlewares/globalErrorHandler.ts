import { Prisma } from "@prisma/client";
import type { ErrorRequestHandler } from "express";
import jwt from "jsonwebtoken";
import multer from "multer";
import { ZodError } from "zod";
import { isProduction } from "../config/env";
import { AppError, type ErrorDetail } from "../utils/AppError";

type MappedError = { statusCode: number; message: string; errors: ErrorDetail[]; code?: string };

const single = (statusCode: number, message: string, field = ""): MappedError => ({
  statusCode,
  message,
  errors: [{ field, message }],
});

const multerMessages: Record<string, string> = {
  LIMIT_FILE_SIZE: "File is too large (max 5 MB)",
  LIMIT_FILE_COUNT: "Too many files",
  LIMIT_UNEXPECTED_FILE: "Unexpected file field",
  LIMIT_PART_COUNT: "Too many form parts",
  LIMIT_FIELD_KEY: "Field name is too long",
  LIMIT_FIELD_VALUE: "Field value is too long",
  LIMIT_FIELD_COUNT: "Too many fields",
};

const mapPrismaError = (err: Prisma.PrismaClientKnownRequestError): MappedError => {
  switch (err.code) {
    case "P2002": {
      const target = err.meta?.target;
      const field = Array.isArray(target) ? target.join(", ") : String(target ?? "field");
      return single(409, `${field} already exists`, field);
    }
    case "P2025":
      return single(404, "Resource not found");
    case "P2003":
      return single(400, "Related resource does not exist", String(err.meta?.field_name ?? ""));
    case "P2034":
      return single(409, "Conflict, please retry");
    default:
      return single(400, "Database request failed");
  }
};

const mapError = (err: unknown): MappedError => {
  if (err instanceof AppError) {
    return { statusCode: err.statusCode, message: err.message, errors: err.errors, code: err.code };
  }
  if (err instanceof ZodError) {
    return {
      statusCode: 400,
      message: "Validation failed",
      errors: err.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
    };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) return mapPrismaError(err);
  if (err instanceof Prisma.PrismaClientValidationError) return single(400, "Invalid data for the database");
  if (err instanceof jwt.TokenExpiredError) return single(401, "Access token expired");
  if (err instanceof jwt.JsonWebTokenError) return single(401, "Invalid token");
  if (err instanceof multer.MulterError) {
    return single(400, multerMessages[err.code] ?? err.message, err.field ?? "");
  }

  const e = err as { type?: string; status?: number } | null;
  if (e?.type === "StripeSignatureVerificationError") return single(400, "Invalid webhook signature");
  // body-parser errors
  if (e?.type === "entity.parse.failed") return single(400, "Malformed JSON body", "body");
  if (e?.type === "entity.too.large") return single(413, "Request body is too large", "body");
  if (e?.status === 429) return single(429, "Too many requests, please try again later");

  return single(500, "Something went wrong");
};

// The last middleware: whatever goes wrong, the client gets
// { success: false, message, errors: [{ field, message }] } with a sensible status code.
export const globalErrorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const mapped = mapError(err);

  if (mapped.statusCode >= 500) console.error("[error]", err);

  res.status(mapped.statusCode).json({
    success: false,
    message: mapped.message,
    ...(mapped.code ? { code: mapped.code } : {}),
    errors: mapped.errors,
    // Stack traces only for unexpected errors, and never in production.
    ...(!isProduction && mapped.statusCode >= 500 && err instanceof Error && !(err instanceof AppError)
      ? { stack: err.stack }
      : {}),
  });
};
