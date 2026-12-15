import { Prisma, type TaskStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertOrgMember, assertOrgOwner, assertProjectAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { invalidateAnalytics } from "../../utils/cache";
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

  let result: ReturnType<typeof toProjectView>;
  try {
    result = await runSerializable(async (tx) => {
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
  await invalidateAnalytics({ organizationId: orgId });
  return result;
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

  const result = await prisma.$transaction(async (tx) => {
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
  await invalidateAnalytics({ projectIds: [projectId], organizationId: project.organizationId });
  return result;
};

// T11: the project and its tasks are soft deleted together.
const softDelete = async (actor: Actor, projectId: string, ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true, allowArchived: true });
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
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
  await invalidateAnalytics({ projectIds: [projectId], organizationId: project.organizationId });
  return result;
};

// ACTIVE ⇄ ARCHIVED. An archived project is read-only and doesn't count toward the plan's project limit,
// so unarchiving has to pass the limit check again.
const setArchived = async (actor: Actor, projectId: string, archived: boolean, ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true, allowArchived: true });
  const target = archived ? "ARCHIVED" : "ACTIVE";
  if (project.status === target) {
    throw new AppError(409, `Project is already ${archived ? "archived" : "active"}`);
  }

  const result = await runSerializable(async (tx) => {
    if (!archived) await assertProjectSlot(tx, project.organizationId);
    const { count } = await tx.project.updateMany({
      where: { id: projectId, status: project.status, deletedAt: null },
      data: { status: target },
    });
    if (count === 0) throw new AppError(409, "The project was changed by another request, please retry");
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "PROJECT_ARCHIVED",
      entityType: "PROJECT",
      entityId: projectId,
      metadata: { from: project.status, to: target },
      ctx,
    });
    const updated = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
      select: projectListSelect,
    });
    return toProjectView(updated);
  });
  await invalidateAnalytics({ projectIds: [projectId], organizationId: project.organizationId });
  return result;
};

// Only members of the project's organization can be added. Users already in the project are skipped.
const addMembers = async (actor: Actor, projectId: string, userIds: string[], ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true });

  const orgMembers = await prisma.organizationMember.findMany({
    where: { organizationId: project.organizationId, userId: { in: userIds }, user: { deletedAt: null } },
    select: { userId: true },
  });
  const allowed = new Set(orgMembers.map((m) => m.userId));
  const notInOrg = userIds.filter((id) => !allowed.has(id));
  if (notInOrg.length) {
    throw new AppError(
      400,
      "Only members of the organization can be added to its projects",
      notInOrg.map((id) => ({
        field: "body.userIds",
        message: `${id} is not a member of this organization`,
      })),
    );
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.projectMember.findMany({
      where: { projectId, userId: { in: userIds } },
      select: { userId: true },
    });
    const already = new Set(existing.map((m) => m.userId));
    const toAdd = userIds.filter((id) => !already.has(id));

    if (toAdd.length) {
      await tx.projectMember.createMany({
        data: toAdd.map((userId) => ({ projectId, userId })),
        skipDuplicates: true,
      });
      await writeAudit(tx, {
        actorId: actor.id,
        organizationId: project.organizationId,
        action: "PROJECT_MEMBER_ADDED",
        entityType: "PROJECT",
        entityId: projectId,
        metadata: { userIds: toAdd },
        ctx,
      });
    }
    const added = await tx.user.findMany({ where: { id: { in: toAdd } }, select: userSummarySelect });
    return { added, alreadyMembers: [...already] };
  });
};

// T10: removing someone from a project also unassigns their open tasks in it.
const removeMember = async (actor: Actor, projectId: string, userId: string, ctx: RequestContext) => {
  const { project } = await assertProjectAccess(projectId, actor, { manage: true });
  if (userId === actor.id) {
    throw new AppError(400, "The organization owner is always a member of its projects");
  }

  const result = await prisma.$transaction(async (tx) => {
    const membership = await tx.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { id: true },
    });
    if (!membership) throw new AppError(404, "This user is not a member of the project");

    await tx.projectMember.delete({ where: { id: membership.id } });
    const tasks = await tx.task.updateMany({
      where: { projectId, assigneeId: userId, deletedAt: null, status: { notIn: ["DONE", "CANCELLED"] } },
      data: { assigneeId: null },
    });
    const summary = { userId, unassignedTasks: tasks.count };
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "PROJECT_MEMBER_REMOVED",
      entityType: "PROJECT",
      entityId: projectId,
      metadata: summary,
      ctx,
    });
    return summary;
  });
  await invalidateAnalytics({ projectIds: [projectId], organizationId: project.organizationId });
  return result;
};

export const ProjectService = {
  create,
  list,
  getById,
  update,
  softDelete,
  setArchived,
  addMembers,
  removeMember,
  assertProjectSlot,
};
