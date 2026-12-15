import type { Prisma, PrismaClient, TaskStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertProjectAccess, assertTaskAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { createNotifications } from "../../utils/notify";
import { buildMeta } from "../../utils/pagination";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from "./task.validation";

type Db = Prisma.TransactionClient | PrismaClient;

// New cards go to the bottom of their column, 1000 apart, so a card can later be dropped
// between two others with a fractional position (no renumbering).
export const POSITION_GAP = 1000;
const CLOSED_STATUSES: TaskStatus[] = ["DONE", "CANCELLED"];

export const taskSelect = {
  id: true,
  projectId: true,
  number: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  position: true,
  estimate: true,
  dueDate: true,
  sprintId: true,
  parentId: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  project: { select: { key: true } },
  assignee: { select: userSummarySelect },
  reporter: { select: userSummarySelect },
  sprint: { select: { id: true, name: true, status: true } },
  labels: { select: { label: { select: { id: true, name: true, color: true } } } },
  _count: {
    select: {
      subtasks: { where: { deletedAt: null } },
      comments: { where: { deletedAt: null } },
      attachments: { where: { deletedAt: null } },
    },
  },
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;

export const isOverdue = (t: { dueDate: Date | null; status: TaskStatus }, now = new Date()) =>
  t.dueDate !== null && t.dueDate < now && !CLOSED_STATUSES.includes(t.status);

// Flattens the row for the client: "WEB-12" key, plain label list, counts and the overdue flag.
export const toTaskView = ({ project, labels, _count, ...task }: TaskRow) => ({
  ...task,
  key: `${project.key}-${task.number}`,
  overdue: isOverdue(task),
  labels: labels.map((l) => l.label),
  subtaskCount: _count.subtasks,
  commentCount: _count.comments,
  attachmentCount: _count.attachments,
});

const fieldError = (field: string, message: string) => new AppError(400, message, [{ field, message }]);

export const assertProjectMember = async (db: Db, projectId: string, userId: string, field: string) => {
  const member = await db.projectMember.findFirst({
    where: { projectId, userId, user: { deletedAt: null, status: "ACTIVE" } },
    select: { id: true },
  });
  if (!member) throw fieldError(field, "The assignee must be an active member of this project");
};

// A task can only go into a sprint of the same project that isn't completed.
export const assertOpenSprint = async (db: Db, projectId: string, sprintId: string, field: string) => {
  const sprint = await db.sprint.findFirst({
    where: { id: sprintId, projectId },
    select: { status: true },
  });
  if (!sprint) throw fieldError(field, "The sprint doesn't exist in this project");
  if (sprint.status === "COMPLETED") throw fieldError(field, "Tasks can't be added to a completed sprint");
};

const assertLabels = async (db: Db, projectId: string, labelIds: string[]) => {
  if (!labelIds.length) return;
  const found = await db.label.count({ where: { id: { in: labelIds }, projectId } });
  if (found !== labelIds.length) throw fieldError("body.labelIds", "Every label must belong to this project");
};

// Bottom of the column: the highest position among tasks with the same sprint and status, plus the gap.
export const nextPosition = async (
  db: Db,
  projectId: string,
  sprintId: string | null,
  status: TaskStatus,
) => {
  const { _max } = await db.task.aggregate({
    where: { projectId, sprintId, status, deletedAt: null },
    _max: { position: true },
  });
  return (_max.position ?? 0) + POSITION_GAP;
};

// T4: the per-project counter is incremented with one atomic UPDATE ... RETURNING. The row lock it takes
// makes parallel creates in the same project wait for each other, so every task gets its own number.
const create = async (actor: Actor, projectId: string, input: CreateTaskInput, ctx: RequestContext) => {
  const { project, isOrgOwner } = await assertProjectAccess(projectId, actor, { write: true });

  // Assigning work is the manager's job. A member may only pick a task up for themselves.
  if (input.assigneeId && !isOrgOwner && input.assigneeId !== actor.id) {
    throw new AppError(403, "Members can only assign a new task to themselves");
  }

  let sprintId = input.sprintId ?? null;
  if (input.parentId) {
    const parent = await prisma.task.findFirst({
      where: { id: input.parentId, projectId, deletedAt: null },
      select: { parentId: true, sprintId: true },
    });
    if (!parent) throw fieldError("body.parentId", "The parent task doesn't exist in this project");
    if (parent.parentId) throw fieldError("body.parentId", "Subtasks can't have their own subtasks");
    if (input.sprintId === undefined) sprintId = parent.sprintId;
  }
  if (input.assigneeId) await assertProjectMember(prisma, projectId, input.assigneeId, "body.assigneeId");
  if (sprintId) await assertOpenSprint(prisma, projectId, sprintId, "body.sprintId");
  if (input.labelIds) await assertLabels(prisma, projectId, input.labelIds);

  const task = await prisma.$transaction(async (tx) => {
    const [counter] = await tx.$queryRaw<{ taskCounter: number }[]>`
      UPDATE "Project" SET "taskCounter" = "taskCounter" + 1
      WHERE "id" = ${projectId} AND "deletedAt" IS NULL
      RETURNING "taskCounter"`;
    if (!counter) throw new AppError(404, "Project not found");

    const created = await tx.task.create({
      data: {
        projectId,
        number: counter.taskCounter,
        title: input.title,
        description: input.description,
        priority: input.priority,
        dueDate: input.dueDate,
        estimate: input.estimate,
        sprintId,
        parentId: input.parentId,
        assigneeId: input.assigneeId,
        reporterId: actor.id,
        position: await nextPosition(tx, projectId, sprintId, "TODO"),
        labels: input.labelIds?.length
          ? { create: input.labelIds.map((labelId) => ({ labelId })) }
          : undefined,
      },
      select: taskSelect,
    });
    const view = toTaskView(created);

    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "TASK_CREATED",
      entityType: "TASK",
      entityId: created.id,
      metadata: { key: view.key, title: created.title, parentId: created.parentId, sprintId },
      ctx,
    });
    if (created.assignee) {
      await createNotifications(
        tx,
        [
          {
            userId: created.assignee.id,
            type: "TASK_ASSIGNED",
            title: `${view.key} was assigned to you`,
            message: `You were assigned "${created.title}" in ${project.name}.`,
            data: { taskId: created.id, projectId },
          },
        ],
        { excludeUserId: actor.id },
      );
    }
    return view;
  });
  return task;
};

