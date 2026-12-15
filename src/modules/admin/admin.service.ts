import type { Prisma, Role } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import type { Actor } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { CACHE_TTL, cacheKeys, getOrSet, invalidate } from "../../utils/cache";
import { buildMeta } from "../../utils/pagination";
import { effectivePlan } from "../../utils/plan";
import type { RequestContext } from "../../utils/requestContext";
import { publicUserSelect, userSummarySelect } from "../../utils/selects";
import { runSerializable } from "../../utils/transaction";
import { paymentSelect } from "../payment/payment.service";
import type {
  ListAuditLogsQuery,
  ListOrganizationsQuery,
  ListPaymentsQuery,
  ListUsersQuery,
  UpdateRoleInput,
  UpdateStatusInput,
} from "./admin.validation";

const DAY_MS = 24 * 60 * 60 * 1000;

const countBy = <K extends string>(keys: readonly K[], rows: { key: K; count: number }[]) =>
  Object.fromEntries(keys.map((k) => [k, rows.find((r) => r.key === k)?.count ?? 0])) as Record<K, number>;

const createdBetween = (from?: Date, to?: Date): Prisma.DateTimeFilter | undefined =>
  from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;

// ─────────────── #72 Dashboard stats ───────────────

const computeDashboardStats = async () => {
  const now = new Date();
  const days7 = new Date(now.getTime() - 7 * DAY_MS);
  const days30 = new Date(now.getTime() - 30 * DAY_MS);
  const liveOrg = { deletedAt: null };

  const [
    usersByRole,
    usersByStatus,
    newUsers7,
    newUsers30,
    orgsTotal,
    proOrgs,
    projectsByStatus,
    tasksByStatus,
    revenueAll,
    revenue30,
    paymentsByStatus,
    auditEvents24h,
  ] = await Promise.all([
    prisma.user.groupBy({ by: ["role"], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.user.groupBy({ by: ["status"], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.user.count({ where: { deletedAt: null, createdAt: { gte: days7 } } }),
    prisma.user.count({ where: { deletedAt: null, createdAt: { gte: days30 } } }),
    prisma.organization.count({ where: liveOrg }),
    prisma.organization.count({ where: { ...liveOrg, plan: "PRO", planExpiresAt: { gt: now } } }),
    prisma.project.groupBy({
      by: ["status"],
      where: { deletedAt: null, organization: liveOrg },
      _count: { _all: true },
    }),
    prisma.task.groupBy({
      by: ["status"],
      where: { deletedAt: null, project: { deletedAt: null, organization: liveOrg } },
      _count: { _all: true },
    }),
    prisma.payment.aggregate({ where: { status: "PAID" }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.payment.aggregate({
      where: { status: "PAID", paidAt: { gte: days30 } },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.payment.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.auditLog.count({ where: { createdAt: { gte: new Date(now.getTime() - DAY_MS) } } }),
  ]);

  const roles = countBy(
    ["ADMIN", "MANAGER", "MEMBER"] as const,
    usersByRole.map((g) => ({ key: g.role, count: g._count._all })),
  );
  const statuses = countBy(
    ["ACTIVE", "SUSPENDED"] as const,
    usersByStatus.map((g) => ({ key: g.status, count: g._count._all })),
  );

  return {
    generatedAt: now.toISOString(),
    users: {
      total: roles.ADMIN + roles.MANAGER + roles.MEMBER,
      byRole: roles,
      byStatus: statuses,
      newLast7Days: newUsers7,
      newLast30Days: newUsers30,
    },
    organizations: { total: orgsTotal, byPlan: { FREE: orgsTotal - proOrgs, PRO: proOrgs } },
    projects: countBy(
      ["ACTIVE", "ARCHIVED"] as const,
      projectsByStatus.map((g) => ({ key: g.status, count: g._count._all })),
    ),
    tasks: countBy(
      ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "CANCELLED"] as const,
      tasksByStatus.map((g) => ({ key: g.status, count: g._count._all })),
    ),
    revenue: {
      currency: "usd",
      amountsAreIn: "cents",
      total: revenueAll._sum.amount ?? 0,
      paidPayments: revenueAll._count._all,
      last30Days: revenue30._sum.amount ?? 0,
      paidPaymentsLast30Days: revenue30._count._all,
    },
    payments: countBy(
      ["PENDING", "PAID", "FAILED", "CANCELLED"] as const,
      paymentsByStatus.map((g) => ({ key: g.status, count: g._count._all })),
    ),
    auditEventsLast24h: auditEvents24h,
  };
};

// Platform-wide numbers are expensive and may be a minute old, so they are cached for 60 s (TTL only).
const dashboardStats = () =>
  getOrSet(cacheKeys.adminDashboard(), CACHE_TTL.adminDashboard, computeDashboardStats);

// ─────────────── #73 Users ───────────────

const adminUserSelect = {
  ...publicUserSelect,
  updatedAt: true,
  _count: { select: { ownedOrgs: { where: { deletedAt: null } }, memberships: true } },
} satisfies Prisma.UserSelect;

type AdminUserRow = Prisma.UserGetPayload<{ select: typeof adminUserSelect }>;

const toAdminUser = ({ _count, ...user }: AdminUserRow) => ({
  ...user,
  ownedOrganizations: _count.ownedOrgs,
  organizationMemberships: _count.memberships,
});

const listUsers = async (query: ListUsersQuery) => {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    ...(query.role ? { role: query.role } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.provider ? { provider: query.provider } : {}),
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: "insensitive" } },
            { email: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.UserOrderByWithRelationInput =
    query.sortBy === "lastLoginAt"
      ? { lastLoginAt: { sort: query.sortOrder, nulls: "last" } }
      : { [query.sortBy]: query.sortOrder };

  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: adminUserSelect,
    }),
  ]);
  return { data: rows.map(toAdminUser), meta: buildMeta(total, query.page, query.limit) };
};

const findTargetUser = async (tx: Prisma.TransactionClient, userId: string) => {
  const user = await tx.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { id: true, role: true, status: true },
  });
  if (!user) throw new AppError(404, "User not found");
  return user;
};

