import type { Prisma, TaskPriority, TaskStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import {
  type Actor,
  assertOrgOwner,
  assertProjectAccess,
  findActiveOrg,
  type OrgAccess,
} from "../../utils/access";
import { CACHE_TTL, cacheKeys, getOrSet } from "../../utils/cache";
import { effectivePlan, getOrgUsage, planLimitsFor } from "../../utils/plan";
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

const TREND_DAYS = 30;

// "2026-12-15" for each of the last `days` days (UTC), oldest first.
const lastDays = (now: Date, days: number) =>
  Array.from({ length: days }, (_, i) =>
    new Date(now.getTime() - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10),
  );

const computeOrgAnalytics = async (org: OrgAccess) => {
  const now = new Date();
  const since = new Date(now.getTime() - (TREND_DAYS - 1) * DAY_MS);
  since.setUTCHours(0, 0, 0, 0);
  const liveTask: Prisma.TaskWhereInput = {
    deletedAt: null,
    project: { organizationId: org.id, deletedAt: null },
  };

  const [
    usage,
    projects,
    byStatus,
    overdue,
    unassignedOpen,
    contributors,
    perProject,
    completedPerDay,
    createdPerDay,
  ] = await Promise.all([
    getOrgUsage(prisma, org.id, now),
    prisma.project.findMany({
      where: { organizationId: org.id, deletedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, key: true, status: true, dueDate: true },
    }),
    prisma.task.groupBy({
      by: ["status"],
      where: liveTask,
      _count: { _all: true },
      _sum: { estimate: true },
    }),
    prisma.task.count({ where: { ...liveTask, dueDate: { lt: now }, status: { notIn: CLOSED } } }),
    prisma.task.count({ where: { ...liveTask, assigneeId: null, status: { notIn: CLOSED } } }),
    // Top contributors: most tasks finished in the last 30 days.
    prisma.task.groupBy({
      by: ["assigneeId"],
      where: { ...liveTask, status: "DONE", completedAt: { gte: since }, assigneeId: { not: null } },
      _count: { _all: true },
      _sum: { estimate: true },
      orderBy: { _count: { assigneeId: "desc" } },
      take: 5,
    }),
    prisma.task.groupBy({ by: ["projectId", "status"], where: liveTask, _count: { _all: true } }),
    prisma.$queryRaw<{ day: string; count: number }[]>`
        SELECT to_char(date_trunc('day', t."completedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, count(*)::int AS count
        FROM "Task" t JOIN "Project" p ON p."id" = t."projectId"
        WHERE p."organizationId" = ${org.id} AND p."deletedAt" IS NULL AND t."deletedAt" IS NULL
          AND t."status" = 'DONE' AND t."completedAt" >= ${since}
        GROUP BY 1`,
    prisma.$queryRaw<{ day: string; count: number }[]>`
        SELECT to_char(date_trunc('day', t."createdAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, count(*)::int AS count
        FROM "Task" t JOIN "Project" p ON p."id" = t."projectId"
        WHERE p."organizationId" = ${org.id} AND p."deletedAt" IS NULL AND t."deletedAt" IS NULL
          AND t."createdAt" >= ${since}
        GROUP BY 1`,
  ]);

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

  const contributorIds = contributors.map((c) => c.assigneeId).filter((id): id is string => !!id);
  const users = await prisma.user.findMany({
    where: { id: { in: contributorIds } },
    select: userSummarySelect,
  });
  const topContributors = contributors.flatMap((c) => {
    const user = users.find((u) => u.id === c.assigneeId);
    return user ? [{ user, completedTasks: c._count._all, completedPoints: c._sum.estimate ?? 0 }] : [];
  });

  const completedMap = new Map(completedPerDay.map((r) => [r.day, r.count]));
  const createdMap = new Map(createdPerDay.map((r) => [r.day, r.count]));
  const trend = lastDays(now, TREND_DAYS).map((date) => ({
    date,
    created: createdMap.get(date) ?? 0,
    completed: completedMap.get(date) ?? 0,
  }));

  const projectSummaries = projects.map((p) => {
    const rows = perProject.filter((r) => r.projectId === p.id);
    const count = (s: TaskStatus) => rows.find((r) => r.status === s)?._count._all ?? 0;
    const projectTotal = rows.reduce((n, r) => n + r._count._all, 0);
    return {
      ...p,
      totalTasks: projectTotal,
      openTasks: projectTotal - count("DONE") - count("CANCELLED"),
      doneTasks: count("DONE"),
      completionRate: percent(count("DONE"), projectTotal - count("CANCELLED")),
    };
  });

  const limits = planLimitsFor(org);
  return {
    organization: { id: org.id, name: org.name, slug: org.slug },
    generatedAt: now.toISOString(),
    plan: {
      current: effectivePlan(org, now),
      planExpiresAt: org.planExpiresAt,
      activeProjects: { used: usage.activeProjects, limit: limits.maxActiveProjects ?? "unlimited" },
      seats: { used: usage.members, pendingInvitations: usage.pendingInvitations, limit: limits.maxMembers },
    },
    projects: {
      total: projects.length,
      active: projects.filter((p) => p.status === "ACTIVE").length,
      archived: projects.filter((p) => p.status === "ARCHIVED").length,
      list: projectSummaries,
    },
    tasks: {
      total,
      open: total - tasksByStatus.DONE - tasksByStatus.CANCELLED,
      overdue,
      unassignedOpen,
      completionRate: percent(tasksByStatus.DONE, total - tasksByStatus.CANCELLED),
      byStatus: tasksByStatus,
    },
    storyPoints: { total: totalPoints, completed: completedPoints, remaining: totalPoints - completedPoints },
    topContributors: { periodDays: TREND_DAYS, users: topContributors },
    completionTrend: {
      periodDays: TREND_DAYS,
      totalCreated: trend.reduce((n, d) => n + d.created, 0),
      totalCompleted: trend.reduce((n, d) => n + d.completed, 0),
      days: trend,
    },
  };
};

// #64 The owner (or an admin, read-only). Cached for 120 s; every task, sprint, project, member and plan change
// for this organization drops the key.
const orgAnalytics = async (actor: Actor, orgId: string) => {
  const org = actor.role === "ADMIN" ? await findActiveOrg(orgId) : await assertOrgOwner(orgId, actor);
  return getOrSet(cacheKeys.orgAnalytics(orgId), CACHE_TTL.analytics, () => computeOrgAnalytics(org));
};

export const AnalyticsService = { projectAnalytics, orgAnalytics };