const list = async (actor: Actor, projectId: string, query: ListTasksQuery) => {
  await assertProjectAccess(projectId, actor);

  const where: Prisma.TaskWhereInput = {
    projectId,
    deletedAt: null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.sprintId ? { sprintId: query.sprintId === "backlog" ? null : query.sprintId } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      select: taskSelect,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { number: "asc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return { data: rows.map(toTaskView), meta: buildMeta(total, query.page, query.limit) };
};

// Full details: subtasks with their progress and the parent task.
const getById = async (actor: Actor, taskId: string) => {
  await assertTaskAccess(taskId, actor);
  const task = await prisma.task.findUniqueOrThrow({
    where: { id: taskId },
    select: {
      ...taskSelect,
      parent: { select: { id: true, number: true, title: true, status: true } },
      subtasks: {
        where: { deletedAt: null },
        orderBy: { number: "asc" },
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          priority: true,
          estimate: true,
          dueDate: true,
          assignee: { select: userSummarySelect },
        },
      },
    },
  });
  const { parent, subtasks, ...rest } = task;
  const key = (n: number) => `${task.project.key}-${n}`;
  const done = subtasks.filter((s) => s.status === "DONE").length;
  return {
    ...toTaskView(rest),
    parent: parent ? { ...parent, key: key(parent.number) } : null,
    subtasks: subtasks.map((s) => ({ ...s, key: key(s.number), overdue: isOverdue(s) })),
    subtaskProgress: { done, total: subtasks.length },
  };
};

// Members may edit only tasks they reported or are assigned to. The label set is replaced as a whole.
const update = async (actor: Actor, taskId: string, input: UpdateTaskInput, ctx: RequestContext) => {
  const { task, project, isOrgOwner } = await assertTaskAccess(taskId, actor, { write: true });
  if (!isOrgOwner && task.reporterId !== actor.id && task.assigneeId !== actor.id) {
    throw new AppError(403, "You can only edit tasks you reported or are assigned to");
  }
  if (input.labelIds) await assertLabels(prisma, task.projectId, input.labelIds);

  return prisma.$transaction(async (tx) => {
    const before = await tx.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        description: true,
        priority: true,
        dueDate: true,
        estimate: true,
        labels: { select: { labelId: true } },
      },
    });

    const { labelIds, ...fields } = input;
    if (labelIds) {
      await tx.taskLabel.deleteMany({ where: { taskId } });
      if (labelIds.length)
        await tx.taskLabel.createMany({ data: labelIds.map((labelId) => ({ taskId, labelId })) });
    }
    const updated = await tx.task.update({ where: { id: taskId }, data: fields, select: taskSelect });

    // Only the fields that were sent are logged, before and after.
    const changed = Object.keys(input) as (keyof UpdateTaskInput)[];
    const pick = (src: Record<string, unknown>) =>
      Object.fromEntries(changed.map((k) => [k, src[k] ?? null])) as Prisma.InputJsonObject;
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "TASK_UPDATED",
      entityType: "TASK",
      entityId: taskId,
      metadata: {
        key: `${project.key}-${task.number}`,
        before: pick({ ...before, labelIds: before.labels.map((l) => l.labelId) }),
        after: pick({ ...updated, labelIds: updated.labels.map((l) => l.label.id) }),
      },
      ctx,
    });
    return toTaskView(updated);
  });
};

// T11: soft delete the task and its subtasks together.
// A member may delete only a task they reported that is still TODO; the manager may delete any task.
const softDelete = async (actor: Actor, taskId: string, ctx: RequestContext) => {
  const { task, project, isOrgOwner } = await assertTaskAccess(taskId, actor, { write: true });
  if (!isOrgOwner && (task.reporterId !== actor.id || task.status !== "TODO")) {
    throw new AppError(403, "Members can only delete tasks they reported that are still in TODO");
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id: taskId }, data: { deletedAt: now } });
    const subtasks = await tx.task.updateMany({
      where: { parentId: taskId, deletedAt: null },
      data: { deletedAt: now },
    });
    const key = `${project.key}-${task.number}`;
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "TASK_DELETED",
      entityType: "TASK",
      entityId: taskId,
      metadata: { key, title: task.title, deletedSubtasks: subtasks.count },
      ctx,
    });
    return { id: taskId, key, deletedAt: now, deletedSubtasks: subtasks.count };
  });
};

export const TaskService = { create, list, getById, update, softDelete };
