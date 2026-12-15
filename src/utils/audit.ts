import type { Prisma, PrismaClient } from "@prisma/client";
import type { RequestContext } from "./requestContext";

export type AuditAction =
  | "USER_REGISTERED"
  | "USER_PASSWORD_CHANGED"
  | "USER_ROLE_UPDATED"
  | "USER_STATUS_UPDATED"
  | "ORG_CREATED"
  | "ORG_UPDATED"
  | "ORG_DELETED"
  | "MEMBER_INVITED"
  | "INVITATION_REVOKED"
  | "INVITATION_ACCEPTED"
  | "MEMBER_REMOVED"
  | "PROJECT_CREATED"
  | "PROJECT_UPDATED"
  | "PROJECT_ARCHIVED"
  | "PROJECT_DELETED"
  | "PROJECT_MEMBER_ADDED"
  | "PROJECT_MEMBER_REMOVED"
  | "SPRINT_CREATED"
  | "SPRINT_STARTED"
  | "SPRINT_COMPLETED"
  | "TASK_CREATED"
  | "TASK_UPDATED"
  | "TASK_STATUS_CHANGED"
  | "TASK_ASSIGNED"
  | "TASK_MOVED"
  | "TASK_DELETED"
  | "COMMENT_CREATED"
  | "COMMENT_DELETED"
  | "ATTACHMENT_UPLOADED"
  | "ATTACHMENT_DELETED"
  | "PAYMENT_INITIATED"
  | "PAYMENT_SUCCEEDED"
  | "PAYMENT_CANCELLED"
  | "PAYMENT_FAILED";

export type AuditEntityType =
  | "USER"
  | "ORGANIZATION"
  | "INVITATION"
  | "PROJECT"
  | "SPRINT"
  | "TASK"
  | "COMMENT"
  | "ATTACHMENT"
  | "PAYMENT";

export type AuditEntry = {
  actorId?: string | null;
  organizationId?: string | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
  ctx?: RequestContext;
};

type Db = Prisma.TransactionClient | PrismaClient;

// Append-only audit trail. Call it with the transaction client so the log row commits
// (or rolls back) together with the change it describes.
export const writeAudit = (db: Db, entry: AuditEntry) =>
  db.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      organizationId: entry.organizationId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: entry.metadata,
      ipAddress: entry.ctx?.ipAddress,
      userAgent: entry.ctx?.userAgent,
    },
  });
