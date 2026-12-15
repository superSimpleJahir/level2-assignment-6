import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { uuidParams } from "../../utils/validation";

const orgName = z.string().trim().min(2, "Name must be at least 2 characters").max(100);
const description = z.string().trim().max(500, "Description must be at most 500 characters");

const create = z.object({
  body: z.strictObject({ name: orgName, description: description.optional() }),
});

const list = z.object({
  query: z.object({
    ...paginationQuery,
    sortBy: z.enum(["name", "createdAt"]).default("createdAt"),
    search: z.string().trim().max(100).optional(),
  }),
});

const byId = z.object({ params: uuidParams("orgId") });

const update = z.object({
  params: uuidParams("orgId"),
  body: z
    .strictObject({ name: orgName.optional(), description: description.nullable().optional() })
    .refine((b) => Object.keys(b).length > 0, "Send at least one of: name, description"),
});

const listMembers = z.object({
  params: uuidParams("orgId"),
  query: z.object({
    ...paginationQuery,
    sortBy: z.enum(["joinedAt", "name"]).default("joinedAt"),
    sortOrder: z.enum(["asc", "desc"]).default("asc"),
    search: z.string().trim().max(100).optional(),
  }),
});

const removeMember = z.object({ params: uuidParams("orgId", "userId") });

export const OrganizationValidation = { create, list, byId, update, listMembers, removeMember };

export type CreateOrgInput = z.infer<typeof create>["body"];
export type UpdateOrgInput = z.infer<typeof update>["body"];
export type ListOrgsQuery = z.infer<typeof list>["query"];
export type ListMembersQuery = z.infer<typeof listMembers>["query"];
