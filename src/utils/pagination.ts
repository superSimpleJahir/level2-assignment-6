import { z } from "zod";

export const MAX_LIMIT = 100;

// Shared query fields for list endpoints. A limit above 100 is clamped, not rejected.
export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .default(10)
    .transform((v) => Math.min(v, MAX_LIMIT)),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
};

export type PaginationInput = {
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
};

export const getPagination = <S extends string>(
  input: PaginationInput,
  allowedSortFields: readonly S[],
  defaultSort: S,
) => {
  const page = Math.max(1, Math.trunc(Number(input.page) || 1));
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(input.limit) || 10)));
  const sortBy = (allowedSortFields as readonly string[]).includes(input.sortBy ?? "")
    ? (input.sortBy as S)
    : defaultSort;
  const sortOrder = input.sortOrder === "asc" ? "asc" : "desc";

  return {
    page,
    limit,
    skip: (page - 1) * limit,
    sortBy,
    sortOrder,
    orderBy: { [sortBy]: sortOrder } as Record<S, "asc" | "desc">,
  };
};

export const buildMeta = (total: number, page: number, limit: number) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
});
