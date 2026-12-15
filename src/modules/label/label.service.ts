import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { type Actor, assertProjectAccess } from "../../utils/access";
import type { CreateLabelInput } from "./label.validation";

const labelSelect = { id: true, projectId: true, name: true, color: true, createdAt: true } as const;

// Label names are unique per project, compared case-insensitively ("Bug" and "bug" are the same label).
const create = async (actor: Actor, projectId: string, input: CreateLabelInput) => {
  await assertProjectAccess(projectId, actor, { manage: true });

  const duplicate = await prisma.label.findFirst({
    where: { projectId, name: { equals: input.name, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) throw new AppError(409, `A label named "${input.name}" already exists in this project`);

  try {
    return await prisma.label.create({ data: { projectId, ...input }, select: labelSelect });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError(409, `A label named "${input.name}" already exists in this project`);
    }
    throw err;
  }
};

const list = async (actor: Actor, projectId: string) => {
  await assertProjectAccess(projectId, actor);
  const labels = await prisma.label.findMany({
    where: { projectId },
    orderBy: { name: "asc" },
    select: { ...labelSelect, _count: { select: { tasks: { where: { task: { deletedAt: null } } } } } },
  });
  return labels.map(({ _count, ...label }) => ({ ...label, taskCount: _count.tasks }));
};

// Hard delete: the TaskLabel join rows cascade, so the label disappears from every task.
const remove = async (actor: Actor, labelId: string) => {
  const label = await prisma.label.findUnique({ where: { id: labelId }, select: labelSelect });
  if (!label) throw new AppError(404, "Label not found");
  await assertProjectAccess(label.projectId, actor, { manage: true });

  const removedFromTasks = await prisma.$transaction(async (tx) => {
    const count = await tx.taskLabel.count({ where: { labelId } });
    await tx.label.delete({ where: { id: labelId } });
    return count;
  });
  return { ...label, removedFromTasks };
};

export const LabelService = { create, list, remove };
