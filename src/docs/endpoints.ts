import type { Role } from "@prisma/client";
import type { z } from "zod";
import { AdminValidation as Admin } from "../modules/admin/admin.validation";
import { AnalyticsValidation as Analytics } from "../modules/analytics/analytics.validation";
import { AttachmentValidation as Attachment } from "../modules/attachment/attachment.validation";
import { AuthValidation as Auth } from "../modules/auth/auth.validation";
import { CommentValidation as Comment } from "../modules/comment/comment.validation";
import { InvitationValidation as Invitation } from "../modules/invitation/invitation.validation";
import { LabelValidation as Label } from "../modules/label/label.validation";
import { NotificationValidation as Notification } from "../modules/notification/notification.validation";
import { OrganizationValidation as Organization } from "../modules/organization/organization.validation";
import { PaymentValidation as Payment } from "../modules/payment/payment.validation";
import { ProjectValidation as Project } from "../modules/project/project.validation";
import { SearchValidation as Search } from "../modules/search/search.validation";
import { SprintValidation as Sprint } from "../modules/sprint/sprint.validation";
import { TaskValidation as Task } from "../modules/task/task.validation";
import { UserValidation as User } from "../modules/user/user.validation";

// One list of every endpoint. The OpenAPI spec (Swagger UI) and the Postman collection are both built from
// it, and request schemas come from the same Zod schemas that validate the requests, so the docs can't drift
// from the code. The order is the order of a Postman run: each request uses ids saved by earlier ones.

export const TAGS = [
  { name: "System", description: "Welcome and health check" },
  { name: "Auth", description: "Register, login, Google OAuth 2.0, token refresh (rotation), logout" },
  { name: "Users", description: "The logged-in user's own profile" },
  { name: "Organizations", description: "Tenants. A MANAGER owns them; MEMBERs join through invitations" },
  { name: "Invitations", description: "Email invitations with a 7-day token and plan seat limits" },
  { name: "Projects", description: "Projects inside an organization, members, archive, analytics" },
  { name: "Labels", description: "Per-project task labels" },
  { name: "Sprints", description: "Sprint lifecycle: PLANNED → ACTIVE → COMPLETED" },
  { name: "Tasks", description: "Tasks, subtasks, the status state machine, kanban board, activity" },
  { name: "Comments", description: "Task comments with @mentions" },
  { name: "Attachments", description: "Task files on Cloudinary (≤ 5 MB)" },
  { name: "Notifications", description: "In-app notifications" },
  { name: "Search & Analytics", description: "Organization search and Redis-cached analytics" },
  { name: "Payments", description: "Stripe Checkout for the PRO plan, webhook, verification and history" },
  { name: "Admin", description: "Platform administration (ADMIN only)" },
] as const;

export type Tag = (typeof TAGS)[number]["name"];
export type TokenVar = "adminToken" | "managerToken" | "memberToken" | "inviteeToken";

export type EndpointDoc = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  // Express-style path under /api/v1 (except the root "/", which is absolute).
  path: string;
  tag: Tag;
  summary: string;
  description?: string;
  // "public" = no token, "any" = any logged-in user, or the roles allowed by auth(...roles).
  access: "public" | "any" | Role[];
  // The tenant rule on top of the role, e.g. "organization owner".
  ownership?: string;
  schema?: z.ZodObject;
  body?: Record<string, unknown>;
  query?: Record<string, string>;
  status?: number;
  multipart?: { field: string; description: string };
  errors?: number[];
  notes?: string[];
  postman?: {
    name?: string;
    token?: TokenVar | "none";
    // path param → environment variable (default: the same name)
    vars?: Record<string, string>;
    // environment variable → JSON path in the response, saved by the test script
    saves?: Record<string, string>;
    // accepted status codes (default: [status])
    expect?: number[];
    folder?: string;
    prerequest?: string[];
    rawBody?: string;
    // query values for Postman when they differ from the documented example
    query?: Record<string, string>;
  };
};

const ownerOnly = "organization owner";

