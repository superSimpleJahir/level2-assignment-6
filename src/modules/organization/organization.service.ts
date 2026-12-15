import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertOrgMember, assertOrgOwner } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { invalidateAnalytics } from "../../utils/cache";
import { buildMeta } from "../../utils/pagination";
import { effectivePlan, getOrgUsage, planLimitsFor } from "../../utils/plan";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";
import { generateUniqueOrgSlug } from "../../utils/slug";
import type {
  CreateOrgInput,
  ListMembersQuery,
  ListOrgsQuery,
  UpdateOrgInput,
} from "./organization.validation";

const orgListSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  plan: true,
  planExpiresAt: true,
  ownerId: true,
  createdAt: true,
  owner: { select: userSummarySelect },
  _count: { select: { members: true, projects: { where: { deletedAt: null } } } },
} satisfies Prisma.OrganizationSelect;

type OrgRow = Prisma.OrganizationGetPayload<{ select: typeof orgListSelect }>;

// `plan` is always the *effective* plan; the stored one is only kept as `storedPlan` for transparency.
const toOrgView = ({ _count, ...org }: OrgRow, actorId: string) => ({
  ...org,
  plan: effectivePlan(org),
  storedPlan: org.plan,
  isOwner: org.ownerId === actorId,
  memberCount: _count.members,
  projectCount: _count.projects,
});

const getUsage = async (org: { id: string; plan: OrgRow["plan"]; planExpiresAt: Date | null }) => {
  const usage = await getOrgUsage(prisma, org.id);
  const limits = planLimitsFor(org);
  return {
    activeProjects: { used: usage.activeProjects, limit: limits.maxActiveProjects ?? "unlimited" },
    seats: {
      used: usage.members,
      pendingInvitations: usage.pendingInvitations,
      limit: limits.maxMembers,
    },
  };
};

// T1: the organization and its owner's membership are created together, or not at all.
const create = async (actor: Actor, input: CreateOrgInput, ctx: RequestContext) => {
  const org = await prisma.$transaction(async (tx) => {
    const slug = await generateUniqueOrgSlug(tx, input.name);
    const created = await tx.organization.create({
      data: {
        name: input.name,
        slug,
        description: input.description,
        ownerId: actor.id,
        members: { create: { userId: actor.id } },
      },
      select: orgListSelect,
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: created.id,
      action: "ORG_CREATED",
      entityType: "ORGANIZATION",
      entityId: created.id,
      metadata: { name: created.name, slug: created.slug },
      ctx,
    });
    return created;
  });
  return { ...toOrgView(org, actor.id), usage: await getUsage(org) };
};

// Organizations the user owns or has joined.
const listMine = async (actor: Actor, query: ListOrgsQuery) => {
  const where: Prisma.OrganizationWhereInput = {
    deletedAt: null,
    members: { some: { userId: actor.id } },
    ...(query.search ? { name: { contains: query.search, mode: "insensitive" } } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.organization.count({ where }),
    prisma.organization.findMany({
      where,
      select: orgListSelect,
      orderBy: { [query.sortBy]: query.sortOrder },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
  ]);
  return { data: rows.map((r) => toOrgView(r, actor.id)), meta: buildMeta(total, query.page, query.limit) };
};

const getById = async (actor: Actor, orgId: string) => {
  await assertOrgMember(orgId, actor);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: orgListSelect });
  return { ...toOrgView(org, actor.id), usage: await getUsage(org) };
};

const update = async (actor: Actor, orgId: string, input: UpdateOrgInput, ctx: RequestContext) => {
  await assertOrgOwner(orgId, actor);
  return prisma.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({
      where: { id: orgId },
      select: { name: true, description: true },
    });
    // The slug is the stable public identifier, so renaming does not change it.
    const updated = await tx.organization.update({
      where: { id: orgId },
      data: { name: input.name, description: input.description },
      select: orgListSelect,
    });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: orgId,
      action: "ORG_UPDATED",
      entityType: "ORGANIZATION",
      entityId: orgId,
      metadata: { before, after: { name: updated.name, description: updated.description } },
      ctx,
    });
    return toOrgView(updated, actor.id);
  });
};

