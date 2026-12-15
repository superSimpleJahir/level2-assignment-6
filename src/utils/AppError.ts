export type ErrorDetail = { field: string; message: string };

// An expected, client-facing error. globalErrorHandler turns it into
// { success: false, message, errors } with this status code.
export class AppError extends Error {
  readonly statusCode: number;
  readonly errors: ErrorDetail[];
  readonly code?: string;

  constructor(statusCode: number, message: string, errors: ErrorDetail[] = [], code?: string) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.errors = errors.length ? errors : [{ field: "", message }];
    this.code = code;
    Error.captureStackTrace?.(this, AppError);
  }
}
