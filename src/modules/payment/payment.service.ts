import { Prisma } from "@prisma/client";
import { env } from "../../config/env";
import { prisma } from "../../lib/prisma";
import { constructWebhookEvent, getStripe, isStripeConfigured, type Stripe } from "../../lib/stripe";
import { AppError } from "../../utils/AppError";
import { type Actor, assertOrgOwner } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { cacheKeys, invalidate } from "../../utils/cache";
import { createNotifications } from "../../utils/notify";
import { buildMeta } from "../../utils/pagination";
import {
  calculatePrice,
  effectivePlan,
  PLAN_DURATIONS,
  PLAN_LIMITS,
  type PlanMonths,
} from "../../utils/plan";
import type { RequestContext } from "../../utils/requestContext";
import type { CheckoutInput, ListMyPaymentsQuery } from "./payment.validation";

type Tx = Prisma.TransactionClient;

// Where a status change came from. Stored in the audit log, so the video can show who won the race.
type Source = "webhook" | "success_redirect" | "cancel_url" | "status_check";

const CHECKOUT_TTL_MINUTES = 30;

export const paymentSelect = {
  id: true,
  organizationId: true,
  userId: true,
  plan: true,
  months: true,
  amount: true,
  currency: true,
  status: true,
  provider: true,
  stripeSessionId: true,
  stripePaymentIntentId: true,
  paidAt: true,
  failureReason: true,
  createdAt: true,
  updatedAt: true,
  organization: { select: { id: true, name: true, slug: true } },
} satisfies Prisma.PaymentSelect;

const findPayment = async (paymentId: string, db: Tx | typeof prisma = prisma) => {
  const payment = await db.payment.findUnique({ where: { id: paymentId }, select: paymentSelect });
  if (!payment) throw new AppError(404, "Payment not found");
  return payment;
};

// ─────────────── State changes (all guarded on status, so they are idempotent and race-safe) ───────────────

type PaidDetails = {
  paymentIntentId: string | null;
  amountTotal: number | null;
  currency: string | null;
};

// T12. Only one caller can win the guarded update; webhook, success redirect and status check may all
// arrive for the same payment, and the organization is upgraded exactly once.
// Money that Stripe actually collected always wins: a payment that was cancelled locally (the user
// paid on a page that was still open) is still marked PAID, so nobody is charged without an upgrade.
const applyPaid = async (tx: Tx, paymentId: string, details: PaidDetails, source: Source) => {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      status: true,
      amount: true,
      currency: true,
      months: true,
      organizationId: true,
      userId: true,
    },
  });
  if (!payment) return "payment_not_found" as const;
  if (payment.status === "PAID") return "already_paid" as const;

  // Never trust a session blindly: what Stripe collected must be what we asked for.
  if (
    details.amountTotal !== payment.amount ||
    details.currency?.toLowerCase() !== payment.currency.toLowerCase()
  ) {
    const reason = `Amount mismatch: expected ${payment.amount} ${payment.currency}, Stripe reported ${details.amountTotal} ${details.currency}`;
    console.error(`[payments] ${reason} (payment ${paymentId})`);
    await applyClosed(tx, paymentId, "FAILED", reason, source);
    return "amount_mismatch" as const;
  }

  const { count } = await tx.payment.updateMany({
    where: { id: paymentId, status: { not: "PAID" } },
    data: {
      status: "PAID",
      paidAt: new Date(),
      failureReason: null,
      stripePaymentIntentId: details.paymentIntentId ?? undefined,
    },
  });
  if (count === 0) return "already_paid" as const;

  // One statement, so two payments for the same organization can't both read the old expiry and lose a
  // renewal: an active PRO is extended from its current expiry, an expired or FREE plan from now.
  const [org] = await tx.$queryRaw<{ plan: "FREE" | "PRO"; planExpiresAt: Date }[]>`
    UPDATE "Organization"
    SET "plan" = 'PRO',
        "planExpiresAt" = (CASE WHEN "plan" = 'PRO' AND "planExpiresAt" > now() THEN "planExpiresAt" ELSE now() END)
                          + make_interval(months => ${payment.months}::int),
        "updatedAt" = now()
    WHERE "id" = ${payment.organizationId}
    RETURNING "plan", "planExpiresAt"`;

  await writeAudit(tx, {
    actorId: payment.userId,
    organizationId: payment.organizationId,
    action: "PAYMENT_SUCCEEDED",
    entityType: "PAYMENT",
    entityId: payment.id,
    metadata: {
      source,
      previousStatus: payment.status,
      amount: payment.amount,
      currency: payment.currency,
      months: payment.months,
      planExpiresAt: org?.planExpiresAt.toISOString() ?? null,
      stripePaymentIntentId: details.paymentIntentId,
    },
  });
  await createNotifications(tx, [
    {
      userId: payment.userId,
      type: "PAYMENT_SUCCEEDED",
      title: "Payment received, PRO is active",
      message: `Your organization is on PRO until ${org?.planExpiresAt.toISOString().slice(0, 10)}.`,
      data: { paymentId: payment.id, organizationId: payment.organizationId },
    },
  ]);
  return "upgraded" as const;
};

