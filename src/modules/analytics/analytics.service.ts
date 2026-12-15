import type { TaskPriority, TaskStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { type Actor, assertProjectAccess } from "../../utils/access";
import { CACHE_TTL, cacheKeys, getOrSet } from "../../utils/cache";
import { userSummarySelect } from "../../utils/selects";

const STATUSES: TaskStatus[] = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"];
const PRIORITIES: TaskPriority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const CLOSED: TaskStatus[] = ["DONE", "CANCELLED"];
const DAY_MS = 24 * 60 * 60 * 1000;

const zeroes = <K extends string>(keys: K[]) =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

const computeProjectAnalytics = async (project: {
  id: string;
  key: string;
  name: string;
  status: string;
}) => {
  const projectId = project.id;
  const now = new Date();
  const live = { projectId, deletedAt: null };

  const [byStatus, byPriority, overdue, unassignedOpen, activeSprint, recentSprints, workloadRows] =
    await Promise.all([
      prisma.task.groupBy({ by: ["status"], where: live, _count: { _all: true }, _sum: { estimate: true } }),
      prisma.task.groupBy({ by: ["priority"], where: live, _count: { _all: true } }),
      prisma.task.count({ where: { ...live, dueDate: { lt: now }, status: { notIn: CLOSED } } }),
      prisma.task.count({ where: { ...live, assigneeId: null, status: { notIn: CLOSED } } }),
      prisma.sprint.findFirst({
        where: { projectId, status: "ACTIVE" },
        select: { id: true, name: true, startDate: true, endDate: true },
      }),
      prisma.sprint.findMany({
        where: { projectId, status: "COMPLETED" },
        orderBy: { completedAt: "desc" },
        take: 5,
        select: { id: true, name: true, completedAt: true },
      }),
      prisma.task.groupBy({
        by: ["assigneeId", "status"],
        where: { ...live, assigneeId: { not: null } },
        _count: { _all: true },
        _sum: { estimate: true },
      }),
    ]);

  // Status breakdown and story points
  const tasksByStatus = zeroes(STATUSES);
  let total = 0;
  let totalPoints = 0;
  let completedPoints = 0;
  for (const g of byStatus) {
    tasksByStatus[g.status] = g._count._all;
    total += g._count._all;
    if (g.status === "CANCELLED") continue;
    totalPoints += g._sum.estimate ?? 0;
    if (g.status === "DONE") completedPoints += g._sum.estimate ?? 0;
  }
  const tasksByPriority = zeroes(PRIORITIES);
  for (const g of byPriority) tasksByPriority[g.priority] = g._count._all;
  const open = total - tasksByStatus.DONE - tasksByStatus.CANCELLED;

  // Sprint progress and velocity (story points finished per completed sprint)
  const sprintIds = [activeSprint?.id, ...recentSprints.map((s) => s.id)].filter((id): id is string => !!id);
  const sprintGroups = sprintIds.length
    ? await prisma.task.groupBy({
        by: ["sprintId", "status"],
        where: { ...live, sprintId: { in: sprintIds } },
        _count: { _all: true },
        _sum: { estimate: true },
      })
    : [];
  const sprintStats = (sprintId: string) => {
    const stats = { totalTasks: 0, doneTasks: 0, totalPoints: 0, completedPoints: 0 };
    for (const g of sprintGroups) {
      if (g.sprintId !== sprintId || g.status === "CANCELLED") continue;
      stats.totalTasks += g._count._all;
      stats.totalPoints += g._sum.estimate ?? 0;
      if (g.status === "DONE") {
        stats.doneTasks += g._count._all;
        stats.completedPoints += g._sum.estimate ?? 0;
      }
    }
    return stats;
  };
  const velocity = recentSprints.map((s) => {
    const stats = sprintStats(s.id);
    return { ...s, completedPoints: stats.completedPoints, completedTasks: stats.doneTasks };
  });

  // Workload per assignee
  const assigneeIds = [...new Set(workloadRows.map((w) => w.assigneeId).filter((id): id is string => !!id))];
  const users = await prisma.user.findMany({ where: { id: { in: assigneeIds } }, select: userSummarySelect });
  const workload = users
    .map((user) => {
      const rows = workloadRows.filter((w) => w.assigneeId === user.id);
      const count = (s: TaskStatus) => rows.find((r) => r.status === s)?._count._all ?? 0;
      const openRows = rows.filter((r) => !CLOSED.includes(r.status));
      return {
        user,
        openTasks: openRows.reduce((n, r) => n + r._count._all, 0),
        openPoints: openRows.reduce((n, r) => n + (r._sum.estimate ?? 0), 0),
        todo: count("TODO"),
        inProgress: count("IN_PROGRESS"),
        inReview: count("IN_REVIEW"),
        done: count("DONE"),
      };
    })
    .sort((a, b) => b.openTasks - a.openTasks || b.openPoints - a.openPoints);

  return {
    project,
    generatedAt: now.toISOString(),
    tasks: {
      total,
      open,
      overdue,
      unassignedOpen,
      completionRate: percent(tasksByStatus.DONE, total - tasksByStatus.CANCELLED),
      byStatus: tasksByStatus,
      byPriority: tasksByPriority,
    },
    storyPoints: { total: totalPoints, completed: completedPoints, remaining: totalPoints - completedPoints },
    activeSprint: activeSprint
      ? {
          ...activeSprint,
          daysLeft: Math.max(0, Math.ceil((activeSprint.endDate.getTime() - now.getTime()) / DAY_MS)),
          ...sprintStats(activeSprint.id),
        }
      : null,
    velocity: {
      lastSprints: velocity,
      averagePoints: velocity.length
        ? Math.round((velocity.reduce((n, v) => n + v.completedPoints, 0) / velocity.length) * 10) / 10
        : 0,
    },
    workload,
  };
};

// Access is checked on every call; only the numbers are cached (120 s, dropped on every task/sprint change).
const projectAnalytics = async (actor: Actor, projectId: string) => {
  const { project } = await assertProjectAccess(projectId, actor);
  return getOrSet(cacheKeys.projectAnalytics(projectId), CACHE_TTL.analytics, () =>
    computeProjectAnalytics({ id: project.id, key: project.key, name: project.name, status: project.status }),
  );
};

export const AnalyticsService = { projectAnalytics };
