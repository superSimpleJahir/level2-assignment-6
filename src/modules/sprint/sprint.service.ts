import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertProjectAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { invalidateAnalytics } from "../../utils/cache";
import { createNotifications } from "../../utils/notify";
import type { RequestContext } from "../../utils/requestContext";
import type {
  CompleteSprintInput,
  CreateSprintInput,
  ListSprintsQuery,
  UpdateSprintInput,
} from "./sprint.validation";

export const sprintSelect = {
  id: true,
  projectId: true,
  name: true,
  goal: true,
  status: true,
  startDate: true,
  endDate: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SprintSelect;

const OPEN_STATUSES = { notIn: ["DONE", "CANCELLED"] } satisfies Prisma.EnumTaskStatusFilter;

const findSprint = async (sprintId: string) => {
  const sprint = await prisma.sprint.findUnique({ where: { id: sprintId }, select: sprintSelect });
  if (!sprint) throw new AppError(404, "Sprint not found");
  return sprint;
};

const datesError = () =>
  new AppError(400, "endDate must be after startDate", [
    { field: "body.endDate", message: "endDate must be after startDate" },
  ]);

const create = async (actor: Actor, projectId: string, input: CreateSprintInput, ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true });
  return prisma.$transaction(async (tx) => {
    const sprint = await tx.sprint.create({ data: { projectId, ...input }, select: sprintSelect });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "SPRINT_CREATED",
      entityType: "SPRINT",
      entityId: sprint.id,
      metadata: { name: sprint.name, projectKey: project.key },
      ctx,
    });
    return sprint;
  });
};

// Every sprint of the project with its task count and story points (total and done).
const list = async (actor: Actor, projectId: string, query: ListSprintsQuery) => {
  await assertProjectAccess(projectId, actor);
  const sprints = await prisma.sprint.findMany({
    where: { projectId, ...(query.status ? { status: query.status } : {}) },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
    select: sprintSelect,
  });
  if (!sprints.length) return [];

  const groups = await prisma.task.groupBy({
    by: ["sprintId", "status"],
    where: { projectId, deletedAt: null, sprintId: { in: sprints.map((s) => s.id) } },
    _count: { _all: true },
    _sum: { estimate: true },
  });

  return sprints.map((sprint) => {
    const stats = { taskCount: 0, doneCount: 0, totalPoints: 0, completedPoints: 0 };
    for (const g of groups) {
      if (g.sprintId !== sprint.id) continue;
      const points = g._sum.estimate ?? 0;
      stats.taskCount += g._count._all;
      stats.totalPoints += points;
      if (g.status === "DONE") {
        stats.doneCount += g._count._all;
        stats.completedPoints += points;
      }
    }
    return { ...sprint, ...stats };
  });
};

const update = async (actor: Actor, sprintId: string, input: UpdateSprintInput) => {
  const sprint = await findSprint(sprintId);
  await assertProjectAccess(sprint.projectId, actor, { manage: true });
  if (sprint.status === "COMPLETED") throw new AppError(409, "A completed sprint can't be edited");

  const startDate = input.startDate ?? sprint.startDate;
  const endDate = input.endDate ?? sprint.endDate;
  if (endDate <= startDate) throw datesError();

  const { count } = await prisma.sprint.updateMany({
    where: { id: sprintId, status: { not: "COMPLETED" } },
    data: input,
  });
  if (count === 0) throw new AppError(409, "A completed sprint can't be edited");
  await invalidateAnalytics({ projectIds: [sprint.projectId] });
  return prisma.sprint.findUniqueOrThrow({ where: { id: sprintId }, select: sprintSelect });
};