// T11: soft delete the organization and everything under it in one transaction.
const softDelete = async (actor: Actor, orgId: string, ctx: RequestContext) => {
  await assertOrgOwner(orgId, actor);
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: orgId }, data: { deletedAt: now } });
    const tasks = await tx.task.updateMany({
      where: { deletedAt: null, project: { organizationId: orgId } },
      data: { deletedAt: now },
    });
    const projects = await tx.project.updateMany({
      where: { organizationId: orgId, deletedAt: null },
      data: { deletedAt: now },
    });
    const invitations = await tx.invitation.updateMany({
      where: { organizationId: orgId, status: "PENDING" },
      data: { status: "REVOKED" },
    });
    const summary = {
      deletedProjects: projects.count,
      deletedTasks: tasks.count,
      revokedInvitations: invitations.count,
    };
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: orgId,
      action: "ORG_DELETED",
      entityType: "ORGANIZATION",
      entityId: orgId,
      metadata: summary,
      ctx,
    });
    return { id: orgId, deletedAt: now, ...summary };
  });
};

const listMembers = async (actor: Actor, orgId: string, query: ListMembersQuery) => {
  const { org } = await assertOrgMember(orgId, actor);
  const where: Prisma.OrganizationMemberWhereInput = {
    organizationId: orgId,
    user: {
      deletedAt: null,
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: "insensitive" } },
              { email: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
  };
  const orderBy: Prisma.OrganizationMemberOrderByWithRelationInput =
    query.sortBy === "name" ? { user: { name: query.sortOrder } } : { joinedAt: query.sortOrder };

  const [total, rows] = await Promise.all([
    prisma.organizationMember.count({ where }),
    prisma.organizationMember.findMany({
      where,
      orderBy,
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: { id: true, joinedAt: true, user: { select: { ...userSummarySelect, role: true } } },
    }),
  ]);
  return {
    data: rows.map((m) => ({ ...m, isOwner: m.user.id === org.ownerId })),
    meta: buildMeta(total, query.page, query.limit),
  };
};

// T9: leaving the organization also removes the user from its projects and unassigns their open
// tasks, so no task stays assigned to someone who can no longer see it.
const removeMember = async (actor: Actor, orgId: string, userId: string, ctx: RequestContext) => {
  const org = await assertOrgOwner(orgId, actor);
  if (userId === org.ownerId)
    throw new AppError(400, "The owner can't be removed from their own organization");

  const result = await prisma.$transaction(async (tx) => {
    const membership = await tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      select: { id: true },
    });
    if (!membership) throw new AppError(404, "This user is not a member of the organization");

    await tx.organizationMember.delete({ where: { id: membership.id } });
    const projects = await tx.projectMember.deleteMany({
      where: { userId, project: { organizationId: orgId } },
    });
    const tasks = await tx.task.updateMany({
      where: {
        assigneeId: userId,
        deletedAt: null,
        status: { notIn: ["DONE", "CANCELLED"] },
        project: { organizationId: orgId },
      },
      data: { assigneeId: null },
    });
    const summary = { userId, removedFromProjects: projects.count, unassignedTasks: tasks.count };
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: orgId,
      action: "MEMBER_REMOVED",
      entityType: "ORGANIZATION",
      entityId: orgId,
      metadata: summary,
      ctx,
    });
    return summary;
  });
  // Open tasks were unassigned in every project of the organization, so workload numbers changed.
  const projects = await prisma.project.findMany({ where: { organizationId: orgId }, select: { id: true } });
  await invalidateAnalytics({ projectIds: projects.map((p) => p.id), organizationId: orgId });
  return result;
};

export const OrganizationService = {
  create,
  listMine,
  getById,
  update,
  softDelete,
  listMembers,
  removeMember,
};
