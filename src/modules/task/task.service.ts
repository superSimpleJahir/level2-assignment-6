import type { Prisma, PrismaClient, TaskStatus } from "@prisma/client";
import { describeAllowed, findTransition } from "../../constants/taskTransitions";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertProjectAccess, assertTaskAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { invalidateAnalytics } from "../../utils/cache";
import { createNotifications } from "../../utils/notify";
import { buildMeta } from "../../utils/pagination";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";
import type {
  ActivityQuery,
  BoardQuery,
  ChangeStatusInput,
  CreateTaskInput,
  ListTasksQuery,
  MoveTaskInput,
  MyAssignedQuery,
  UpdateTaskInput,
} from "./task.validation";

type Db = Prisma.TransactionClient | PrismaClient;

// New cards go to the bottom of their column, 1000 apart, so a card can later be dropped
// between two others with a fractional position (no renumbering).
export const POSITION_GAP = 1000;
const CLOSED_STATUSES: TaskStatus[] = ["DONE", "CANCELLED"];
const BOARD_COLUMNS: TaskStatus[] = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"];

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
  await invalidateAnalytics({ projectIds: [projectId], organizationId: project.organizationId });
  return task;
};

const DUE_SORT_NULLS_LAST = (order: "asc" | "desc") => ({ dueDate: { sort: order, nulls: "last" as const } });

const taskOrderBy = (sortBy: string, sortOrder: "asc" | "desc"): Prisma.TaskOrderByWithRelationInput[] => [
  sortBy === "dueDate" ? DUE_SORT_NULLS_LAST(sortOrder) : { [sortBy]: sortOrder },
  { number: "asc" },
];

// Filters shared by the project task list and "my assigned tasks".
const commonFilters = (
  query: Pick<ListTasksQuery, "status" | "priority" | "dueBefore" | "overdue">,
  now: Date,
): Prisma.TaskWhereInput[] => {
  const and: Prisma.TaskWhereInput[] = [];
  if (query.status) and.push({ status: { in: query.status } });
  if (query.priority) and.push({ priority: { in: query.priority } });
  if (query.dueBefore) and.push({ dueDate: { lte: query.dueBefore } });
  if (query.overdue === true) and.push({ dueDate: { lt: now }, status: { notIn: CLOSED_STATUSES } });
  if (query.overdue === false) {
    and.push({ OR: [{ dueDate: null }, { dueDate: { gte: now } }, { status: { in: CLOSED_STATUSES } }] });
  }
  return and;
};

// "WEB-12" (this project's key) or "12" → match the task number; any text → title / description.
const searchFilter = (search: string, projectKey: string): Prisma.TaskWhereInput => {
  const or: Prisma.TaskWhereInput[] = [
    { title: { contains: search, mode: "insensitive" } },
    { description: { contains: search, mode: "insensitive" } },
  ];
  const keyMatch = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,9})$/.exec(search);
  if (keyMatch?.[1]?.toUpperCase() === projectKey) or.push({ number: Number(keyMatch[2]) });
  if (/^\d{1,9}$/.test(search)) or.push({ number: Number(search) });
  return { OR: or };
};

// Pagination + filters (status, priority, assignee, reporter, label, sprint/backlog, parent, due dates,
// overdue) + search + sorting. Every filter is optional and they combine with AND.
const list = async (actor: Actor, projectId: string, query: ListTasksQuery) => {
  const { project } = await assertProjectAccess(projectId, actor);
  const now = new Date();

  const and = commonFilters(query, now);
  if (query.assigneeId) {
    and.push({
      assigneeId:
        query.assigneeId === "unassigned" ? null : query.assigneeId === "me" ? actor.id : query.assigneeId,
    });
  }
  if (query.reporterId) and.push({ reporterId: query.reporterId === "me" ? actor.id : query.reporterId });
  if (query.labelId) and.push({ labels: { some: { labelId: query.labelId } } });
  if (query.sprintId) and.push({ sprintId: query.sprintId === "backlog" ? null : query.sprintId });
  if (query.parentId) and.push({ parentId: query.parentId === "none" ? null : query.parentId });
  if (query.dueAfter) and.push({ dueDate: { gte: query.dueAfter } });
  if (query.search) and.push(searchFilter(query.search, project.key));

  const where: Prisma.TaskWhereInput = { projectId, deletedAt: null, AND: and };
  const [total, rows] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      select: taskSelect,
      orderBy: taskOrderBy(query.sortBy, query.sortOrder),
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return { data: rows.map(toTaskView), meta: buildMeta(total, query.page, query.limit) };
};