export const ENDPOINTS: EndpointDoc[] = [
  // ─────────────── System ───────────────
  {
    method: "GET",
    path: "/",
    tag: "System",
    summary: "Welcome message",
    description: "Unversioned root with links to the docs and the health check.",
    access: "public",
  },
  {
    method: "GET",
    path: "/health",
    tag: "System",
    summary: "Health check",
    description: "Uptime, database ping and Redis status. 503 when the database is down.",
    access: "public",
    errors: [503],
  },

  // ─────────────── Auth ───────────────
  {
    method: "POST",
    path: "/auth/login",
    tag: "Auth",
    summary: "Login",
    description:
      "Returns an access token (15 min) and a refresh token (7 days, also set as an httpOnly cookie). " +
      "Rate limited to 10 requests / 15 min per IP.",
    access: "public",
    schema: Auth.login,
    body: { email: "admin@sprintdesk.com", password: "Admin@12345" },
    errors: [400, 401, 403, 429],
    postman: {
      name: "Login as Admin",
      saves: { adminToken: "data.accessToken", adminId: "data.user.id", refreshToken: "data.refreshToken" },
    },
  },
  {
    method: "POST",
    path: "/auth/login",
    tag: "Auth",
    summary: "Login as Manager",
    access: "public",
    schema: Auth.login,
    body: { email: "manager1@sprintdesk.com", password: "Manager@123" },
    postman: {
      name: "Login as Manager",
      saves: {
        managerToken: "data.accessToken",
        managerId: "data.user.id",
        refreshToken: "data.refreshToken",
      },
    },
  },
  {
    method: "POST",
    path: "/auth/login",
    tag: "Auth",
    summary: "Login as Member",
    access: "public",
    schema: Auth.login,
    body: { email: "member1@sprintdesk.com", password: "Member@123" },
    postman: {
      name: "Login as Member",
      saves: { memberToken: "data.accessToken", memberId: "data.user.id", refreshToken: "data.refreshToken" },
    },
  },
  {
    method: "POST",
    path: "/auth/register",
    tag: "Auth",
    summary: "Register",
    description:
      "Creates a MEMBER (default) or a MANAGER. ADMIN can't self-register (400). " +
      "Password: 8–72 characters with a letter and a number. Rate limited.",
    access: "public",
    schema: Auth.register,
    status: 201,
    body: { name: "Rafi Hasan", email: "rafi@example.com", password: "Secret123", role: "MEMBER" },
    errors: [400, 409, 429],
    postman: {
      name: "Register a new member (invitee)",
      prerequest: [
        "// A fresh email every run, so the collection can be run again.",
        'pm.environment.set("inviteeEmail", "invitee." + Date.now() + "@example.com");',
      ],
      rawBody: JSON.stringify(
        { name: "Rafi Hasan", email: "{{inviteeEmail}}", password: "Secret123", role: "MEMBER" },
        null,
        2,
      ),
      saves: {
        inviteeToken: "data.accessToken",
        inviteeId: "data.user.id",
        inviteeRefreshToken: "data.refreshToken",
      },
    },
  },
  {
    method: "POST",
    path: "/auth/refresh-token",
    tag: "Auth",
    summary: "Refresh the access token",
    description:
      "Send the refresh token in the body or the `refreshToken` cookie. Rotation: the old token stops working. " +
      "Replaying a rotated token revokes every session of that user (reuse detection).",
    access: "public",
    schema: Auth.refreshToken,
    body: { refreshToken: "<refresh token from login>" },
    errors: [401, 403, 429],
    postman: {
      rawBody: JSON.stringify({ refreshToken: "{{inviteeRefreshToken}}" }, null, 2),
      saves: { inviteeToken: "data.accessToken", inviteeRefreshToken: "data.refreshToken" },
    },
  },
  {
    method: "PATCH",
    path: "/auth/change-password",
    tag: "Auth",
    summary: "Change password",
    description: "LOCAL accounts only. Signs out every other session and returns a fresh token pair.",
    access: "any",
    schema: Auth.changePassword,
    body: { currentPassword: "Secret123", newPassword: "Secret456" },
    errors: [400, 401],
    postman: {
      token: "inviteeToken",
      saves: { inviteeToken: "data.accessToken", inviteeRefreshToken: "data.refreshToken" },
    },
  },
  {
    method: "GET",
    path: "/auth/google",
    tag: "Auth",
    summary: "Google OAuth 2.0 login (open in a browser)",
    description:
      "Redirects (302) to Google's consent screen. `?role=MANAGER` makes a new account a manager. " +
      "Google then redirects to the callback, which answers with JSON tokens. 503 when Google keys are not set.",
    access: "public",
    schema: Auth.googleStart,
    query: { role: "MEMBER" },
    status: 302,
    errors: [400, 503],
    postman: { expect: [200, 302, 503] },
  },
  {
    method: "GET",
    path: "/auth/google/callback",
    tag: "Auth",
    summary: "Google OAuth callback",
    description:
      "Called by Google, not by hand. Verifies the signed `state` and its nonce cookie, exchanges the code, " +
      "verifies the ID token, then logs in, links (same email) or creates the account. 201 for a new account.",
    access: "public",
    schema: Auth.googleCallback,
    errors: [400, 401, 409, 503],
    postman: { expect: [400, 503] },
  },

  // ─────────────── Users ───────────────
  {
    method: "GET",
    path: "/users/me",
    tag: "Users",
    summary: "My profile",
    description: "Profile plus the organizations the user belongs to (with their effective plan).",
    access: "any",
  },
  {
    method: "PATCH",
    path: "/users/me",
    tag: "Users",
    summary: "Update my profile",
    description: "Only the name can change here; email and role can't.",
    access: "any",
    schema: User.updateMe,
    body: { name: "Maya Manager" },
  },
  {
    method: "PATCH",
    path: "/users/me/avatar",
    tag: "Users",
    summary: "Upload my avatar",
    description:
      "multipart/form-data, field `avatar`: PNG, JPEG or WEBP, ≤ 5 MB. Cropped to 256×256 on Cloudinary.",
    access: "any",
    schema: User.updateAvatar,
    multipart: { field: "avatar", description: "Image file (png, jpeg, webp), max 5 MB" },
    errors: [400, 503],
    postman: { expect: [200, 400, 503] },
  },

  // ─────────────── Organizations ───────────────
  {
    method: "POST",
    path: "/organizations",
    tag: "Organizations",
    summary: "Create an organization",
    description:
      "MANAGER only. The organization, its slug and the owner's membership are created in one transaction.",
    access: ["MANAGER"],
    schema: Organization.create,
    status: 201,
    body: { name: "Postman Demo Studio", description: "Created from the Postman collection" },
    postman: { saves: { orgId: "data.id" } },
  },
  {
    method: "POST",
    path: "/organizations",
    tag: "Organizations",
    summary: "403: a member tries to create an organization",
    access: ["MANAGER"],
    schema: Organization.create,
    status: 403,
    body: { name: "Not allowed" },
    postman: { name: "403: Member creates an organization", token: "memberToken" },
  },
  {
    method: "GET",
    path: "/organizations",
    tag: "Organizations",
    summary: "List my organizations",
    description: "Organizations the user owns or has joined. Paginated, searchable, sortable.",
    access: ["MANAGER", "MEMBER"],
    schema: Organization.list,
    query: { page: "1", limit: "10", sortBy: "createdAt", sortOrder: "desc" },
  },
  {
    method: "GET",
    path: "/organizations/:orgId",
    tag: "Organizations",
    summary: "Organization details",
    description: "Includes the effective plan and usage against its limits (projects 2/3, seats 4/5).",
    access: "any",
    ownership: "member of the organization (ADMIN: any)",
  },
  {
    method: "PATCH",
    path: "/organizations/:orgId",
    tag: "Organizations",
    summary: "Update an organization",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Organization.update,
    body: { description: "Our product studio" },
  },
  {
    method: "GET",
    path: "/organizations/:orgId/members",
    tag: "Organizations",
    summary: "List organization members",
    access: "any",
    ownership: "member of the organization (ADMIN: any)",
    schema: Organization.listMembers,
    query: { page: "1", limit: "10", sortBy: "joinedAt", sortOrder: "asc" },
  },

  // ─────────────── Invitations ───────────────
  {
    method: "POST",
    path: "/organizations/:orgId/invitations",
    tag: "Invitations",
    summary: "Invite a member by email",
    description:
      "Checks the plan's seat limit (members + pending invitations). Sends an email when SMTP is configured; " +
      "the response always includes `inviteToken` for the demo.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Invitation.create,
    status: 201,
    body: { email: "new.member@example.com" },
    errors: [400, 403, 409],
    postman: {
      rawBody: JSON.stringify({ email: "{{inviteeEmail}}" }, null, 2),
      saves: { invitationId: "data.invitation.id", inviteToken: "data.inviteToken" },
    },
  },
  {
    method: "GET",
    path: "/organizations/:orgId/invitations",
    tag: "Invitations",
    summary: "List an organization's invitations",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Invitation.listForOrg,
    query: { status: "PENDING" },
  },
  {
    method: "GET",
    path: "/invitations/my",
    tag: "Invitations",
    summary: "My pending invitations",
    access: ["MEMBER"],
    schema: Invitation.listMine,
    postman: { token: "inviteeToken" },
  },
  {
    method: "POST",
    path: "/invitations/accept",
    tag: "Invitations",
    summary: "Accept an invitation",
    description:
      "MEMBER only, and the account email must match the invitation. Re-checks the seat limit in a " +
      "serializable transaction. Expired → 410, revoked → 400.",
    access: ["MEMBER"],
    schema: Invitation.accept,
    body: { token: "<64-character invitation token>" },
    errors: [400, 403, 404, 409, 410],
    postman: { token: "inviteeToken", rawBody: JSON.stringify({ token: "{{inviteToken}}" }, null, 2) },
  },
  {
    method: "POST",
    path: "/organizations/:orgId/invitations",
    tag: "Invitations",
    summary: "Invite another email (to revoke)",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Invitation.create,
    status: 201,
    body: { email: "someone.else@example.com" },
    postman: {
      name: "Invite another email (to revoke)",
      rawBody: JSON.stringify({ email: "revoke.{{$timestamp}}@example.com" }, null, 2),
      saves: { revokeInvitationId: "data.invitation.id" },
    },
  },
  {
    method: "DELETE",
    path: "/invitations/:invitationId",
    tag: "Invitations",
    summary: "Revoke an invitation",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Invitation.revoke,
    postman: { vars: { invitationId: "revokeInvitationId" } },
  },

  // ─────────────── Projects ───────────────
  {
    method: "POST",
    path: "/organizations/:orgId/projects",
    tag: "Projects",
    summary: "Create a project",
    description:
      "The plan limit (FREE: 3 active projects) is checked in a serializable transaction; over it → 403 " +
      "`PLAN_LIMIT_REACHED`. The key (WEB) prefixes task numbers (WEB-12), is unique per organization and immutable.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Project.create,
    status: 201,
    body: { name: "Website Revamp", key: "WEB", description: "New marketing site", dueDate: "2027-03-31" },
    errors: [400, 403, 409],
    postman: { saves: { projectId: "data.id" } },
  },
  {
    method: "GET",
    path: "/organizations/:orgId/projects",
    tag: "Projects",
    summary: "List projects",
    description:
      "MANAGER: all projects of the org. MEMBER: only projects they were added to. Filter, search, sort.",
    access: "any",
    ownership: "member of the organization",
    schema: Project.list,
    query: {
      page: "1",
      limit: "10",
      status: "ACTIVE",
      search: "web",
      sortBy: "createdAt",
      sortOrder: "desc",
    },
  },
  {
    method: "GET",
    path: "/projects/:projectId",
    tag: "Projects",
    summary: "Project details",
    description: "Members, sprint summary and task counts per status.",
    access: "any",
    ownership: "project member (owner and ADMIN: any)",
  },
  {
    method: "PATCH",
    path: "/projects/:projectId",
    tag: "Projects",
    summary: "Update a project",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Project.update,
    body: { description: "Marketing site, phase 2", dueDate: "2027-04-30" },
  },
  {
    method: "POST",
    path: "/projects/:projectId/members",
    tag: "Projects",
    summary: "Add project members",
    description: "Every user must already be a member of the organization. Existing members are skipped.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Project.addMembers,
    status: 201,
    body: { userIds: ["<user id>"] },
    postman: { rawBody: JSON.stringify({ userIds: ["{{inviteeId}}"] }, null, 2) },
  },
  {
    method: "GET",
    path: "/projects/:projectId/analytics",
    tag: "Projects",
    summary: "Project analytics (Redis cached)",
    description:
      "Status breakdown, completion %, overdue, workload per assignee and sprint velocity. Cached for 120 s " +
      "(`meta.cached`); every task or sprint change drops the cache.",
    access: "any",
    ownership: "project member (ADMIN: any)",
  },

  // ─────────────── Labels ───────────────
  {
    method: "POST",
    path: "/projects/:projectId/labels",
    tag: "Labels",
    summary: "Create a label",
    description: "Names are unique per project, case-insensitively.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Label.create,
    status: 201,
    body: { name: "frontend", color: "#3B82F6" },
    postman: { saves: { labelId: "data.id" } },
  },
  {
    method: "GET",
    path: "/projects/:projectId/labels",
    tag: "Labels",
    summary: "List labels",
    access: "any",
    ownership: "project member",
  },

  // ─────────────── Sprints ───────────────
  {
    method: "POST",
    path: "/projects/:projectId/sprints",
    tag: "Sprints",
    summary: "Create a sprint",
    description: "endDate must be after startDate.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Sprint.create,
    status: 201,
    body: {
      name: "Sprint 1",
      goal: "Launch the landing page",
      startDate: "2026-12-16",
      endDate: "2026-12-30",
    },
    postman: { saves: { sprintId: "data.id" } },
  },
  {
    method: "GET",
    path: "/projects/:projectId/sprints",
    tag: "Sprints",
    summary: "List sprints",
    description: "With task count and story points per sprint.",
    access: "any",
    ownership: "project member",
    schema: Sprint.list,
  },
  {
    method: "PATCH",
    path: "/sprints/:sprintId",
    tag: "Sprints",
    summary: "Update a sprint",
    description: "Not allowed once the sprint is COMPLETED.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Sprint.update,
    body: { goal: "Launch the landing page and the blog" },
  },
  {
    method: "POST",
    path: "/sprints/:sprintId/start",
    tag: "Sprints",
    summary: "Start a sprint",
    description:
      "PLANNED → ACTIVE. Only one ACTIVE sprint per project (checked in the transaction and enforced by a " +
      "partial unique index) → 409. Notifies the sprint's assignees.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Sprint.start,
    errors: [409],
  },

  // ─────────────── Tasks ───────────────
  {
    method: "POST",
    path: "/projects/:projectId/tasks",
    tag: "Tasks",
    summary: "Create a task",
    description:
      "The task number comes from an atomic per-project counter (WEB-13), so parallel creates never collide. " +
      "A member may only assign a task to themselves. `parentId` makes a subtask (one level deep).",
    access: ["MANAGER", "MEMBER"],
    ownership: "project member",
    schema: Task.create,
    status: 201,
    body: {
      title: "Build the hero section",
      description: "Responsive, with the new illustration",
      priority: "HIGH",
      assigneeId: "<project member id>",
      sprintId: "<sprint id>",
      dueDate: "2026-12-24",
      estimate: 5,
      labelIds: ["<label id>"],
    },
    errors: [400, 403, 404, 409],
    postman: {
      rawBody: JSON.stringify(
        {
          title: "Build the hero section",
          description: "Responsive, with the new illustration",
          priority: "HIGH",
          assigneeId: "{{inviteeId}}",
          sprintId: "{{sprintId}}",
          dueDate: "2026-12-24",
          estimate: 5,
          labelIds: ["{{labelId}}"],
        },
        null,
        2,
      ),
      saves: { taskId: "data.id" },
    },
  },
  {
    method: "POST",
    path: "/projects/:projectId/tasks",
    tag: "Tasks",
    summary: "Create a subtask",
    access: ["MANAGER", "MEMBER"],
    ownership: "project member",
    schema: Task.create,
    status: 201,
    body: { title: "Export the illustration as WEBP", parentId: "<task id>" },
    postman: {
      name: "Create a subtask",
      rawBody: JSON.stringify({ title: "Export the illustration as WEBP", parentId: "{{taskId}}" }, null, 2),
      saves: { subtaskId: "data.id" },
    },
  },
  {
    method: "GET",
    path: "/projects/:projectId/tasks",
    tag: "Tasks",
    summary: "List tasks (filter, search, sort, paginate)",
    description:
      "`status` and `priority` take comma lists; `assigneeId` takes a user id, `me` or `unassigned`; " +
      "`sprintId` takes an id or `backlog`; `parentId=none` = top-level only; `search` matches title, " +
      "description or a key like `WEB-12`.",
    access: "any",
    ownership: "project member",
    schema: Task.list,
    query: {
      page: "1",
      limit: "20",
      status: "TODO,IN_PROGRESS",
      priority: "HIGH,URGENT",
      sortBy: "dueDate",
      sortOrder: "asc",
    },
  },
  {
    method: "GET",
    path: "/projects/:projectId/board",
    tag: "Tasks",
    summary: "Kanban board",
    description:
      "Top-level tasks grouped by status, ordered by position. Default: the active sprint, else the backlog.",
    access: "any",
    ownership: "project member",
    schema: Task.board,
  },
  {
    method: "GET",
    path: "/tasks/my-assigned",
    tag: "Tasks",
    summary: "Tasks assigned to me",
    description: "Across every organization the user belongs to.",
    access: ["MANAGER", "MEMBER"],
    schema: Task.myAssigned,
    query: { status: "TODO,IN_PROGRESS", sortBy: "dueDate", sortOrder: "asc" },
    postman: { token: "inviteeToken" },
  },
  {
    method: "GET",
    path: "/tasks/:taskId",
    tag: "Tasks",
    summary: "Task details",
    description: "Subtasks, labels, assignee, reporter and comment / attachment counts.",
    access: "any",
    ownership: "project member",
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId",
    tag: "Tasks",
    summary: "Edit a task",
    description:
      "A member may edit only tasks they reported or are assigned to. Status, assignee and sprint have their " +
      "own endpoints. `labelIds` replaces the label set.",
    access: ["MANAGER", "MEMBER"],
    ownership: "manager: any task; member: reporter or assignee",
    schema: Task.update,
    body: { priority: "URGENT", estimate: 8 },
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId/status",
    tag: "Tasks",
    summary: "Change status (state machine)",
    description:
      "TODO → IN_PROGRESS → IN_REVIEW → DONE. Members move only their own tasks, and not to DONE / CANCELLED " +
      "(403). An invalid transition → 409 with the allowed next statuses. A parent can't be DONE while a " +
      "subtask is open (409).",
    access: ["MANAGER", "MEMBER"],
    ownership: "manager, or the assignee for TODO / IN_PROGRESS / IN_REVIEW",
    schema: Task.changeStatus,
    body: { status: "IN_PROGRESS" },
    errors: [400, 403, 409],
    postman: { name: "Start work (member: TODO → IN_PROGRESS)", token: "inviteeToken" },
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId/status",
    tag: "Tasks",
    summary: "Submit for review",
    access: ["MANAGER", "MEMBER"],
    schema: Task.changeStatus,
    body: { status: "IN_REVIEW" },
    postman: { name: "Submit for review (member: IN_PROGRESS → IN_REVIEW)", token: "inviteeToken" },
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId/status",
    tag: "Tasks",
    summary: "403: a member approves their own task",
    access: ["MANAGER", "MEMBER"],
    schema: Task.changeStatus,
    status: 403,
    body: { status: "DONE" },
    postman: { name: "403: Member approves their own task (IN_REVIEW → DONE)", token: "inviteeToken" },
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId/status",
    tag: "Tasks",
    summary: "Request changes",
    access: ["MANAGER", "MEMBER"],
    schema: Task.changeStatus,
    body: { status: "IN_PROGRESS", note: "Please add the mobile layout" },
    postman: { name: "Request changes (manager: IN_REVIEW → IN_PROGRESS)" },
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId/assign",
    tag: "Tasks",
    summary: "Assign or unassign",
    description: "MANAGER only. The assignee must be an active project member. `null` unassigns.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Task.assign,
    body: { assigneeId: "<project member id>" },
    postman: { rawBody: JSON.stringify({ assigneeId: "{{managerId}}" }, null, 2) },
  },
  {
    method: "PATCH",
    path: "/tasks/:taskId/move",
    tag: "Tasks",
    summary: "Move between sprint / backlog, or reorder",
    description:
      "`sprintId: null` = backlog. `position` = the average of the two neighbours' positions. A member " +
      "(assignee) may only reorder. Subtasks move with their parent.",
    access: ["MANAGER", "MEMBER"],
    ownership: "manager; assignee: position only",
    schema: Task.move,
    body: { position: 1500 },
  },
  {
    method: "GET",
    path: "/tasks/:taskId/activity",
    tag: "Tasks",
    summary: "Task activity timeline",
    description:
      "Audit log entries for the task (created, status, assignment, comments, files), newest first.",
    access: "any",
    ownership: "project member",
    schema: Task.activity,
  },

  // ─────────────── Comments ───────────────
  {
    method: "POST",
    path: "/tasks/:taskId/comments",
    tag: "Comments",
    summary: "Add a comment",
    description:
      "`mentionedUserIds` (project members) get a COMMENT_MENTION notification. Unknown ids are ignored.",
    access: ["MANAGER", "MEMBER"],
    ownership: "project member",
    schema: Comment.create,
    status: 201,
    body: { body: "Looks good, one small fix left", mentionedUserIds: ["<user id>"] },
    postman: {
      token: "managerToken",
      rawBody: JSON.stringify(
        { body: "Looks good, one small fix left", mentionedUserIds: ["{{inviteeId}}"] },
        null,
        2,
      ),
      saves: { commentId: "data.id" },
    },
  },
  {
    method: "GET",
    path: "/tasks/:taskId/comments",
    tag: "Comments",
    summary: "List comments",
    description: "Oldest first by default.",
    access: "any",
    ownership: "project member",
    schema: Comment.list,
  },
  {
    method: "PATCH",
    path: "/comments/:commentId",
    tag: "Comments",
    summary: "Edit my comment",
    description: "Author only. Sets `editedAt`.",
    access: ["MANAGER", "MEMBER"],
    ownership: "comment author",
    schema: Comment.update,
    body: { body: "Looks good, two small fixes left" },
  },

  // ─────────────── Attachments ───────────────
  {
    method: "POST",
    path: "/tasks/:taskId/attachments",
    tag: "Attachments",
    summary: "Upload a file",
    description:
      "multipart/form-data, field `file`, ≤ 5 MB. PNG, JPEG, WEBP, PDF, DOCX, TXT or ZIP. Stored on Cloudinary. " +
      "503 when Cloudinary is not configured.",
    access: ["MANAGER", "MEMBER"],
    ownership: "project member",
    schema: Attachment.upload,
    status: 201,
    multipart: { field: "file", description: "The file, max 5 MB" },
    errors: [400, 503],
    postman: { expect: [201, 400, 503], saves: { attachmentId: "data.id" } },
  },
  {
    method: "GET",
    path: "/tasks/:taskId/attachments",
    tag: "Attachments",
    summary: "List a task's files",
    access: "any",
    ownership: "project member",
    schema: Attachment.list,
  },

  // ─────────────── Notifications ───────────────
  {
    method: "GET",
    path: "/notifications",
    tag: "Notifications",
    summary: "My notifications",
    description: "`meta.unreadCount` is always included.",
    access: "any",
    schema: Notification.list,
    query: { unread: "true", page: "1", limit: "10" },
    postman: { token: "inviteeToken", saves: { notificationId: "data.0.id" } },
  },
  {
    method: "PATCH",
    path: "/notifications/:notificationId/read",
    tag: "Notifications",
    summary: "Mark one as read",
    access: "any",
    ownership: "own notification",
    schema: Notification.markRead,
    postman: { token: "inviteeToken" },
  },
  {
    method: "PATCH",
    path: "/notifications/read-all",
    tag: "Notifications",
    summary: "Mark all as read",
    access: "any",
    schema: Notification.markAllRead,
    postman: { token: "inviteeToken" },
  },

  // ─────────────── Search & Analytics ───────────────
  {
    method: "GET",
    path: "/organizations/:orgId/search",
    tag: "Search & Analytics",
    summary: "Search projects and tasks",
    description:
      "Project name/key and task title/description/key (`WEB-12`). Members see only their projects.",
    access: ["MANAGER", "MEMBER"],
    ownership: "member of the organization",
    schema: Search.search,
    query: { q: "hero", type: "all" },
  },
  {
    method: "GET",
    path: "/organizations/:orgId/analytics",
    tag: "Search & Analytics",
    summary: "Organization analytics (Redis cached)",
    description:
      "Plan usage, projects, tasks by status, overdue, top contributors and a 30-day created/completed trend. " +
      "Cached for 120 s (`meta.cached`).",
    access: ["ADMIN", "MANAGER"],
    ownership: "organization owner (ADMIN: any)",
    schema: Analytics.orgAnalytics,
  },

  // ─────────────── Payments ───────────────
  {
    method: "GET",
    path: "/payments/plans",
    tag: "Payments",
    summary: "Plan catalog",
    description: "FREE and PRO limits and PRO prices (cents) for 1, 3, 6 and 12 months with their discounts.",
    access: "public",
  },
  {
    method: "POST",
    path: "/payments/checkout",
    tag: "Payments",
    summary: "Start a Stripe checkout (upgrade to PRO)",
    description:
      "Creates a PENDING payment and a Stripe Checkout Session; open `checkoutUrl` and pay with the test card " +
      "4242 4242 4242 4242. The price is computed on the server: sending `amount` → 400. Rate limited to 10 " +
      "per 10 min per user.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Payment.checkout,
    status: 201,
    body: { organizationId: "<organization id>", months: 3 },
    errors: [400, 403, 404, 429, 502, 503],
    postman: {
      rawBody: JSON.stringify({ organizationId: "{{orgId}}", months: 3 }, null, 2),
      expect: [201, 503],
      saves: { paymentId: "data.paymentId", checkoutSessionId: "data.sessionId" },
    },
  },
  {
    method: "GET",
    path: "/payments/my",
    tag: "Payments",
    summary: "My payment history",
    access: ["MANAGER"],
    schema: Payment.listMine,
    query: { page: "1", limit: "10" },
  },
  {
    method: "GET",
    path: "/payments/:paymentId",
    tag: "Payments",
    summary: "Payment status",
    description:
      "The payer or an admin. A PENDING payment is checked against Stripe first, so the status is right even " +
      "if the webhook hasn't arrived.",
    access: ["ADMIN", "MANAGER"],
    ownership: "the payer (ADMIN: any)",
    schema: Payment.byId,
    postman: { expect: [200, 400, 404] },
  },
  {
    method: "GET",
    path: "/payments/success",
    tag: "Payments",
    summary: "Stripe success redirect (server-side verification)",
    description:
      "Stripe's `success_url`. The session is fetched from Stripe and checked on the server; if it is paid the " +
      "organization is upgraded (idempotent with the webhook: whichever comes first wins, the other is a no-op).",
    access: "public",
    schema: Payment.success,
    query: { session_id: "cs_test_a1B2c3D4" },
    errors: [400, 404, 502, 503],
    postman: { expect: [200, 400, 404, 503], query: { session_id: "{{checkoutSessionId}}" } },
  },
  {
    method: "GET",
    path: "/payments/cancel",
    tag: "Payments",
    summary: "Stripe cancel redirect",
    description:
      "Stripe's `cancel_url`. Expires the Checkout Session at Stripe (so it can't be paid later) and marks the " +
      "payment CANCELLED. A payment that is already PAID → 409.",
    access: "public",
    schema: Payment.cancel,
    query: { paymentId: "0b5c6f1e-2d4a-4c8b-9e1f-3a7d5c2b8e40" },
    errors: [400, 404, 409],
    postman: { expect: [200, 400, 404], query: { paymentId: "{{paymentId}}" } },
  },
  {
    method: "POST",
    path: "/payments/webhook",
    tag: "Payments",
    summary: "Stripe webhook",
    description:
      "Called by Stripe. The raw body is verified against the `stripe-signature` header (bad signature → 400). " +
      "Each event id is stored with the change it causes, so a duplicate delivery is acknowledged and ignored. " +
      "Handles `checkout.session.completed`, `checkout.session.async_payment_succeeded`, " +
      "`checkout.session.async_payment_failed` and `checkout.session.expired`.",
    access: "public",
    body: { id: "evt_...", type: "checkout.session.completed", data: { object: { id: "cs_test_..." } } },
    errors: [400, 503],
    postman: { name: "Webhook without a valid signature → 400", expect: [400, 503] },
  },

  // ─────────────── Admin ───────────────
  {
    method: "GET",
    path: "/admin/dashboard-stats",
    tag: "Admin",
    summary: "Platform dashboard (Redis cached 60 s)",
    description:
      "Users by role/status, organizations by plan, projects, tasks, revenue (total and 30 days), payments.",
    access: ["ADMIN"],
  },
  {
    method: "GET",
    path: "/admin/dashboard-stats",
    tag: "Admin",
    summary: "403: a manager opens the admin dashboard",
    access: ["ADMIN"],
    status: 403,
    postman: { name: "403: Manager calls an admin route", token: "managerToken" },
  },
  {
    method: "GET",
    path: "/admin/users",
    tag: "Admin",
    summary: "List users",
    access: ["ADMIN"],
    schema: Admin.listUsers,
    query: {
      role: "MEMBER",
      status: "ACTIVE",
      search: "example.com",
      sortBy: "createdAt",
      sortOrder: "desc",
    },
  },
  {
    method: "PATCH",
    path: "/admin/users/:userId/role",
    tag: "Admin",
    summary: "Change a user's role",
    description:
      "Not your own role (400), not the last active admin (400), not a manager who owns organizations (409). " +
      "Audited with before/after.",
    access: ["ADMIN"],
    schema: Admin.updateRole,
    body: { role: "MANAGER" },
    errors: [400, 404, 409],
    postman: { vars: { userId: "inviteeId" } },
  },
  {
    method: "PATCH",
    path: "/admin/users/:userId/role",
    tag: "Admin",
    summary: "Change the role back",
    access: ["ADMIN"],
    schema: Admin.updateRole,
    body: { role: "MEMBER" },
    postman: { name: "Change the role back to MEMBER", vars: { userId: "inviteeId" } },
  },
  {
    method: "PATCH",
    path: "/admin/users/:userId/status",
    tag: "Admin",
    summary: "Suspend or reactivate a user",
    description:
      "Suspending deletes every refresh token, and the user's existing access tokens are refused on the next " +
      "request (403). Not your own status, not the last active admin. Audited with the reason.",
    access: ["ADMIN"],
    schema: Admin.updateStatus,
    body: { status: "SUSPENDED", reason: "Spam reports" },
    errors: [400, 404, 409],
    postman: { name: "Suspend a user", vars: { userId: "inviteeId" } },
  },
  {
    method: "GET",
    path: "/users/me",
    tag: "Admin",
    summary: "403: the suspended user's old token",
    access: "any",
    status: 403,
    postman: { name: "403: Suspended user's old token is refused", token: "inviteeToken" },
  },
  {
    method: "PATCH",
    path: "/admin/users/:userId/status",
    tag: "Admin",
    summary: "Reactivate a user",
    access: ["ADMIN"],
    schema: Admin.updateStatus,
    body: { status: "ACTIVE" },
    postman: { name: "Reactivate the user", vars: { userId: "inviteeId" } },
  },
  {
    method: "GET",
    path: "/admin/organizations",
    tag: "Admin",
    summary: "List organizations",
    description: "`plan` filters by the effective plan (an expired PRO is FREE).",
    access: ["ADMIN"],
    schema: Admin.listOrganizations,
    query: { plan: "FREE", search: "studio", page: "1", limit: "10" },
  },
  {
    method: "GET",
    path: "/admin/payments",
    tag: "Admin",
    summary: "List payments",
    description:
      "`meta.paidAmount` = revenue within the same filters. `to=2026-12-31` includes the whole day.",
    access: ["ADMIN"],
    schema: Admin.listPayments,
    query: { status: "PAID", from: "2026-12-01", to: "2026-12-31" },
  },
  {
    method: "GET",
    path: "/admin/audit-logs",
    tag: "Admin",
    summary: "Audit logs",
    description: "Every critical action with actor, before/after metadata, IP and user agent.",
    access: ["ADMIN"],
    schema: Admin.listAuditLogs,
    query: { action: "USER_STATUS_UPDATED", page: "1", limit: "20" },
  },

  // ─────────────── Cleanup (destructive, last in a Postman run) ───────────────
  {
    method: "POST",
    path: "/sprints/:sprintId/complete",
    tag: "Sprints",
    summary: "Complete a sprint",
    description:
      "ACTIVE → COMPLETED. Unfinished tasks move to the backlog (default) or to a PLANNED sprint of the same " +
      "project. Returns a summary.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Sprint.complete,
    body: { moveUnfinishedTo: "BACKLOG" },
    postman: { folder: "Cleanup" },
  },
  {
    method: "DELETE",
    path: "/comments/:commentId",
    tag: "Comments",
    summary: "Delete a comment",
    description: "Soft delete. The author, or the organization owner (moderation).",
    access: ["MANAGER", "MEMBER"],
    ownership: "author or organization owner",
    schema: Comment.remove,
    postman: { folder: "Cleanup" },
  },
  {
    method: "DELETE",
    path: "/attachments/:attachmentId",
    tag: "Attachments",
    summary: "Delete a file",
    description: "Soft delete + Cloudinary destroy. The uploader or the organization owner.",
    access: ["MANAGER", "MEMBER"],
    ownership: "uploader or organization owner",
    schema: Attachment.remove,
    postman: { folder: "Cleanup", expect: [200, 400, 404] },
  },
  {
    method: "DELETE",
    path: "/labels/:labelId",
    tag: "Labels",
    summary: "Delete a label",
    description: "Also removes it from every task.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Label.remove,
    postman: { folder: "Cleanup" },
  },
  {
    method: "DELETE",
    path: "/tasks/:taskId",
    tag: "Tasks",
    summary: "Delete a task",
    description: "Soft delete, with its subtasks. A member may delete only a TODO task they reported.",
    access: ["MANAGER", "MEMBER"],
    ownership: "manager; member: reporter of a TODO task",
    schema: Task.byId,
    postman: { folder: "Cleanup" },
  },
  {
    method: "DELETE",
    path: "/projects/:projectId/members/:userId",
    tag: "Projects",
    summary: "Remove a project member",
    description: "Their open tasks in the project are unassigned in the same transaction.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Project.removeMember,
    postman: { folder: "Cleanup", vars: { userId: "inviteeId" } },
  },
  {
    method: "PATCH",
    path: "/projects/:projectId/archive",
    tag: "Projects",
    summary: "Archive or unarchive a project",
    description: "Archived projects are read-only (writes → 409). Unarchiving re-checks the plan limit.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Project.archive,
    body: { archived: true },
    postman: { folder: "Cleanup" },
  },
  {
    method: "DELETE",
    path: "/projects/:projectId",
    tag: "Projects",
    summary: "Delete a project",
    description: "Soft delete, with its tasks.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Project.byId,
    postman: { folder: "Cleanup" },
  },
  {
    method: "DELETE",
    path: "/organizations/:orgId/members/:userId",
    tag: "Organizations",
    summary: "Remove an organization member",
    description:
      "One transaction: membership, their project memberships and their open task assignments in this " +
      "organization. The owner can't be removed.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Organization.removeMember,
    postman: { folder: "Cleanup", vars: { userId: "inviteeId" } },
  },
  {
    method: "POST",
    path: "/auth/logout",
    tag: "Auth",
    summary: "Logout",
    description: "Revokes the presented refresh token (body or cookie) and clears the cookie.",
    access: "any",
    schema: Auth.refreshToken,
    body: { refreshToken: "<refresh token>" },
    postman: {
      folder: "Cleanup",
      token: "inviteeToken",
      rawBody: JSON.stringify({ refreshToken: "{{inviteeRefreshToken}}" }, null, 2),
    },
  },
  {
    method: "DELETE",
    path: "/organizations/:orgId",
    tag: "Organizations",
    summary: "Delete an organization",
    description:
      "Soft delete: projects and tasks too, and pending invitations are revoked, in one transaction.",
    access: ["MANAGER"],
    ownership: ownerOnly,
    schema: Organization.byId,
    postman: { folder: "Cleanup" },
  },
];
