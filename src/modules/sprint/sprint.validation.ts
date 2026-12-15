import { z } from "zod";
import { uuidParams } from "../../utils/validation";

const sprintName = z.string("Sprint name is required").trim().min(2).max(100);
const goal = z.string().trim().max(500, "Goal must be at most 500 characters");
const date = z.coerce.date("Invalid date");

const endsAfterStart = (b: { startDate?: Date; endDate?: Date }) =>
  !b.startDate || !b.endDate || b.endDate > b.startDate;
const endsAfterStartError = { message: "endDate must be after startDate", path: ["endDate"] };

const create = z.object({
  params: uuidParams("projectId"),
  body: z
    .strictObject({ name: sprintName, goal: goal.optional(), startDate: date, endDate: date })
    .refine(endsAfterStart, endsAfterStartError),
});

const list = z.object({
  params: uuidParams("projectId"),
  query: z.object({ status: z.enum(["PLANNED", "ACTIVE", "COMPLETED"]).optional() }),
});

const update = z.object({
  params: uuidParams("sprintId"),
  body: z
    .strictObject({
      name: sprintName.optional(),
      goal: goal.nullable().optional(),
      startDate: date.optional(),
      endDate: date.optional(),
    })
    .refine((b) => Object.keys(b).length > 0, "Send at least one of: name, goal, startDate, endDate")
    .refine(endsAfterStart, endsAfterStartError),
});

const start = z.object({
  params: uuidParams("sprintId"),
  body: z.strictObject({}).optional(),
});

// Unfinished tasks go to the backlog (default) or to a PLANNED sprint of the same project.
const complete = z.object({
  params: uuidParams("sprintId"),
  body: z
    .strictObject({
      moveUnfinishedTo: z
        .union([
          z.literal("BACKLOG"),
          z.uuid('moveUnfinishedTo must be "BACKLOG" or the id of a PLANNED sprint'),
        ])
        .default("BACKLOG"),
    })
    .default({ moveUnfinishedTo: "BACKLOG" }),
});

export const SprintValidation = { create, list, update, start, complete };

export type CreateSprintInput = z.infer<typeof create>["body"];
export type UpdateSprintInput = z.infer<typeof update>["body"];
export type ListSprintsQuery = z.infer<typeof list>["query"];
export type CompleteSprintInput = z.infer<typeof complete>["body"];