// Tasks assigned to me across every organization and project I can still see.
const myAssigned = async (actor: Actor, query: MyAssignedQuery) => {
  const and = commonFilters(query, new Date());
  if (query.projectId) and.push({ projectId: query.projectId });

  const where: Prisma.TaskWhereInput = {
    assigneeId: actor.id,
    deletedAt: null,
    project: { deletedAt: null, organization: { deletedAt: null } },
    AND: and,
  };
  const [total, rows] = await Promise.all([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      select: {
        ...taskSelect,
        project: { select: { key: true, id: true, name: true, organizationId: true } },
      },
      orderBy: taskOrderBy(query.sortBy, query.sortOrder),
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return {
    data: rows.map((row) => ({
      ...toTaskView(row),
      project: { id: row.project.id, key: row.project.key, name: row.project.name },
      organizationId: row.project.organizationId,
    })),
    meta: buildMeta(total, query.page, query.limit),
  };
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

  const result = await prisma.$transaction(async (tx) => {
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
  await invalidateAnalytics({ projectIds: [task.projectId], organizationId: project.organizationId });
  return result;
};

// T11: soft delete the task and its subtasks together.
// A member may delete only a task they reported that is still TODO; the manager may delete any task.
const softDelete = async (actor: Actor, taskId: string, ctx: RequestContext) => {
  const { task, project, isOrgOwner } = await assertTaskAccess(taskId, actor, { write: true });
  if (!isOrgOwner && (task.reporterId !== actor.id || task.status !== "TODO")) {
    throw new AppError(403, "Members can only delete tasks they reported that are still in TODO");
  }

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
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
  await invalidateAnalytics({ projectIds: [task.projectId], organizationId: project.organizationId });
  return result;
};

// T5: the status state machine (constants/taskTransitions.ts). Checks, in order:
// your task? (403) → a real transition? (409 + allowed list) → your role may do it? (403) → extra rules (409).
const changeStatus = async (actor: Actor, taskId: string, input: ChangeStatusInput, ctx: RequestContext) => {
  const { task, project, isOrgOwner } = await assertTaskAccess(taskId, actor, { write: true });
  const from = task.status;
  const to = input.status;
  const key = `${project.key}-${task.number}`;

  if (!isOrgOwner && task.assigneeId !== actor.id) {
    throw new AppError(403, "You can only change the status of tasks assigned to you");
  }
  if (from === to) throw new AppError(409, `${key} is already ${to}`);

  const transition = findTransition(from, to);
  if (!transition) {
    throw new AppError(409, `Invalid status transition: ${from} → ${to}`, describeAllowed(from));
  }
  if (!transition.roles.includes(isOrgOwner ? "MANAGER" : "MEMBER")) {
    throw new AppError(403, `Only a manager can ${transition.action} a task (${from} → ${to})`);
  }
  if (from === "TODO" && to === "IN_PROGRESS" && !task.assigneeId) {
    throw new AppError(409, "Assign the task to someone before starting it");
  }
  if (to === "DONE") {
    const openSubtasks = await prisma.task.count({
      where: { parentId: taskId, deletedAt: null, status: { notIn: CLOSED_STATUSES } },
    });
    if (openSubtasks > 0) {
      throw new AppError(409, `${openSubtasks} subtask(s) are still open. Finish or cancel them first`);
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    // Guarded on the old status: if someone else changed it meanwhile, nothing is updated.
    const { count } = await tx.task.updateMany({
      where: { id: taskId, status: from, deletedAt: null },
      data: {
        status: to,
        // The card goes to the bottom of its new column.
        position: await nextPosition(tx, task.projectId, task.sprintId, to),
        completedAt: to === "DONE" ? new Date() : null,
      },
    });
    if (count === 0) throw new AppError(409, "The task was changed by another request, please reload it");

    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "TASK_STATUS_CHANGED",
      entityType: "TASK",
      entityId: taskId,
      metadata: { key, before: { status: from }, after: { status: to }, note: input.note ?? null },
      ctx,
    });
    const recipients = [task.assigneeId, task.reporterId].filter((id): id is string => Boolean(id));
    await createNotifications(
      tx,
      recipients.map((userId) => ({
        userId,
        type: "TASK_STATUS_CHANGED" as const,
        title: `${key} moved to ${to}`,
        message: `"${task.title}" moved from ${from} to ${to}${input.note ? `: ${input.note}` : ""}`,
        data: { taskId, projectId: task.projectId, from, to },
      })),
      { excludeUserId: actor.id },
    );

    const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: taskSelect });
    return toTaskView(updated);
  });
  await invalidateAnalytics({ projectIds: [task.projectId], organizationId: project.organizationId });
  return result;
};