// T7: PLANNED → ACTIVE, only if no other sprint of the project is active. The service checks it, and the
// partial unique index "sprint_one_active_per_project" stops two parallel starts at the database.
const start = async (actor: Actor, sprintId: string, ctx: RequestContext) => {
  const sprint = await findSprint(sprintId);
  const { project } = await assertProjectAccess(sprint.projectId, actor, { manage: true });
  if (sprint.status !== "PLANNED") {
    throw new AppError(409, `Only a PLANNED sprint can be started (this one is ${sprint.status})`);
  }

  let result: { sprint: typeof sprint; notifiedAssignees: number };
  try {
    result = await prisma.$transaction(async (tx) => {
      const active = await tx.sprint.findFirst({
        where: { projectId: sprint.projectId, status: "ACTIVE" },
        select: { name: true },
      });
      if (active) {
        throw new AppError(
          409,
          `"${active.name}" is already active. Complete it before starting another sprint`,
        );
      }

      const { count } = await tx.sprint.updateMany({
        where: { id: sprintId, status: "PLANNED" },
        data: { status: "ACTIVE", startedAt: new Date() },
      });
      if (count === 0) throw new AppError(409, "The sprint was changed by another request, please retry");

      await writeAudit(tx, {
        actorId: actor.id,
        organizationId: project.organizationId,
        action: "SPRINT_STARTED",
        entityType: "SPRINT",
        entityId: sprintId,
        metadata: { name: sprint.name, projectKey: project.key },
        ctx,
      });

      const assignees = await tx.task.findMany({
        where: { sprintId, deletedAt: null, assigneeId: { not: null }, status: OPEN_STATUSES },
        distinct: ["assigneeId"],
        select: { assigneeId: true },
      });
      const notified = await createNotifications(
        tx,
        assignees.flatMap(({ assigneeId }) =>
          assigneeId
            ? [
                {
                  userId: assigneeId,
                  type: "SPRINT_STARTED" as const,
                  title: `${sprint.name} started`,
                  message: `Sprint "${sprint.name}" in ${project.name} has started. You have tasks in it.`,
                  data: { sprintId, projectId: project.id },
                },
              ]
            : [],
        ),
        { excludeUserId: actor.id },
      );

      const started = await tx.sprint.findUniqueOrThrow({ where: { id: sprintId }, select: sprintSelect });
      return { sprint: started, notifiedAssignees: notified };
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError(409, "Another sprint of this project is already active");
    }
    throw err;
  }
  await invalidateAnalytics({ projectIds: [sprint.projectId], organizationId: project.organizationId });
  return result;
};

// T8: ACTIVE → COMPLETED. Unfinished tasks (not DONE / CANCELLED) move to the backlog or to a
// PLANNED sprint, all in one transaction, so no sprint is ever left half-closed.
const complete = async (actor: Actor, sprintId: string, input: CompleteSprintInput, ctx: RequestContext) => {
  const sprint = await findSprint(sprintId);
  const { project } = await assertProjectAccess(sprint.projectId, actor, { manage: true });
  if (sprint.status !== "ACTIVE") {
    throw new AppError(409, `Only an ACTIVE sprint can be completed (this one is ${sprint.status})`);
  }
  const targetId = input.moveUnfinishedTo === "BACKLOG" ? null : input.moveUnfinishedTo;
  if (targetId === sprintId) throw new AppError(400, "Unfinished tasks can't be moved into the same sprint");

  const result = await prisma.$transaction(async (tx) => {
    const target = targetId
      ? await tx.sprint.findFirst({
          where: { id: targetId, projectId: sprint.projectId },
          select: { id: true, name: true, status: true },
        })
      : null;
    if (targetId) {
      if (!target) throw new AppError(400, "The target sprint doesn't exist in this project");
      if (target.status !== "PLANNED") {
        throw new AppError(400, "Unfinished tasks can only be moved to a PLANNED sprint");
      }
    }

    const completedAt = new Date();
    const { count } = await tx.sprint.updateMany({
      where: { id: sprintId, status: "ACTIVE" },
      data: { status: "COMPLETED", completedAt },
    });
    if (count === 0) throw new AppError(409, "The sprint was changed by another request, please retry");

    const groups = await tx.task.groupBy({
      by: ["status"],
      where: { sprintId, deletedAt: null },
      _count: { _all: true },
      _sum: { estimate: true },
    });
    const moved = await tx.task.updateMany({
      where: { sprintId, deletedAt: null, status: OPEN_STATUSES },
      data: { sprintId: targetId },
    });

    let totalTasks = 0;
    let totalPoints = 0;
    let completed = 0;
    let cancelled = 0;
    let completedPoints = 0;
    for (const g of groups) {
      const points = g._sum.estimate ?? 0;
      totalTasks += g._count._all;
      totalPoints += points;
      if (g.status === "DONE") {
        completed += g._count._all;
        completedPoints += points;
      }
      if (g.status === "CANCELLED") cancelled += g._count._all;
    }
    const summary = {
      totalTasks,
      completed,
      cancelled,
      moved: moved.count,
      movedTo: target ? { id: target.id, name: target.name } : "BACKLOG",
      totalPoints,
      completedPoints,
      completionRate:
        totalTasks - cancelled > 0 ? Math.round((completed / (totalTasks - cancelled)) * 100) : 0,
    };

    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "SPRINT_COMPLETED",
      entityType: "SPRINT",
      entityId: sprintId,
      metadata: { name: sprint.name, ...summary },
      ctx,
    });

    const updated = await tx.sprint.findUniqueOrThrow({ where: { id: sprintId }, select: sprintSelect });
    return { sprint: updated, summary };
  });
  await invalidateAnalytics({ projectIds: [sprint.projectId], organizationId: project.organizationId });
  return result;
};

export const SprintService = { create, list, update, start, complete };
