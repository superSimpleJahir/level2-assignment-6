import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { uuid, uuidParams } from "../../utils/validation";

const TASK_STATUSES = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"] as const;
const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;

const title = z.string("Title is required").trim().min(1, "Title is required").max(200);
const description = z.string().trim().max(10_000, "Description must be at most 10000 characters");
const priority = z.enum(TASK_PRIORITIES);
const estimate = z.number().int("Estimate must be a whole number").min(0).max(100);
const dueDate = z.coerce.date("Invalid date");
const labelIds = z
  .array(z.uuid("Each label id must be a valid UUID"))
  .max(20, "At most 20 labels per task")
  .transform((ids) => [...new Set(ids)]);

const create = z.object({
  params: uuidParams("projectId"),
  body: z.strictObject({
    title,
    description: description.optional(),
    priority: priority.optional(),
    assigneeId: uuid("assigneeId").optional(),
    // null = backlog. Left out: a subtask inherits its parent's sprint, any other task goes to the backlog.
    sprintId: uuid("sprintId").nullable().optional(),
    parentId: uuid("parentId").optional(),
    dueDate: dueDate.optional(),
    estimate: estimate.optional(),
    labelIds: labelIds.optional(),
  }),
});

const list = z.object({
  params: uuidParams("projectId"),
  query: z.object({
    ...paginationQuery,
    status: z.enum(TASK_STATUSES).optional(),
    sprintId: z.union([z.literal("backlog"), uuid("sprintId")]).optional(),
    sortBy: z
      .enum(["createdAt", "updatedAt", "dueDate", "priority", "position", "number"])
      .default("createdAt"),
  }),
});

const byId = z.object({ params: uuidParams("taskId") });

// Status, assignee and sprint have their own endpoints, so their rules can't be skipped through a plain edit.
const update = z.object({
  params: uuidParams("taskId"),
  body: z
    .strictObject({
      title: title.optional(),
      description: description.nullable().optional(),
      priority: priority.optional(),
      dueDate: dueDate.nullable().optional(),
      estimate: estimate.nullable().optional(),
      labelIds: labelIds.optional(),
    })
    .refine((b) => Object.keys(b).length > 0, "Send at least one field to update"),
});

export const TaskValidation = { create, list, byId, update };

export type CreateTaskInput = z.infer<typeof create>["body"];
export type UpdateTaskInput = z.infer<typeof update>["body"];
export type ListTasksQuery = z.infer<typeof list>["query"];