// T6: only the manager assigns. The new assignee must be a project member and gets a notification.
const assign = async (actor: Actor, taskId: string, assigneeId: string | null, ctx: RequestContext) => {
  const { task, project } = await assertTaskAccess(taskId, actor, { manage: true });
  const key = `${project.key}-${task.number}`;
  if (assigneeId === task.assigneeId) {
    throw new AppError(
      409,
      assigneeId ? `${key} is already assigned to this user` : `${key} is not assigned`,
    );
  }
  if (assigneeId) await assertProjectMember(prisma, task.projectId, assigneeId, "body.assigneeId");

  const result = await prisma.$transaction(async (tx) => {
    const { count } = await tx.task.updateMany({
      where: { id: taskId, assigneeId: task.assigneeId, deletedAt: null },
      data: { assigneeId },
    });
    if (count === 0) throw new AppError(409, "The task was changed by another request, please reload it");

    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "TASK_ASSIGNED",
      entityType: "TASK",
      entityId: taskId,
      metadata: { key, before: { assigneeId: task.assigneeId }, after: { assigneeId } },
      ctx,
    });
    if (assigneeId) {
      await createNotifications(
        tx,
        [
          {
            userId: assigneeId,
            type: "TASK_ASSIGNED",
            title: `${key} was assigned to you`,
            message: `You were assigned "${task.title}" in ${project.name}.`,
            data: { taskId, projectId: task.projectId },
          },
        ],
        { excludeUserId: actor.id },
      );
    }
    const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: taskSelect });
    return toTaskView(updated);
  });
  await invalidateAnalytics({ projectIds: [task.projectId], organizationId: project.organizationId });
  return result;
};

// Sprint ⇄ backlog moves are the manager's; the assignee may only reorder their own card.
// A subtask always lives in its parent's sprint, so it moves together with the parent.
const move = async (actor: Actor, taskId: string, input: MoveTaskInput, ctx: RequestContext) => {
  const { task, project, isOrgOwner } = await assertTaskAccess(taskId, actor, { write: true });
  const key = `${project.key}-${task.number}`;

  if (!isOrgOwner) {
    if (task.assigneeId !== actor.id) throw new AppError(403, "You can only reorder tasks assigned to you");
    if (input.sprintId !== undefined) {
      throw new AppError(403, "Only a manager can move tasks between sprints and the backlog");
    }
  }
  if (task.sprintId) {
    const current = await prisma.sprint.findUniqueOrThrow({
      where: { id: task.sprintId },
      select: { status: true },
    });
    if (current.status === "COMPLETED") {
      throw new AppError(409, "Tasks of a completed sprint are part of its history and can't be moved");
    }
  }

  const sprintChanges = input.sprintId !== undefined && input.sprintId !== task.sprintId;
  if (sprintChanges) {
    if (task.parentId) throw new AppError(400, "A subtask moves together with its parent task");
    if (input.sprintId) await assertOpenSprint(prisma, task.projectId, input.sprintId, "body.sprintId");
  } else if (input.position === undefined) {
    throw new AppError(409, `${key} is already in ${task.sprintId ? "that sprint" : "the backlog"}`);
  }

  const result = await prisma.$transaction(async (tx) => {
    const toSprintId = sprintChanges ? (input.sprintId ?? null) : task.sprintId;
    const position = input.position ?? (await nextPosition(tx, task.projectId, toSprintId, task.status));

    await tx.task.update({ where: { id: taskId }, data: { sprintId: toSprintId, position } });
    const subtasks = sprintChanges
      ? await tx.task.updateMany({
          where: { parentId: taskId, deletedAt: null },
          data: { sprintId: toSprintId },
        })
      : { count: 0 };

    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "TASK_MOVED",
      entityType: "TASK",
      entityId: taskId,
      metadata: {
        key,
        before: { sprintId: task.sprintId, position: task.position },
        after: { sprintId: toSprintId, position },
        movedSubtasks: subtasks.count,
      },
      ctx,
    });
    const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: taskSelect });
    return toTaskView(updated);
  });
  await invalidateAnalytics({ projectIds: [task.projectId], organizationId: project.organizationId });
  return result;
};