// PENDING → FAILED / CANCELLED. A payment that is already final is left alone.
const applyClosed = async (
  tx: Tx,
  paymentId: string,
  status: "FAILED" | "CANCELLED",
  reason: string,
  source: Source,
) => {
  const payment = await tx.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, organizationId: true, userId: true },
  });
  if (!payment) return "payment_not_found" as const;
  const { count } = await tx.payment.updateMany({
    where: { id: paymentId, status: "PENDING" },
    data: { status, failureReason: reason.slice(0, 500) },
  });
  if (count === 0) return "not_pending" as const;
  await writeAudit(tx, {
    actorId: payment.userId,
    organizationId: payment.organizationId,
    action: status === "FAILED" ? "PAYMENT_FAILED" : "PAYMENT_CANCELLED",
    entityType: "PAYMENT",
    entityId: payment.id,
    metadata: { source, reason },
  });
  return status === "FAILED" ? ("failed" as const) : ("cancelled" as const);
};

const paymentIntentId = (session: Stripe.Checkout.Session) =>
  typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);

const paidDetails = (session: Stripe.Checkout.Session): PaidDetails => ({
  paymentIntentId: paymentIntentId(session),
  amountTotal: session.amount_total,
  currency: session.currency,
});

// Our payment for a Checkout Session: by the saved session id, else by client_reference_id.
const paymentIdForSession = async (session: Stripe.Checkout.Session, db: Tx | typeof prisma = prisma) => {
  const bySession = await db.payment.findUnique({
    where: { stripeSessionId: session.id },
    select: { id: true },
  });
  if (bySession) return bySession.id;
  const ref = session.client_reference_id ?? session.metadata?.paymentId;
  if (!ref) return null;
  const byRef = await db.payment.findUnique({
    where: { id: ref },
    select: { id: true, stripeSessionId: true },
  });
  // A reference to a payment that belongs to a different session is not ours to change.
  return byRef && (byRef.stripeSessionId === null || byRef.stripeSessionId === session.id) ? byRef.id : null;
};

// Brings a PENDING payment in line with what Stripe says about its session.
const syncFromSession = async (paymentId: string, session: Stripe.Checkout.Session, source: Source) => {
  const outcome = await prisma.$transaction(async (tx) => {
    if (session.payment_status === "paid") return applyPaid(tx, paymentId, paidDetails(session), source);
    if (session.status === "expired") {
      return applyClosed(tx, paymentId, "CANCELLED", "Checkout session expired", source);
    }
    return "pending" as const;
  });
  if (outcome === "upgraded") await afterUpgrade(paymentId);
  return outcome;
};

const afterUpgrade = async (paymentId: string) => {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { organizationId: true },
  });
  // The organization's plan and limits are part of its analytics.
  if (payment) await invalidate(cacheKeys.orgAnalytics(payment.organizationId));
};

const orgPlanView = async (organizationId: string) => {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { id: true, name: true, slug: true, plan: true, planExpiresAt: true },
  });
  const plan = effectivePlan(org);
  return { ...org, plan, storedPlan: org.plan, limits: PLAN_LIMITS[plan] };
};

// ─────────────── Endpoints ───────────────

// #65 Public plan catalog. Prices come from the same function the checkout uses.
const plans = () => ({
  currency: "usd",
  plans: [
    {
      plan: "FREE",
      price: 0,
      limits: {
        maxActiveProjects: PLAN_LIMITS.FREE.maxActiveProjects,
        maxMembers: PLAN_LIMITS.FREE.maxMembers,
      },
      description: "For small teams getting started",
    },
    {
      plan: "PRO",
      pricePerMonth: env.PRO_PRICE_PER_MONTH_CENTS,
      limits: { maxActiveProjects: "unlimited", maxMembers: PLAN_LIMITS.PRO.maxMembers },
      description: "Unlimited projects and up to 50 members. Pay for 1, 3, 6 or 12 months; longer is cheaper",
      durations: PLAN_DURATIONS.map((months) => calculatePrice(months)),
    },
  ],
  amountsAreIn: "cents",
  checkout: "POST /api/v1/payments/checkout { organizationId, months }",
});

