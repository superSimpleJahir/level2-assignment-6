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

// "TODO,IN_PROGRESS" → ["TODO", "IN_PROGRESS"]: several values in one query parameter.
const csvOf = <T extends readonly [string, ...string[]]>(values: T, name: string) =>
  z
    .string()
    .transform((v) =>
      v
        .split(",")
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(values, `${name} must be one or more of: ${values.join(", ")}`)).min(1));

const booleanQuery = z.enum(["true", "false"]).transform((v) => v === "true");

const taskSortBy = z
  .enum(["createdAt", "updatedAt", "dueDate", "priority", "position", "number", "title"])
  .default("createdAt");

// GET /projects/:projectId/tasks — every filter is optional and they combine with AND.
const list = z.object({
  params: uuidParams("projectId"),
  query: z.object({
    ...paginationQuery,
    status: csvOf(TASK_STATUSES, "status").optional(),
    priority: csvOf(TASK_PRIORITIES, "priority").optional(),
    // a user id, "me", or "unassigned"
    assigneeId: z.union([z.enum(["me", "unassigned"]), uuid("assigneeId")]).optional(),
    reporterId: z.union([z.literal("me"), uuid("reporterId")]).optional(),
    labelId: uuid("labelId").optional(),
    sprintId: z.union([z.literal("backlog"), uuid("sprintId")]).optional(),
    // a task id (its subtasks), or "none" for top-level tasks only
    parentId: z.union([z.literal("none"), uuid("parentId")]).optional(),
    dueBefore: z.coerce.date("Invalid date").optional(),
    dueAfter: z.coerce.date("Invalid date").optional(),
    overdue: booleanQuery.optional(),
    // title / description text, or a task key such as "WEB-12"
    search: z.string().trim().min(1).max(100).optional(),
    sortBy: taskSortBy,
  }),
});

const myAssigned = z.object({
  query: z.object({
    ...paginationQuery,
    status: csvOf(TASK_STATUSES, "status").optional(),
    priority: csvOf(TASK_PRIORITIES, "priority").optional(),
    projectId: uuid("projectId").optional(),
    dueBefore: z.coerce.date("Invalid date").optional(),
    overdue: booleanQuery.optional(),
    sortBy: taskSortBy,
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

const changeStatus = z.object({
  params: uuidParams("taskId"),
  body: z.strictObject({
    status: z.enum(TASK_STATUSES, `status must be one of: ${TASK_STATUSES.join(", ")}`),
    // Optional reason, e.g. what to fix when the manager requests changes. Stored in the audit log.
    note: z.string().trim().min(1).max(500).optional(),
  }),
});

const assign = z.object({
  params: uuidParams("taskId"),
  body: z.strictObject({
    assigneeId: z
      .uuid({
        error: (issue) =>
          issue.input === undefined
            ? "assigneeId is required (a user id, or null to unassign)"
            : "assigneeId must be a valid UUID",
      })
      .nullable(),
  }),
});

// sprintId: null = backlog. position: to drop a card between two others, send the average of their positions.
const move = z.object({
  params: uuidParams("taskId"),
  body: z
    .strictObject({
      sprintId: uuid("sprintId").nullable().optional(),
      position: z.number().finite().min(0).max(1e12).optional(),
    })
    .refine((b) => b.sprintId !== undefined || b.position !== undefined, "Send sprintId and/or position"),
});

const board = z.object({
  params: uuidParams("projectId"),
  query: z.object({ sprintId: z.union([z.literal("backlog"), uuid("sprintId")]).optional() }),
});

const activity = z.object({
  params: uuidParams("taskId"),
  query: z.object({ ...paginationQuery }),
});

export const TaskValidation = {
  create,
  list,
  myAssigned,
  byId,
  update,
  changeStatus,
  assign,
  move,
  board,
  activity,
};

export type CreateTaskInput = z.infer<typeof create>["body"];
export type UpdateTaskInput = z.infer<typeof update>["body"];
export type ChangeStatusInput = z.infer<typeof changeStatus>["body"];
export type MoveTaskInput = z.infer<typeof move>["body"];
export type BoardQuery = z.infer<typeof board>["query"];
export type ActivityQuery = z.infer<typeof activity>["query"];
export type ListTasksQuery = z.infer<typeof list>["query"];
export type MyAssignedQuery = z.infer<typeof myAssigned>["query"];
