import { Prisma, type TaskStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertOrgMember, assertOrgOwner, assertProjectAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { buildMeta } from "../../utils/pagination";
import { effectivePlan, getOrgUsage, planLimitError, planLimitsFor } from "../../utils/plan";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";
import { runSerializable } from "../../utils/transaction";
import type { CreateProjectInput, ListProjectsQuery, UpdateProjectInput } from "./project.validation";

const TASK_STATUSES: TaskStatus[] = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"];

export const projectListSelect = {
  id: true,
  organizationId: true,
  name: true,
  key: true,
  description: true,
  status: true,
  startDate: true,
  dueDate: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: userSummarySelect },
  _count: {
    select: {
      members: true,
      tasks: { where: { deletedAt: null } },
    },
  },
} satisfies Prisma.ProjectSelect;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectListSelect }>;

const toProjectView = ({ _count, ...project }: ProjectRow) => ({
  ...project,
  memberCount: _count.members,
  taskCount: _count.tasks,
});

// FREE allows 3 active projects. Counted inside a SERIALIZABLE transaction, so two parallel
// requests can't both create (or unarchive) the last allowed project.
const assertProjectSlot = async (tx: Prisma.TransactionClient, orgId: string) => {
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: orgId },
    select: { plan: true, planExpiresAt: true },
  });
  const { maxActiveProjects } = planLimitsFor(org);
  if (maxActiveProjects === null) return;
  const { activeProjects } = await getOrgUsage(tx, orgId);
  if (activeProjects >= maxActiveProjects) {
    throw planLimitError(
      `Project limit reached: the ${effectivePlan(org)} plan allows ${maxActiveProjects} active projects`,
    );
  }
};

// T3: plan limit check → project → creator becomes a project member → audit.
const create = async (actor: Actor, orgId: string, input: CreateProjectInput, ctx: RequestContext) => {
  await assertOrgOwner(orgId, actor);

  try {
    return await runSerializable(async (tx) => {
      const taken = await tx.project.findUnique({
        where: { organizationId_key: { organizationId: orgId, key: input.key } },
        select: { id: true },
      });
      // Keys stay reserved after a soft delete, so old task numbers (WEB-12) never point at a new project.
      if (taken) throw new AppError(409, `Project key ${input.key} is already used in this organization`);

      await assertProjectSlot(tx, orgId);

      const project = await tx.project.create({
        data: {
          organizationId: orgId,
          name: input.name,
          key: input.key,
          description: input.description,
          startDate: input.startDate,
          dueDate: input.dueDate,
          createdById: actor.id,
          members: { create: { userId: actor.id } },
        },
        select: projectListSelect,
      });
      await writeAudit(tx, {
        actorId: actor.id,
        organizationId: orgId,
        action: "PROJECT_CREATED",
        entityType: "PROJECT",
        entityId: project.id,
        metadata: { name: project.name, key: project.key },
        ctx,
      });
      return toProjectView(project);
    });
  } catch (err) {
    // A parallel create with the same key loses the unique index race.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError(409, `Project key ${input.key} is already used in this organization`);
    }
    throw err;
  }
};

