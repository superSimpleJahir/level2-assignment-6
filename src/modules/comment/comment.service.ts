import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertTaskAccess } from "../../utils/access";
import { writeAudit } from "../../utils/audit";
import { createNotifications } from "../../utils/notify";
import { buildMeta } from "../../utils/pagination";
import type { RequestContext } from "../../utils/requestContext";
import { userSummarySelect } from "../../utils/selects";
import type { CreateCommentInput, ListCommentsQuery } from "./comment.validation";

const commentSelect = {
  id: true,
  taskId: true,
  body: true,
  editedAt: true,
  createdAt: true,
  author: { select: userSummarySelect },
} satisfies Prisma.CommentSelect;

const findComment = async (commentId: string) => {
  const comment = await prisma.comment.findFirst({
    where: { id: commentId, deletedAt: null, task: { deletedAt: null } },
    select: { id: true, taskId: true, authorId: true },
  });
  if (!comment) throw new AppError(404, "Comment not found");
  return comment;
};

// Mentions notify project members only (unknown ids are dropped) and never the author.
const create = async (actor: Actor, taskId: string, input: CreateCommentInput, ctx: RequestContext) => {
  const { task, project } = await assertTaskAccess(taskId, actor, { write: true });
  const key = `${project.key}-${task.number}`;

  return prisma.$transaction(async (tx) => {
    const comment = await tx.comment.create({
      data: { taskId, authorId: actor.id, body: input.body },
      select: commentSelect,
    });

    const requested = (input.mentionedUserIds ?? []).filter((id) => id !== actor.id);
    const members = requested.length
      ? await tx.projectMember.findMany({
          where: { projectId: task.projectId, userId: { in: requested }, user: { deletedAt: null } },
          select: { userId: true },
        })
      : [];
    const mentioned = members.map((m) => m.userId);

    await createNotifications(
      tx,
      mentioned.map((userId) => ({
        userId,
        type: "COMMENT_MENTION" as const,
        title: `${comment.author.name} mentioned you on ${key}`,
        message: comment.body.length > 140 ? `${comment.body.slice(0, 137)}...` : comment.body,
        data: { taskId, commentId: comment.id, projectId: task.projectId },
      })),
      { excludeUserId: actor.id },
    );
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "COMMENT_CREATED",
      entityType: "COMMENT",
      entityId: comment.id,
      metadata: { taskId, key, mentionedUserIds: mentioned },
      ctx,
    });
    return { ...comment, mentionedUserIds: mentioned };
  });
};

// Oldest first by default, like a conversation.
const list = async (actor: Actor, taskId: string, query: ListCommentsQuery) => {
  await assertTaskAccess(taskId, actor);
  const where: Prisma.CommentWhereInput = { taskId, deletedAt: null };
  const [total, data] = await Promise.all([
    prisma.comment.count({ where }),
    prisma.comment.findMany({
      where,
      orderBy: [{ createdAt: query.sortOrder }, { id: "asc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: commentSelect,
    }),
  ]);
  return { data, meta: buildMeta(total, query.page, query.limit) };
};

// Only the author can edit, and only while they still have write access to the project.
const update = async (actor: Actor, commentId: string, body: string) => {
  const comment = await findComment(commentId);
  await assertTaskAccess(comment.taskId, actor, { write: true });
  if (comment.authorId !== actor.id) throw new AppError(403, "You can only edit your own comments");

  return prisma.comment.update({
    where: { id: commentId },
    data: { body, editedAt: new Date() },
    select: commentSelect,
  });
};

// Soft delete by the author, or by the organization owner for moderation.
const remove = async (actor: Actor, commentId: string, ctx: RequestContext) => {
  const comment = await findComment(commentId);
  const { task, project, isOrgOwner } = await assertTaskAccess(comment.taskId, actor, { write: true });
  if (comment.authorId !== actor.id && !isOrgOwner) {
    throw new AppError(403, "You can only delete your own comments");
  }

  const deletedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.comment.update({ where: { id: commentId }, data: { deletedAt } });
    await writeAudit(tx, {
      actorId: actor.id,
      organizationId: project.organizationId,
      action: "COMMENT_DELETED",
      entityType: "COMMENT",
      entityId: commentId,
      metadata: {
        taskId: task.id,
        key: `${project.key}-${task.number}`,
        authorId: comment.authorId,
        byModerator: comment.authorId !== actor.id,
      },
      ctx,
    });
  });
  return { id: commentId, deletedAt };
};

export const CommentService = { create, list, update, remove };
