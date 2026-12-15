import type { Response } from "express";

export type ResponseMeta = {
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
  cached?: boolean;
  [key: string]: unknown;
};

type Payload<T> = {
  statusCode?: number;
  message: string;
  data?: T;
  meta?: ResponseMeta;
};

// Every successful response has the same shape: { success, message, meta?, data }.
export const sendResponse = <T>(res: Response, { statusCode = 200, message, data, meta }: Payload<T>) => {
  res.status(statusCode).json({
    success: true,
    message,
    ...(meta ? { meta } : {}),
    data: data ?? null,
  });
};
