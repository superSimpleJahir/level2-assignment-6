import type { Prisma, PrismaClient } from "@prisma/client";
import { sendMail } from "../../lib/mailer";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertOrgOwner, findActiveOrg } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { createNotifications } from "../../utils/notify";
import { buildMeta } from "../../utils/pagination";
import { effectivePlan, getOrgUsage, planLimitError, planLimitsFor } from "../../utils/plan";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";
import { generateOpaqueToken, hashToken } from "../../utils/tokens";
import { runSerializable } from "../../utils/transaction";
import { invitationEmail } from "./invitation.email";
import type {
  CreateInvitationInput,
  ListMyInvitationsQuery,
  ListOrgInvitationsQuery,
} from "./invitation.validation";

type Db = Prisma.TransactionClient | PrismaClient;

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// The token hash is never selected.
const invitationSelect = {
  id: true,
  email: true,
  status: true,
  expiresAt: true,
  acceptedAt: true,
  createdAt: true,
  organization: { select: { id: true, name: true, slug: true } },
  invitedBy: { select: userSummarySelect },
} satisfies Prisma.InvitationSelect;

// Invitations expire at read time (no cron job): PENDING rows past expiresAt become EXPIRED.
const expireStale = (db: Db, where: Prisma.InvitationWhereInput) =>
  db.invitation.updateMany({
    where: { ...where, status: "PENDING", expiresAt: { lte: new Date() } },
    data: { status: "EXPIRED" },
  });

const create = async (
  actor: Actor & { email: string; name: string },
  orgId: string,
  input: CreateInvitationInput,
  ctx: RequestContext,
) => {
  const org = await assertOrgOwner(orgId, actor);
  const email = input.email;
  if (email === actor.email) throw new AppError(400, "You can't invite yourself");

  await expireStale(prisma, { organizationId: orgId, email });

  const invitee = await prisma.user.findFirst({
    where: { email, deletedAt: null },
    select: { id: true, role: true },
  });
  if (invitee) {
    const member = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId: invitee.id } },
      select: { id: true },
    });
    if (member) throw new AppError(409, "This user is already a member of the organization");
    if (invitee.role !== "MEMBER") {
      throw new AppError(
        400,
        `Only MEMBER accounts can join an organization (this email is a ${invitee.role})`,
      );
    }
  }

  const token = generateOpaqueToken(32);

  // Serializable, so two parallel invites can't both take the last free seat.
  const invitation = await runSerializable(async (tx) => {
    const pending = await tx.invitation.findFirst({
      where: { organizationId: orgId, email, status: "PENDING" },
      select: { id: true },
    });
    if (pending) throw new AppError(409, "A pending invitation already exists for this email");

    const usage = await getOrgUsage(tx, orgId);
    const { maxMembers } = planLimitsFor(org);
    if (usage.members + usage.pendingInvitations >= maxMembers) {
      throw planLimitError(
        `Seat limit reached: the ${effectivePlan(org)} plan allows ${maxMembers} members ` +
          `(${usage.members} members + ${usage.pendingInvitations} pending invitations)`,
      );
    }

    const created = await tx.invitation.create({
      data: {
        organizationId: orgId,
        email,
        tokenHash: hashToken(token),
        invitedById: actor.id,
        expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      },
      select: invitationSelect,
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: orgId,
      action: "MEMBER_INVITED",
      entityType: "INVITATION",
      entityId: created.id,
      metadata: { email },
      ctx,
    });
    if (invitee) {
      await createNotifications(tx, [
        {
          userId: invitee.id,
          type: "INVITATION_RECEIVED",
          title: `Invitation to join ${org.name}`,
          message: `${actor.name} invited you to join ${org.name}. Check your email for the invitation token.`,
          data: { invitationId: created.id, organizationId: orgId },
        },
      ]);
    }
    return created;
  });

  const emailSent = await sendMail(
    invitationEmail({
      to: email,
      organizationName: org.name,
      inviterName: actor.name,
      token,
      expiresAt: invitation.expiresAt,
    }),
  );

  // The raw token is returned once so the flow can be demoed without an inbox; only its hash is stored.
  return { invitation, inviteToken: token, emailSent };
};

