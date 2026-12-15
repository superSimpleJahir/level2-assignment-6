import type { Role, TaskStatus } from "@prisma/client";

// The task workflow (planning/05 §1.1). In a project, "MANAGER" means the organization owner and
// "MEMBER" means the task's assignee; members can't change the status of anyone else's task.
//
//   TODO ⇄ IN_PROGRESS → IN_REVIEW → DONE        (review decisions are the manager's)
//   IN_REVIEW → IN_PROGRESS  request changes      DONE → IN_PROGRESS  reopen
//   TODO / IN_PROGRESS / IN_REVIEW → CANCELLED    CANCELLED → TODO    restore
export type Transition = { to: TaskStatus; roles: Role[]; action: string };

const anyone: Role[] = ["MANAGER", "MEMBER"];
const managerOnly: Role[] = ["MANAGER"];

export const ALLOWED_TRANSITIONS: Record<TaskStatus, Transition[]> = {
  TODO: [
    { to: "IN_PROGRESS", roles: anyone, action: "start" },
    { to: "CANCELLED", roles: managerOnly, action: "cancel" },
  ],
  IN_PROGRESS: [
    { to: "TODO", roles: anyone, action: "move back to TODO" },
    { to: "IN_REVIEW", roles: anyone, action: "submit for review" },
    { to: "CANCELLED", roles: managerOnly, action: "cancel" },
  ],
  IN_REVIEW: [
    { to: "DONE", roles: managerOnly, action: "approve" },
    { to: "IN_PROGRESS", roles: managerOnly, action: "request changes on" },
    { to: "CANCELLED", roles: managerOnly, action: "cancel" },
  ],
  DONE: [{ to: "IN_PROGRESS", roles: managerOnly, action: "reopen" }],
  CANCELLED: [{ to: "TODO", roles: managerOnly, action: "restore" }],
};

export const findTransition = (from: TaskStatus, to: TaskStatus) =>
  ALLOWED_TRANSITIONS[from].find((t) => t.to === to);

// For the 409 response: what the task can move to from here, and who may do it.
export const describeAllowed = (from: TaskStatus) =>
  ALLOWED_TRANSITIONS[from].map((t) => ({
    field: "body.status",
    message: `${from} → ${t.to} (${t.action})${t.roles.includes("MEMBER") ? "" : ", manager only"}`,
  }));
