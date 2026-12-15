import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { uuidParams } from "../../utils/validation";

const projectName = z.string().trim().min(2, "Name must be at least 2 characters").max(120);
const description = z.string().trim().max(2000, "Description must be at most 2000 characters");

// "web" is accepted and stored as "WEB". The key is the prefix of every task number (WEB-12) and never changes.
const projectKey = z
  .string("Project key is required")
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, "Key must be 2-10 letters or digits and start with a letter (e.g. WEB)");

const dateOnly = z.coerce.date("Invalid date");

const datesInOrder = (b: { startDate?: Date | null; dueDate?: Date | null }) =>
  !b.startDate || !b.dueDate || b.dueDate >= b.startDate;

const create = z.object({
  params: uuidParams("orgId"),
  body: z
    .strictObject({
      name: projectName,
      key: projectKey,
      description: description.optional(),
      startDate: dateOnly.optional(),
      dueDate: dateOnly.optional(),
    })
    .refine(datesInOrder, { message: "dueDate must be on or after startDate", path: ["dueDate"] }),
});

const list = z.object({
  params: uuidParams("orgId"),
  query: z.object({
    ...paginationQuery,
    status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
    search: z.string().trim().max(100).optional(),
    sortBy: z.enum(["name", "createdAt", "dueDate"]).default("createdAt"),
  }),
});

const byId = z.object({ params: uuidParams("projectId") });

const update = z.object({
  params: uuidParams("projectId"),
  body: z
    .strictObject({
      name: projectName.optional(),
      description: description.nullable().optional(),
      startDate: dateOnly.nullable().optional(),
      dueDate: dateOnly.nullable().optional(),
    })
    .refine((b) => Object.keys(b).length > 0, "Send at least one of: name, description, startDate, dueDate")
    .refine(datesInOrder, { message: "dueDate must be on or after startDate", path: ["dueDate"] }),
});

const archive = z.object({
  params: uuidParams("projectId"),
  body: z.strictObject({ archived: z.boolean("archived must be true or false") }),
});

const addMembers = z.object({
  params: uuidParams("projectId"),
  body: z.strictObject({
    userIds: z
      .array(z.uuid("Each user id must be a valid UUID"))
      .min(1, "Send at least one user id")
      .max(50)
      .transform((ids) => [...new Set(ids)]),
  }),
});

const removeMember = z.object({ params: uuidParams("projectId", "userId") });

export const ProjectValidation = { create, list, byId, update, archive, addMembers, removeMember };

export type CreateProjectInput = z.infer<typeof create>["body"];
export type UpdateProjectInput = z.infer<typeof update>["body"];
export type AddMembersInput = z.infer<typeof addMembers>["body"];
export type ListProjectsQuery = z.infer<typeof list>["query"];