const listForOrg = async (actor: Actor, orgId: string, query: ListOrgInvitationsQuery) => {
  await assertOrgOwner(orgId, actor);
  await expireStale(prisma, { organizationId: orgId });

  const where: Prisma.InvitationWhereInput = {
    organizationId: orgId,
    ...(query.status ? { status: query.status } : {}),
  };
  const [total, data] = await Promise.all([
    prisma.invitation.count({ where }),
    prisma.invitation.findMany({
      where,
      select: invitationSelect,
      orderBy: { createdAt: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return { data, meta: buildMeta(total, query.page, query.limit) };
};

const revoke = async (actor: Actor, invitationId: string, ctx: RequestContext) => {
  const invitation = await prisma.invitation.findUnique({
    where: { id: invitationId },
    select: { id: true, email: true, organizationId: true },
  });
  if (!invitation) throw new AppError(404, "Invitation not found");
  await assertOrgOwner(invitation.organizationId, actor);
  await expireStale(prisma, { id: invitationId });

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.invitation.updateMany({
      where: { id: invitationId, status: "PENDING" },
      data: { status: "REVOKED" },
    });
    if (count === 0) throw new AppError(409, "Only a pending invitation can be revoked");
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: invitation.organizationId,
      action: "INVITATION_REVOKED",
      entityType: "INVITATION",
      entityId: invitationId,
      metadata: { email: invitation.email },
      ctx,
    });
    return tx.invitation.findUniqueOrThrow({ where: { id: invitationId }, select: invitationSelect });
  });
};

// Pending invitations addressed to the logged-in member's email.
const listMine = async (actor: Actor & { email: string }, query: ListMyInvitationsQuery) => {
  await expireStale(prisma, { email: actor.email });
  const where: Prisma.InvitationWhereInput = {
    email: actor.email,
    status: "PENDING",
    organization: { deletedAt: null },
  };
  const [total, data] = await Promise.all([
    prisma.invitation.count({ where }),
    prisma.invitation.findMany({
      where,
      select: invitationSelect,
      orderBy: { createdAt: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return { data, meta: buildMeta(total, query.page, query.limit) };
};

// T2: validate → re-check the seat limit → membership → ACCEPTED → audit, all at SERIALIZABLE,
// so two invitations accepted at the same moment can't push the organization over its plan.
const accept = async (actor: Actor & { email: string }, token: string, ctx: RequestContext) => {
  const invitation = await prisma.invitation.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, email: true, status: true, expiresAt: true, organizationId: true },
  });
  if (!invitation) throw new AppError(404, "Invitation not found or the token is invalid");

  if (invitation.status === "REVOKED") throw new AppError(400, "This invitation was revoked");
  if (invitation.status === "ACCEPTED") throw new AppError(409, "This invitation was already accepted");
  if (invitation.status === "EXPIRED" || invitation.expiresAt <= new Date()) {
    await expireStale(prisma, { id: invitation.id });
    throw new AppError(410, "This invitation has expired. Ask the organization owner for a new one");
  }
  if (invitation.email !== actor.email) {
    throw new AppError(403, "This invitation was sent to a different email address");
  }

  return runSerializable(async (tx) => {
    const org = await findActiveOrg(invitation.organizationId, tx);

    const existing = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: org.id, userId: actor.id } },
      select: { id: true },
    });
    if (existing) throw new AppError(409, "You are already a member of this organization");

    const usage = await getOrgUsage(tx, org.id);
    const { maxMembers } = planLimitsFor(org);
    if (usage.members >= maxMembers) {
      throw planLimitError(
        `This organization is full: the ${effectivePlan(org)} plan allows ${maxMembers} members`,
      );
    }

    const { count } = await tx.invitation.updateMany({
      where: { id: invitation.id, status: "PENDING" },
      data: { status: "ACCEPTED", acceptedAt: new Date() },
    });
    if (count === 0) throw new AppError(409, "This invitation was already processed");

    const membership = await tx.organizationMember.create({
      data: { organizationId: org.id, userId: actor.id },
      select: { joinedAt: true },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: org.id,
      action: "INVITATION_ACCEPTED",
      entityType: "INVITATION",
      entityId: invitation.id,
      metadata: { email: invitation.email },
      ctx,
    });

    return {
      organization: { id: org.id, name: org.name, slug: org.slug, plan: effectivePlan(org) },
      joinedAt: membership.joinedAt,
    };
  });
};

export const InvitationService = { create, listForOrg, revoke, listMine, accept };