// #66 Creates a PENDING payment and a Stripe Checkout Session. Only the organization owner can pay.
const checkout = async (actor: Actor & { email: string }, input: CheckoutInput, ctx: RequestContext) => {
  const stripe = getStripe(); // 503 before anything is written when Stripe is not configured
  const org = await assertOrgOwner(input.organizationId, actor);
  const price = calculatePrice(input.months as PlanMonths);

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.payment.create({
      data: {
        organizationId: org.id,
        userId: actor.id,
        plan: "PRO",
        months: price.months,
        amount: price.amount,
        currency: price.currency,
      },
      select: { id: true },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: org.id,
      action: "PAYMENT_INITIATED",
      entityType: "PAYMENT",
      entityId: created.id,
      metadata: { months: price.months, amount: price.amount, currency: price.currency },
      ctx,
    });
    return created;
  });

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: price.currency,
              unit_amount: price.amount,
              product_data: {
                name: `SprintDesk PRO — ${price.months} month${price.months > 1 ? "s" : ""} (${org.name})`,
                description: price.discountPercent
                  ? `${price.discountPercent}% discount for ${price.months} months`
                  : "Monthly PRO plan",
              },
            },
          },
        ],
        customer_email: actor.email,
        client_reference_id: payment.id,
        metadata: { paymentId: payment.id, organizationId: org.id, months: String(price.months) },
        payment_intent_data: { metadata: { paymentId: payment.id, organizationId: org.id } },
        success_url: `${env.API_URL}/api/v1/payments/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${env.API_URL}/api/v1/payments/cancel?paymentId=${payment.id}`,
        expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_TTL_MINUTES * 60,
      },
      // A retried request (network blip) reuses the same session instead of creating a second one.
      { idempotencyKey: `checkout_${payment.id}` },
    );
  } catch (err) {
    const message = (err as { message?: string })?.message ?? "unknown error";
    console.error(`[payments] creating the checkout session failed: ${message}`);
    await prisma.$transaction((tx) =>
      applyClosed(
        tx,
        payment.id,
        "FAILED",
        `Stripe checkout could not be created: ${message}`,
        "status_check",
      ),
    );
    throw new AppError(502, "Could not start the Stripe checkout, please try again");
  }

  await prisma.payment.update({ where: { id: payment.id }, data: { stripeSessionId: session.id } });

  return {
    paymentId: payment.id,
    status: "PENDING",
    checkoutUrl: session.url,
    sessionId: session.id,
    expiresAt: new Date(session.expires_at * 1000),
    organization: {
      id: org.id,
      name: org.name,
      currentPlan: effectivePlan(org),
      planExpiresAt: org.planExpiresAt,
    },
    ...price,
  };
};

// #67 Stripe → us. The body is the raw buffer (express.raw), because the signature covers the exact bytes.
// The WebhookEvent row is inserted in the same transaction as the change it causes: a duplicate delivery
// hits the primary key and is acknowledged without doing anything, and a failed run rolls the row back so
// Stripe's retry is processed again.
const handleWebhook = async (rawBody: unknown, signature: string | undefined) => {
  if (!signature) throw new AppError(400, "Missing stripe-signature header");
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    throw new AppError(400, "Webhook body must be the raw JSON payload sent by Stripe");
  }
  const event = constructWebhookEvent(rawBody, signature);

  let result: { outcome: string; paymentId: string | null };
  try {
    result = await prisma.$transaction(
      async (tx) => {
        await tx.webhookEvent.create({ data: { id: event.id, type: event.type } });
        return processEvent(tx, event);
      },
      { maxWait: 5_000, timeout: 10_000 },
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { received: true, duplicate: true, eventId: event.id, type: event.type };
    }
    throw err;
  }

  if (result.outcome === "upgraded" && result.paymentId) await afterUpgrade(result.paymentId);
  return { received: true, duplicate: false, eventId: event.id, type: event.type, ...result };
};

const processEvent = async (tx: Tx, event: Stripe.Event) => {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const session = event.data.object;
      const paymentId = await paymentIdForSession(session, tx);
      // Not one of ours (e.g. `stripe trigger` test data): acknowledge it, so Stripe doesn't retry.
      if (!paymentId) return { outcome: "ignored_unknown_session", paymentId: null };

      if (event.type === "checkout.session.expired") {
        return {
          outcome: await applyClosed(tx, paymentId, "CANCELLED", "Checkout session expired", "webhook"),
          paymentId,
        };
      }
      if (event.type === "checkout.session.async_payment_failed") {
        return {
          outcome: await applyClosed(tx, paymentId, "FAILED", "The payment failed", "webhook"),
          paymentId,
        };
      }
      // Card payments are "paid" here; delayed methods report "unpaid" and finish with async_payment_succeeded.
      if (session.payment_status !== "paid") return { outcome: "awaiting_payment", paymentId };
      return { outcome: await applyPaid(tx, paymentId, paidDetails(session), "webhook"), paymentId };
    }
    default:
      return { outcome: "ignored_event_type", paymentId: null };
  }
};

