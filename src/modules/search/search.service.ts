import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { type Actor, assertOrgMember } from "../../utils/access";
import { userSummarySelect } from "../../utils/selects";
import { isOverdue } from "../task/task.service";
import type { SearchQuery } from "./search.validation";

// Organization-wide search over projects (name, key, description) and tasks (title, description,
// or a key such as "WEB-12"). Results are limited to the projects the user can open.
const search = async (actor: Actor, orgId: string, query: SearchQuery) => {
  const { isOwner } = await assertOrgMember(orgId, actor);
  const q = query.q;

  const projects = await prisma.project.findMany({
    where: {
      organizationId: orgId,
      deletedAt: null,
      ...(isOwner || actor.role === "ADMIN" ? {} : { members: { some: { userId: actor.id } } }),
    },
    select: { id: true, key: true },
  });
  const projectIds = projects.map((p) => p.id);
  const keyToId = new Map(projects.map((p) => [p.key, p.id]));

  const projectWhere: Prisma.ProjectWhereInput = {
    id: { in: projectIds },
    OR: [
      { name: { contains: q, mode: "insensitive" } },
      { key: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ],
  };

  const taskOr: Prisma.TaskWhereInput[] = [
    { title: { contains: q, mode: "insensitive" } },
    { description: { contains: q, mode: "insensitive" } },
  ];
  const keyMatch = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,9})$/.exec(q);
  const keyProjectId = keyMatch?.[1] ? keyToId.get(keyMatch[1].toUpperCase()) : undefined;
  if (keyMatch && keyProjectId) taskOr.push({ projectId: keyProjectId, number: Number(keyMatch[2]) });
  const taskWhere: Prisma.TaskWhereInput = { projectId: { in: projectIds }, deletedAt: null, OR: taskOr };

  const wantProjects = query.type !== "tasks";
  const wantTasks = query.type !== "projects";

  const [projectTotal, projectRows, taskTotal, taskRows] = await Promise.all([
    wantProjects ? prisma.project.count({ where: projectWhere }) : 0,
    wantProjects
      ? prisma.project.findMany({
          where: projectWhere,
          orderBy: { name: "asc" },
          take: query.limit,
          select: { id: true, key: true, name: true, description: true, status: true },
        })
      : [],
    wantTasks ? prisma.task.count({ where: taskWhere }) : 0,
    wantTasks
      ? prisma.task.findMany({
          where: taskWhere,
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          take: query.limit,
          select: {
            id: true,
            number: true,
            title: true,
            status: true,
            priority: true,
            dueDate: true,
            project: { select: { id: true, key: true, name: true } },
            assignee: { select: userSummarySelect },
          },
        })
      : [],
  ]);

  return {
    query: q,
    type: query.type,
    projects: { total: projectTotal, items: projectRows },
    tasks: {
      total: taskTotal,
      items: taskRows.map((t) => ({ ...t, key: `${t.project.key}-${t.number}`, overdue: isOverdue(t) })),
    },
  };
};

export const SearchService = { search };
