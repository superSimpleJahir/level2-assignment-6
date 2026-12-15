import type { Plan, Prisma, PrismaClient } from "@prisma/client";
import { env } from "../config/env";
import { AppError } from "./AppError";

// What each plan allows. `null` means unlimited.
export const PLAN_LIMITS: Record<Plan, { maxActiveProjects: number | null; maxMembers: number }> = {
  FREE: { maxActiveProjects: 3, maxMembers: 5 },
  PRO: { maxActiveProjects: null, maxMembers: 50 },
};

export const PLAN_DURATIONS = [1, 3, 6, 12] as const;
export type PlanMonths = (typeof PLAN_DURATIONS)[number];

// Longer prepaid periods are cheaper.
export const DURATION_DISCOUNTS: Record<PlanMonths, number> = { 1: 0, 3: 0.05, 6: 0.1, 12: 0.2 };

type PlanFields = { plan: Plan; planExpiresAt: Date | null };

// The stored plan is never trusted blindly: an expired PRO is FREE. Computed at read time, so no cron job.
export const effectivePlan = (org: PlanFields, now = new Date()): Plan =>
  org.plan === "PRO" && org.planExpiresAt !== null && org.planExpiresAt > now ? "PRO" : "FREE";

export const planLimitsFor = (org: PlanFields) => PLAN_LIMITS[effectivePlan(org)];

// Price in cents, computed on the server only. 3 months: 900 × 3 × 0.95 = 2565.
export const calculatePrice = (months: PlanMonths) => {
  const unitAmount = env.PRO_PRICE_PER_MONTH_CENTS;
  const subtotal = unitAmount * months;
  const discount = DURATION_DISCOUNTS[months];
  return {
    months,
    currency: "usd",
    unitAmount,
    subtotal,
    discountPercent: Math.round(discount * 100),
    amount: Math.round(subtotal * (1 - discount)),
  };
};

export const planLimitError = (message: string) =>
  new AppError(
    403,
    `${message}. Upgrade to PRO with POST /api/v1/payments/checkout`,
    [],
    "PLAN_LIMIT_REACHED",
  );

type Db = Prisma.TransactionClient | PrismaClient;

// Current usage against the plan limits. Pending, unexpired invitations hold a seat.
export const getOrgUsage = async (db: Db, orgId: string, now = new Date()) => {
  const [members, pendingInvitations, activeProjects] = await Promise.all([
    db.organizationMember.count({ where: { organizationId: orgId } }),
    db.invitation.count({ where: { organizationId: orgId, status: "PENDING", expiresAt: { gt: now } } }),
    db.project.count({ where: { organizationId: orgId, deletedAt: null, status: "ACTIVE" } }),
  ]);
  return { members, pendingInvitations, activeProjects };
};
