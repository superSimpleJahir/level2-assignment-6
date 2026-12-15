import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { uuid, uuidParams } from "../../utils/validation";

const ROLES = ["ADMIN", "MANAGER", "MEMBER"] as const;
const USER_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
const PAYMENT_STATUSES = ["PENDING", "PAID", "FAILED", "CANCELLED"] as const;
const ENTITY_TYPES = [
  "USER",
  "ORGANIZATION",
  "INVITATION",
  "PROJECT",
  "SPRINT",
  "TASK",
  "COMMENT",
  "ATTACHMENT",
  "PAYMENT",
] as const;

const search = z.string().trim().min(1).max(100).optional();
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const date = (name: string) => z.coerce.date(`${name} must be a valid date (e.g. 2026-12-01)`).optional();
// `to=2026-12-15` means "until the end of that day", not its first millisecond.
const endDate = (name: string) =>
  z
    .preprocess(
      (v) => (typeof v === "string" && DAY_ONLY.test(v) ? `${v}T23:59:59.999Z` : v),
      z.coerce.date(`${name} must be a valid date (e.g. 2026-12-31)`),
    )
    .optional();
const booleanQuery = z.enum(["true", "false"]).transform((v) => v === "true");

// from <= to, when both are given.
const dateRange = <T extends { from?: Date; to?: Date }>(q: T) => !q.from || !q.to || q.from <= q.to;
const dateRangeError = { message: "`from` must be before `to`", path: ["from"] };

const listUsers = z.object({
  query: z.object({
    ...paginationQuery,
    role: z.enum(ROLES).optional(),
    status: z.enum(USER_STATUSES).optional(),
    provider: z.enum(["LOCAL", "GOOGLE"]).optional(),
    search,
    sortBy: z.enum(["createdAt", "name", "email", "lastLoginAt"]).default("createdAt"),
  }),
});

const updateRole = z.object({
  params: uuidParams("userId"),
  body: z.strictObject({ role: z.enum(ROLES, `role must be one of: ${ROLES.join(", ")}`) }),
});

const updateStatus = z.object({
  params: uuidParams("userId"),
  body: z.strictObject({
    status: z.enum(USER_STATUSES, `status must be one of: ${USER_STATUSES.join(", ")}`),
    reason: z.string().trim().min(3).max(500).optional(),
  }),
});

const listOrganizations = z.object({
  query: z.object({
    ...paginationQuery,
    // The effective plan: an expired PRO counts as FREE.
    plan: z.enum(["FREE", "PRO"]).optional(),
    search,
    includeDeleted: booleanQuery.default(false),
    sortBy: z.enum(["createdAt", "name"]).default("createdAt"),
  }),
});

const listPayments = z.object({
  query: z
    .object({
      ...paginationQuery,
      status: z.enum(PAYMENT_STATUSES).optional(),
      organizationId: uuid("organizationId").optional(),
      userId: uuid("userId").optional(),
      from: date("from"),
      to: endDate("to"),
      sortBy: z.enum(["createdAt", "amount", "paidAt"]).default("createdAt"),
    })
    .refine(dateRange, dateRangeError),
});

const listAuditLogs = z.object({
  query: z
    .object({
      ...paginationQuery,
      action: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z_]{3,50}$/, "action must look like TASK_STATUS_CHANGED")
        .optional(),
      entityType: z.enum(ENTITY_TYPES).optional(),
      entityId: uuid("entityId").optional(),
      actorId: uuid("actorId").optional(),
      organizationId: uuid("organizationId").optional(),
      from: date("from"),
      to: endDate("to"),
    })
    .refine(dateRange, dateRangeError),
});

export const AdminValidation = {
  listUsers,
  updateRole,
  updateStatus,
  listOrganizations,
  listPayments,
  listAuditLogs,
};

export type ListUsersQuery = z.infer<typeof listUsers>["query"];
export type UpdateRoleInput = z.infer<typeof updateRole>["body"];
export type UpdateStatusInput = z.infer<typeof updateStatus>["body"];
export type ListOrganizationsQuery = z.infer<typeof listOrganizations>["query"];
export type ListPaymentsQuery = z.infer<typeof listPayments>["query"];
export type ListAuditLogsQuery = z.infer<typeof listAuditLogs>["query"];