// Active admins other than `userId`. Read inside a SERIALIZABLE transaction, so two admins can't
// demote or suspend each other at the same moment and leave the platform with none.
const otherActiveAdmins = (tx: Prisma.TransactionClient, userId: string) =>
  tx.user.count({ where: { role: "ADMIN", status: "ACTIVE", deletedAt: null, id: { not: userId } } });

// ─────────────── #74 Role change ───────────────

const updateRole = async (actor: Actor, userId: string, input: UpdateRoleInput, ctx: RequestContext) => {
  if (userId === actor.id) throw new AppError(400, "You can't change your own role");

  const user = await runSerializable(async (tx) => {
    const target = await findTargetUser(tx, userId);
    if (target.role === input.role) throw new AppError(409, `This user is already ${input.role}`);

    if (target.role === "ADMIN" && (await otherActiveAdmins(tx, userId)) === 0) {
      throw new AppError(400, "The last active admin can't be demoted");
    }
    // Organizations need a MANAGER owner: an ADMIN can't manage tenants and a MEMBER can't own one.
    if (target.role === "MANAGER") {
      const owned = await tx.organization.count({ where: { ownerId: userId, deletedAt: null } });
      if (owned > 0) {
        throw new AppError(
          409,
          `This manager owns ${owned} active organization${owned > 1 ? "s" : ""}. Delete them before changing the role`,
        );
      }
    }

    const updated = await tx.user.update({
      where: { id: userId },
      data: { role: input.role as Role },
      select: adminUserSelect,
    });
    await writeAudit(tx, {
      actorId: actor.id,
      action: "USER_ROLE_UPDATED",
      entityType: "USER",
      entityId: userId,
      metadata: { before: { role: target.role }, after: { role: input.role } },
      ctx,
    });
    return updated;
  });

  // The auth middleware caches role and status for 60 s; drop it so the change applies to the next request.
  await invalidate(cacheKeys.authUser(userId));
  return toAdminUser(user);
};

// ─────────────── #75 Status change (T13) ───────────────

