import type { Prisma, PrismaClient, Role } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "./AppError";

// Tenant checks. The role middleware answers "may this kind of user do this?";
// these helpers answer "does this user belong to *this* organization / project?".
// Missing or soft-deleted → 404. Exists but not yours → 403.

type Db = Prisma.TransactionClient | PrismaClient;
export type Actor = { id: string; role: Role };

const orgAccessSelect = {
  id: true,
  name: true,
  slug: true,
  ownerId: true,
  plan: true,
  planExpiresAt: true,
} satisfies Prisma.OrganizationSelect;

export type OrgAccess = Prisma.OrganizationGetPayload<{ select: typeof orgAccessSelect }>;

export const findActiveOrg = async (orgId: string, db: Db = prisma): Promise<OrgAccess> => {
  const org = await db.organization.findFirst({
    where: { id: orgId, deletedAt: null },
    select: orgAccessSelect,
  });
  if (!org) throw new AppError(404, "Organization not found");
  return org;
};

// Only the owner (a MANAGER) manages the organization: settings, members, invitations, projects, billing.
export const assertOrgOwner = async (orgId: string, actor: Actor, db: Db = prisma): Promise<OrgAccess> => {
  const org = await findActiveOrg(orgId, db);
  if (org.ownerId !== actor.id) throw new AppError(403, "Only the organization owner can do this");
  return org;
};

// Read access: any member of the organization (the owner is a member too), or an ADMIN for support.
export const assertOrgMember = async (orgId: string, actor: Actor, db: Db = prisma) => {
  const org = await findActiveOrg(orgId, db);
  const isOwner = org.ownerId === actor.id;
  if (!isOwner && actor.role !== "ADMIN") {
    const membership = await db.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId: actor.id } },
      select: { id: true },
    });
    if (!membership) throw new AppError(403, "You are not a member of this organization");
  }
  return { org, isOwner };
};

type ProjectAccessOptions = {
  // Owner-only actions: update, archive, delete, members, labels, sprints.
  manage?: boolean;
  // Any write (tasks, comments, attachments): blocked by ADMIN read-only access and by archiving.
  write?: boolean;
  // The archive endpoint itself must still work on an archived project.
  allowArchived?: boolean;
};

// MANAGER: projects of organizations they own. MEMBER: only projects they were added to.
// ADMIN: read-only. Archived projects are read-only for everyone.
export const assertProjectAccess = async (
  projectId: string,
  actor: Actor,
  options: ProjectAccessOptions = {},
  db: Db = prisma,
) => {
  const project = await db.project.findFirst({
    where: { id: projectId, deletedAt: null, organization: { deletedAt: null } },
    select: {
      id: true,
      organizationId: true,
      name: true,
      key: true,
      status: true,
      organization: { select: { ownerId: true } },
    },
  });
  if (!project) throw new AppError(404, "Project not found");

  const isOrgOwner = project.organization.ownerId === actor.id;
  const writes = options.manage || options.write;

  if (actor.role === "ADMIN") {
    if (writes) throw new AppError(403, "Admins have read-only access to organization data");
  } else if (options.manage) {
    if (!isOrgOwner) throw new AppError(403, "Only the organization owner can manage this project");
  } else if (!isOrgOwner) {
    const membership = await db.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: actor.id } },
      select: { id: true },
    });
    if (!membership) throw new AppError(403, "You are not a member of this project");
  }

  if (writes && project.status === "ARCHIVED" && !options.allowArchived) {
    throw new AppError(409, "Project is archived. Unarchive it before making changes");
  }

  return { project, isOrgOwner };
};

// A task is reachable only through its project, so every task route runs the project checks too.
// Missing / soft-deleted task (or project) → 404.
export const assertTaskAccess = async (
  taskId: string,
  actor: Actor,
  options: ProjectAccessOptions = {},
  db: Db = prisma,
) => {
  const task = await db.task.findFirst({
    where: { id: taskId, deletedAt: null },
    select: {
      id: true,
      projectId: true,
      number: true,
      title: true,
      status: true,
      assigneeId: true,
      reporterId: true,
      parentId: true,
      sprintId: true,
      position: true,
    },
  });
  if (!task) throw new AppError(404, "Task not found");
  const access = await assertProjectAccess(task.projectId, actor, options, db);
  return { task, ...access };
};
