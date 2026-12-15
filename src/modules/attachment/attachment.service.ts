import type { Prisma } from "@prisma/client";
import { assertUploadsConfigured, destroyFile, resourceTypeFor, uploadBuffer } from "../../lib/cloudinary";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertTaskAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";

const attachmentSelect = {
  id: true,
  taskId: true,
  fileName: true,
  url: true,
  mimeType: true,
  size: true,
  createdAt: true,
  uploadedBy: { select: userSummarySelect },
} satisfies Prisma.AttachmentSelect;

const upload = async (actor: Actor, taskId: string, file: Express.Multer.File, ctx: RequestContext) => {
  const { task, project } = await assertTaskAccess(taskId, actor, { write: true });
  assertUploadsConfigured();

  const fileName = file.originalname.slice(0, 255) || "file";
  const stored = await uploadBuffer({
    buffer: file.buffer,
    mimeType: file.mimetype,
    fileName,
    folder: `sprintdesk/tasks/${taskId}`,
  });

  try {
    return await prisma.$transaction(async (tx) => {
      const attachment = await tx.attachment.create({
        data: {
          taskId,
          uploadedById: actor.id,
          fileName,
          url: stored.secure_url,
          publicId: stored.public_id,
          mimeType: file.mimetype,
          size: file.size,
        },
        select: attachmentSelect,
      });
      await writeAudit(tx, {
        actorId: actor.id,
        organizationId: project.organizationId,
        action: "ATTACHMENT_UPLOADED",
        entityType: "ATTACHMENT",
        entityId: attachment.id,
        metadata: { taskId, key: `${project.key}-${task.number}`, fileName, size: file.size },
        ctx,
      });
      return attachment;
    });
  } catch (err) {
    // Don't leave an orphan file in storage when the database write fails.
    await destroyFile(stored.public_id, resourceTypeFor(file.mimetype));
    throw err;
  }
};

const list = async (actor: Actor, taskId: string) => {
  await assertTaskAccess(taskId, actor);
  return prisma.attachment.findMany({
    where: { taskId, deletedAt: null },
    orderBy: { createdAt: "desc" },
    select: attachmentSelect,
  });
};

// The uploader or the organization owner. Soft delete in the database, then the file is removed from storage.
const remove = async (actor: Actor, attachmentId: string, ctx: RequestContext) => {
  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, deletedAt: null, task: { deletedAt: null } },
    select: { id: true, taskId: true, uploadedById: true, publicId: true, mimeType: true, fileName: true },
  });
  if (!attachment) throw new AppError(404, "Attachment not found");

  const { task, project, isOrgOwner } = await assertTaskAccess(attachment.taskId, actor, { write: true });
  if (attachment.uploadedById !== actor.id && !isOrgOwner) {
    throw new AppError(403, "You can only delete attachments you uploaded");
  }
  assertUploadsConfigured();

  const deletedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.attachment.update({ where: { id: attachmentId }, data: { deletedAt } });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "ATTACHMENT_DELETED",
      entityType: "ATTACHMENT",
      entityId: attachmentId,
      metadata: { taskId: task.id, key: `${project.key}-${task.number}`, fileName: attachment.fileName },
      ctx,
    });
  });

  const removedFromStorage = await destroyFile(attachment.publicId, resourceTypeFor(attachment.mimeType));
  return { id: attachmentId, deletedAt, removedFromStorage };
};

export const AttachmentService = { upload, list, remove };