const boardCardSelect = {
  id: true,
  number: true,
  title: true,
  status: true,
  priority: true,
  position: true,
  estimate: true,
  dueDate: true,
  assignee: { select: userSummarySelect },
  labels: { select: { label: { select: { id: true, name: true, color: true } } } },
  subtasks: { where: { deletedAt: null }, select: { status: true } },
  _count: { select: { comments: { where: { deletedAt: null } } } },
} satisfies Prisma.TaskSelect;

// Kanban: top-level tasks of one sprint grouped into status columns, ordered by position.
// Default: the active sprint, or the backlog when no sprint is active.
const board = async (actor: Actor, projectId: string, query: BoardQuery) => {
  const { project } = await assertProjectAccess(projectId, actor);
  const sprintSummary = { id: true, name: true, goal: true, status: true, startDate: true, endDate: true };

  let sprint: Prisma.SprintGetPayload<{ select: typeof sprintSummary }> | null = null;
  if (query.sprintId && query.sprintId !== "backlog") {
    sprint = await prisma.sprint.findFirst({
      where: { id: query.sprintId, projectId },
      select: sprintSummary,
    });
    if (!sprint) throw new AppError(404, "Sprint not found in this project");
  } else if (!query.sprintId) {
    sprint = await prisma.sprint.findFirst({ where: { projectId, status: "ACTIVE" }, select: sprintSummary });
  }

  const tasks = await prisma.task.findMany({
    where: { projectId, deletedAt: null, parentId: null, sprintId: sprint?.id ?? null },
    orderBy: [{ position: "asc" }, { number: "asc" }],
    select: boardCardSelect,
  });

  const columns = BOARD_COLUMNS.map((status) => {
    const cards = tasks
      .filter((t) => t.status === status)
      .map(({ labels, subtasks, _count, ...t }) => ({
        ...t,
        key: `${project.key}-${t.number}`,
        overdue: isOverdue(t),
        labels: labels.map((l) => l.label),
        subtaskProgress: { done: subtasks.filter((s) => s.status === "DONE").length, total: subtasks.length },
        commentCount: _count.comments,
      }));
    return {
      status,
      count: cards.length,
      points: cards.reduce((sum, c) => sum + (c.estimate ?? 0), 0),
      tasks: cards,
    };
  });

  return { project: { id: project.id, key: project.key, name: project.name }, sprint, columns };
};

// The task's timeline from the audit log: its own events plus those of its comments and attachments.
const activity = async (actor: Actor, taskId: string, query: ActivityQuery) => {
  await assertTaskAccess(taskId, actor);
  const where: Prisma.AuditLogWhereInput = {
    OR: [
      { entityType: "TASK", entityId: taskId },
      { entityType: { in: ["COMMENT", "ATTACHMENT"] }, metadata: { path: ["taskId"], equals: taskId } },
    ],
  };
  const [total, data] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        metadata: true,
        createdAt: true,
        actor: { select: userSummarySelect },
      },
    }),
  ]);
  return { data, meta: buildMeta(total, query.page, query.limit) };
};

export const TaskService = {
  create,
  list,
  myAssigned,
  getById,
  update,
  softDelete,
  changeStatus,
  assign,
  move,
  board,
  activity,
};