// Owner and admin see every project of the organization; a member sees only the projects they were added to.
const list = async (actor: Actor, orgId: string, query: ListProjectsQuery) => {
  const { isOwner } = await assertOrgMember(orgId, actor);
  const seesAll = isOwner || actor.role === "ADMIN";

  const where: Prisma.ProjectWhereInput = {
    organizationId: orgId,
    deletedAt: null,
    ...(seesAll ? {} : { members: { some: { userId: actor.id } } }),
    ...(query.status ? { status: query.status } : {}),
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: "insensitive" } },
            { key: { contains: query.search, mode: "insensitive" } },
            { description: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.ProjectOrderByWithRelationInput[] = [
    query.sortBy === "dueDate"
      ? { dueDate: { sort: query.sortOrder, nulls: "last" } }
      : { [query.sortBy]: query.sortOrder },
    { id: "asc" },
  ];

  const [total, rows] = await Promise.all([
    prisma.project.count({ where }),
    prisma.project.findMany({
      where,
      orderBy,
      select: projectListSelect,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return { data: rows.map(toProjectView), meta: buildMeta(total, query.page, query.limit) };
};

// Members, labels, a sprint summary and task counts per status.
const getById = async (actor: Actor, projectId: string) => {
  const { isOrgOwner } = await assertProjectAccess(projectId, actor);

  const [project, statusGroups, sprintGroups, activeSprint] = await Promise.all([
    prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: {
        ...projectListSelect,
        taskCounter: true,
        organization: { select: { id: true, name: true, slug: true } },
        members: {
          orderBy: { addedAt: "asc" },
          select: { addedAt: true, user: { select: { ...userSummarySelect, role: true } } },
        },
        labels: { orderBy: { name: "asc" }, select: { id: true, name: true, color: true } },
      },
    }),
    prisma.task.groupBy({
      by: ["status"],
      where: { projectId, deletedAt: null },
      _count: { _all: true },
    }),
    prisma.sprint.groupBy({ by: ["status"], where: { projectId }, _count: { _all: true } }),
    prisma.sprint.findFirst({
      where: { projectId, status: "ACTIVE" },
      select: { id: true, name: true, goal: true, startDate: true, endDate: true, startedAt: true },
    }),
  ]);

  const tasksByStatus = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  for (const g of statusGroups) tasksByStatus[g.status] = g._count._all;
  const sprintCounts = { PLANNED: 0, ACTIVE: 0, COMPLETED: 0 };
  for (const g of sprintGroups) sprintCounts[g.status] = g._count._all;

  const { _count, members, ...rest } = project;
  return {
    ...rest,
    isOwner: isOrgOwner,
    memberCount: _count.members,
    taskCount: _count.tasks,
    members: members.map((m) => ({ ...m.user, addedAt: m.addedAt })),
    tasksByStatus,
    sprints: { ...sprintCounts, active: activeSprint },
  };
};

const update = async (actor: Actor, projectId: string, input: UpdateProjectInput, ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true });

  return prisma.$transaction(async (tx) => {
    const before = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { name: true, description: true, startDate: true, dueDate: true },
    });
    // Only one of the two dates may be sent, so the order is checked against the stored value too.
    const startDate = input.startDate === undefined ? before.startDate : input.startDate;
    const dueDate = input.dueDate === undefined ? before.dueDate : input.dueDate;
    if (startDate && dueDate && dueDate < startDate) {
      throw new AppError(400, "dueDate must be on or after startDate", [
        { field: "body.dueDate", message: "dueDate must be on or after startDate" },
      ]);
    }

    const updated = await tx.project.update({
      where: { id: projectId },
      data: input,
      select: projectListSelect,
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "PROJECT_UPDATED",
      entityType: "PROJECT",
      entityId: projectId,
      metadata: {
        before,
        after: {
          name: updated.name,
          description: updated.description,
          startDate: updated.startDate,
          dueDate: updated.dueDate,
        },
      },
      ctx,
    });
    return toProjectView(updated);
  });
};

// T11: the project and its tasks are soft deleted together.
const softDelete = async (actor: Actor, projectId: string, ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true, allowArchived: true });
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    await tx.project.update({ where: { id: projectId }, data: { deletedAt: now } });
    const tasks = await tx.task.updateMany({
      where: { projectId, deletedAt: null },
      data: { deletedAt: now },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "PROJECT_DELETED",
      entityType: "PROJECT",
      entityId: projectId,
      metadata: { key: project.key, name: project.name, deletedTasks: tasks.count },
      ctx,
    });
    return { id: projectId, deletedAt: now, deletedTasks: tasks.count };
  });
};

export const ProjectService = { create, list, getById, update, softDelete, assertProjectSlot };