const updateStatus = async (actor: Actor, userId: string, input: UpdateStatusInput, ctx: RequestContext) => {
  if (userId === actor.id) throw new AppError(400, "You can't change your own status");

  const result = await runSerializable(async (tx) => {
    const target = await findTargetUser(tx, userId);
    if (target.status === input.status) throw new AppError(409, `This user is already ${input.status}`);

    if (
      input.status === "SUSPENDED" &&
      target.role === "ADMIN" &&
      (await otherActiveAdmins(tx, userId)) === 0
    ) {
      throw new AppError(400, "The last active admin can't be suspended");
    }

    const updated = await tx.user.update({
      where: { id: userId },
      data: { status: input.status },
      select: adminUserSelect,
    });
    // Suspension ends every session: refresh tokens are deleted, and the next request with an old
    // access token is refused by the auth middleware (it reads the status, not the token).
    const revoked =
      input.status === "SUSPENDED"
        ? (await tx.refreshToken.deleteMany({ where: { userId, revokedAt: null } })).count
        : 0;
    await writeAudit(tx, {
      actorId: actor.id,
      action: "USER_STATUS_UPDATED",
      entityType: "USER",
      entityId: userId,
      metadata: {
        before: { status: target.status },
        after: { status: input.status },
        reason: input.reason ?? null,
        revokedSessions: revoked,
      },
      ctx,
    });
    return { user: updated, revokedSessions: revoked };
  });

  // Without this a suspended user would keep access for up to 60 s through the cached auth lookup.
  await invalidate(cacheKeys.authUser(userId));
  return { ...toAdminUser(result.user), revokedSessions: result.revokedSessions };
};

// ─────────────── #76 Organizations ───────────────

const listOrganizations = async (query: ListOrganizationsQuery) => {
  const now = new Date();
  const planFilter: Prisma.OrganizationWhereInput | undefined =
    query.plan === "PRO"
      ? { plan: "PRO", planExpiresAt: { gt: now } }
      : query.plan === "FREE"
        ? { OR: [{ plan: "FREE" }, { planExpiresAt: null }, { planExpiresAt: { lte: now } }] }
        : undefined;
  const where: Prisma.OrganizationWhereInput = {
    ...(query.includeDeleted ? {} : { deletedAt: null }),
    AND: [
      ...(planFilter ? [planFilter] : []),
      ...(query.search
        ? [
            {
              OR: [
                { name: { contains: query.search, mode: "insensitive" as const } },
                { slug: { contains: query.search, mode: "insensitive" as const } },
              ],
            },
          ]
        : []),
    ],
  };

  const [total, rows] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        planExpiresAt: true,
        createdAt: true,
        deletedAt: true,
        owner: { select: userSummarySelect },
        _count: {
          select: {
            members: true,
            projects: { where: { deletedAt: null } },
            payments: { where: { status: "PAID" } },
          },
        },
      },
    }),
  ]);
  return {
    data: rows.map(({ _count, ...org }) => ({
      ...org,
      plan: effectivePlan(org, now),
      storedPlan: org.plan,
      memberCount: _count.members,
      projectCount: _count.projects,
      paidPayments: _count.payments,
    })),
    meta: buildMeta(total, query.page, query.limit),
  };
};

// ─────────────── #77 Payments ───────────────

const listPayments = async (query: ListPaymentsQuery) => {
  const where: Prisma.PaymentWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.organizationId ? { organizationId: query.organizationId } : {}),
    ...(query.userId ? { userId: query.userId } : {}),
    ...(createdBetween(query.from, query.to) ? { createdAt: createdBetween(query.from, query.to) } : {}),
  };
  const orderBy: Prisma.PaymentOrderByWithRelationInput =
    query.sortBy === "paidAt"
      ? { paidAt: { sort: query.sortOrder, nulls: "last" } }
      : { [query.sortBy]: query.sortOrder };

  const [total, rows, paid] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: { ...paymentSelect, user: { select: userSummarySelect } },
    }),
    // Revenue within the same filters, so "how much did org X pay in December" is one request.
    prisma.payment.aggregate({ where: { ...where, status: "PAID" }, _sum: { amount: true } }),
  ]);
  return {
    data: rows,
    meta: {
      ...buildMeta(total, query.page, query.limit),
      paidAmount: paid._sum.amount ?? 0,
      currency: "usd",
    },
  };
};

// ─────────────── #78 Audit logs ───────────────

const listAuditLogs = async (query: ListAuditLogsQuery) => {
  const where: Prisma.AuditLogWhereInput = {
    ...(query.action ? { action: query.action } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.entityId ? { entityId: query.entityId } : {}),
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(query.organizationId ? { organizationId: query.organizationId } : {}),
    ...(createdBetween(query.from, query.to) ? { createdAt: createdBetween(query.from, query.to) } : {}),
  };
  const [total, rows] = await Promise.all([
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
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        actor: { select: { ...userSummarySelect, role: true } },
        organization: { select: { id: true, name: true, slug: true } },
      },
    }),
  ]);
  return { data: rows, meta: buildMeta(total, query.page, query.limit) };
};

export const AdminService = {
  dashboardStats,
  listUsers,
  updateRole,
  updateStatus,
  listOrganizations,
  listPayments,
  listAuditLogs,
};