// #68 Stripe's success_url. The query string proves nothing, so the session is fetched from Stripe and
// checked on the server. If the webhook is late (or not set up locally), this upgrades the organization;
// if the webhook was first, this is a no-op.
const verifySuccess = async (sessionId: string) => {
  const stripe = getStripe();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (err) {
    const status = (err as { statusCode?: number })?.statusCode;
    if (status === 404) throw new AppError(404, "Checkout session not found");
    console.error(`[payments] retrieving session ${sessionId} failed: ${(err as Error).message}`);
    throw new AppError(502, "Could not verify the payment with Stripe, please try again");
  }

  const paymentId = await paymentIdForSession(session);
  if (!paymentId) throw new AppError(404, "No payment matches this checkout session");

  const outcome = await syncFromSession(paymentId, session, "success_redirect");
  const payment = await findPayment(paymentId);
  return {
    verified: true,
    outcome,
    stripe: { sessionStatus: session.status, paymentStatus: session.payment_status },
    payment,
    organization: await orgPlanView(payment.organizationId),
  };
};

// #69 Stripe's cancel_url. The session is expired at Stripe first, so the page the user left can't be
// paid later. If Stripe says it was already paid, the payment is completed instead of cancelled.
const cancel = async (paymentId: string) => {
  const payment = await findPayment(paymentId);
  if (payment.status === "CANCELLED") return { changed: false, payment };
  if (payment.status !== "PENDING") {
    throw new AppError(409, `This payment is already ${payment.status} and can't be cancelled`);
  }

  if (payment.stripeSessionId && isStripeConfigured()) {
    const stripe = getStripe();
    try {
      await stripe.checkout.sessions.expire(payment.stripeSessionId);
    } catch {
      // Expiring fails when the session is already complete or expired: ask Stripe what happened.
      const session = await stripe.checkout.sessions.retrieve(payment.stripeSessionId).catch(() => null);
      if (session?.payment_status === "paid") {
        await syncFromSession(paymentId, session, "cancel_url");
        return { changed: true, payment: await findPayment(paymentId) };
      }
    }
  }

  const outcome = await prisma.$transaction((tx) =>
    applyClosed(tx, paymentId, "CANCELLED", "Checkout cancelled by the user", "cancel_url"),
  );
  return { changed: outcome === "cancelled", payment: await findPayment(paymentId) };
};

// #70 The caller's own payments.
const listMine = async (actor: Actor, query: ListMyPaymentsQuery) => {
  const where: Prisma.PaymentWhereInput = {
    userId: actor.id,
    ...(query.status ? { status: query.status } : {}),
    ...(query.organizationId ? { organizationId: query.organizationId } : {}),
  };
  const orderBy: Prisma.PaymentOrderByWithRelationInput =
    query.sortBy === "paidAt"
      ? { paidAt: { sort: query.sortOrder, nulls: "last" } }
      : { [query.sortBy]: query.sortOrder };

  const [total, rows] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: paymentSelect,
    }),
  ]);
  return { data: rows, meta: buildMeta(total, query.page, query.limit) };
};

// #71 Status tracking: the payer or an admin. A PENDING payment is first checked against Stripe, so the
// status is right even when no webhook reached this server (local development without the Stripe CLI).
const getById = async (actor: Actor, paymentId: string) => {
  const payment = await findPayment(paymentId);
  if (actor.role !== "ADMIN" && payment.userId !== actor.id) {
    throw new AppError(403, "You can only view your own payments");
  }

  if (payment.status === "PENDING" && payment.stripeSessionId && isStripeConfigured()) {
    try {
      const session = await getStripe().checkout.sessions.retrieve(payment.stripeSessionId);
      const outcome = await syncFromSession(paymentId, session, "status_check");
      if (outcome !== "pending") return findPayment(paymentId);
    } catch (err) {
      console.warn(`[payments] status check for ${paymentId} failed: ${(err as Error).message}`);
    }
  }
  return payment;
};

export const PaymentService = { plans, checkout, handleWebhook, verifySuccess, cancel, listMine, getById };
