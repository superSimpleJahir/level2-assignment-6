// End-to-end smoke test against a running API (local or live). Every step prints ✅ / ❌ / ⏭️.
//
//   npm run test:e2e                                   # http://localhost:5000
//   BASE_URL=https://<app>.vercel.app npm run test:e2e # the live deployment
//   npm run test:e2e -- --record                       # also save real responses as docs examples
//   npm run test:e2e -- --rate-limit                   # also hit the login limiter (blocks logins for 15 min)
//
// It registers its own users and organization, so it can run against seeded data any number of times, but
// the auth routes allow 10 requests per 15 minutes per IP: wait 15 minutes between runs (locally you can
// instead clear the counters with `docker exec sprintdesk-redis redis-cli --scan --pattern 'rl:auth:*'`
// piped to `xargs redis-cli del`).
// Optional: E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (default: the seeded admin) and E2E_STRIPE_WEBHOOK_SECRET
// (the server's STRIPE_WEBHOOK_SECRET) to also send a signed webhook for a real checkout session.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import Stripe from "stripe";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:5000").replace(/\/$/, "");
const API = `${BASE_URL}/api/v1`;
const RECORD = process.argv.includes("--record");
const RATE_LIMIT = process.argv.includes("--rate-limit");
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@sprintdesk.com";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "Admin@12345";
const WEBHOOK_SECRET = process.env.E2E_STRIPE_WEBHOOK_SECRET;
const RUN = Date.now().toString(36);

// ─────────────── tiny client ───────────────

// biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field below
type Body = any;
type Res = { status: number; body: Body };
type CallOptions = {
  token?: string;
  params?: Record<string, string>;
  query?: Record<string, string | number | boolean>;
  body?: unknown;
  raw?: string | Buffer;
  form?: FormData;
  headers?: Record<string, string>;
  record?: boolean;
};

const examples: Record<string, { status: number; body: unknown }> = {};

// Tokens are replaced and long lists cut, so the recorded examples are short and contain no secrets.
const sanitize = (value: unknown, key = ""): unknown => {
  if (Array.isArray(value)) return value.slice(0, 3).map((v) => sanitize(v));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, k)]));
  }
  if (typeof value === "string") {
    if (key === "accessToken") return "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>";
    if (key === "refreshToken") return "<64-byte refresh token>";
    if (key === "inviteToken") return "<64-character invitation token>";
    if (key === "checkoutUrl") return "https://checkout.stripe.com/c/pay/cs_test_...";
  }
  return value;
};

const call = async (method: string, template: string, opts: CallOptions = {}): Promise<Res> => {
  const path = template.replace(/:(\w+)/g, (_, name: string) => {
    const value = opts.params?.[name];
    if (value === undefined) throw new Error(`missing param ${name} for ${template}`);
    return encodeURIComponent(value);
  });
  const qs = opts.query
    ? `?${new URLSearchParams(Object.entries(opts.query).map(([k, v]) => [k, String(v)])).toString()}`
    : "";
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let body: RequestInit["body"];
  if (opts.form) body = opts.form;
  else if (opts.raw !== undefined) body = opts.raw;
  else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const url = template === "/" ? `${BASE_URL}/${qs}` : `${API}${path}${qs}`;
  const res = await fetch(url, { method, headers, body, redirect: "manual" });
  const text = await res.text();
  let parsed: Body = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not JSON (redirects, HTML)
  }
  const key = `${method} ${template}`;
  if (RECORD && opts.record !== false && res.status < 300 && !examples[key]) {
    examples[key] = { status: res.status, body: sanitize(parsed) };
  }
  return { status: res.status, body: parsed };
};

// ─────────────── reporting ───────────────

let passed = 0;
let failed = 0;
let skipped = 0;
const failures: string[] = [];

const section = (title: string) => console.info(`\n── ${title} ──`);
const check = (label: string, ok: boolean, res?: Res) => {
  if (ok) {
    passed++;
    console.info(`  ✅ ${label}`);
  } else {
    failed++;
    failures.push(label);
    const detail = res ? ` → ${res.status} ${JSON.stringify(res.body).slice(0, 300)}` : "";
    console.info(`  ❌ ${label}${detail}`);
  }
};
const skip = (label: string, why: string) => {
  skipped++;
  console.info(`  ⏭️  ${label} (${why})`);
};
const expectStatus = (label: string, res: Res, ...statuses: number[]) => {
  check(`${label} → ${statuses.join("/")}`, statuses.includes(res.status), res);
  return res;
};

const email = (who: string) => `e2e.${who}.${RUN}@example.com`;
const PASSWORD = "E2eSecret123";

const register = async (who: string, role: "MANAGER" | "MEMBER") => {
  const res = await call("POST", "/auth/register", {
    body: { name: `E2E ${who}`, email: email(who), password: PASSWORD, role },
  });
  expectStatus(`register ${who} (${role})`, res, 201);
  return { id: res.body.data?.user?.id as string, token: res.body.data?.accessToken as string };
};

const login = async (address: string, password: string, record = true) =>
  call("POST", "/auth/login", { body: { email: address, password }, record });

// ─────────────── the run ───────────────

const main = async () => {
  console.info(`SprintDesk e2e → ${BASE_URL}${RECORD ? " (recording examples)" : ""}`);

  section("System");
  expectStatus("GET /", await call("GET", "/"), 200);
  const health = await call("GET", "/health");
  check("health → 200 with db up", health.status === 200 && health.body.data?.db === "up", health);
  const spec = await call("GET", "/docs/openapi.json", { record: false });
  check(
    "OpenAPI spec lists 78 operations",
    Object.values(spec.body?.paths ?? {}).reduce(
      (n: number, ops) => n + Object.keys(ops as object).length,
      0,
    ) === 78,
  );
  expectStatus("unknown route", await call("GET", "/nope"), 404);

  section("Auth & validation");
  const manager = await register("manager", "MANAGER");
  const memberA = await register("ava", "MEMBER");
  const memberB = await register("ben", "MEMBER");
  const outsider = await register("other-manager", "MANAGER");
  const adminLogin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  expectStatus("admin login", adminLogin, 200);
  const admin = {
    id: adminLogin.body.data?.user?.id as string,
    token: adminLogin.body.data?.accessToken as string,
  };

  const badEmail = await call("POST", "/auth/register", {
    body: { name: "Bad", email: "not-an-email", password: PASSWORD },
  });
  check(
    "invalid email → 400 with errors[]",
    badEmail.status === 400 && Array.isArray(badEmail.body.errors) && badEmail.body.errors.length > 0,
    badEmail,
  );
  expectStatus(
    "register as ADMIN",
    await call("POST", "/auth/register", {
      body: { name: "Root", email: email("root"), password: PASSWORD, role: "ADMIN" },
    }),
    400,
  );
  expectStatus(
    "register an existing email",
    await call("POST", "/auth/register", { body: { name: "Dup", email: email("ava"), password: PASSWORD } }),
    409,
  );
  expectStatus(
    "malformed JSON body",
    await call("POST", "/auth/login", {
      raw: '{"email": "x",',
      headers: { "content-type": "application/json" },
    }),
    400,
  );
  expectStatus("wrong password", await login(email("ava"), "Wrong12345", false), 401);
  expectStatus("no token", await call("GET", "/users/me"), 401);
  expectStatus("garbage token", await call("GET", "/users/me", { token: "abc.def.ghi" }), 401);
  expectStatus(
    "invalid UUID param",
    await call("GET", "/tasks/:taskId", { token: manager.token, params: { taskId: "123" } }),
    400,
  );
  expectStatus(
    "unknown body field",
    await call("PATCH", "/users/me", { token: memberA.token, body: { name: "Ava", role: "ADMIN" } }),
    400,
  );
  expectStatus("GET /users/me", await call("GET", "/users/me", { token: memberA.token }), 200);
  expectStatus(
    "PATCH /users/me",
    await call("PATCH", "/users/me", { token: memberA.token, body: { name: "E2E Ava" } }),
    200,
  );

  // Refresh rotation + reuse detection, on a throwaway session of member B.
  const bLogin = await login(email("ben"), PASSWORD, false);
  const firstRefresh = bLogin.body.data?.refreshToken as string;
  const rotated = await call("POST", "/auth/refresh-token", { body: { refreshToken: firstRefresh } });
  check(
    "refresh → new token pair",
    rotated.status === 200 && rotated.body.data?.refreshToken !== firstRefresh,
    rotated,
  );
  expectStatus(
    "replay the rotated refresh token",
    await call("POST", "/auth/refresh-token", { body: { refreshToken: firstRefresh } }),
    401,
  );
  expectStatus(
    "…which revoked the new one too (reuse detection)",
    await call("POST", "/auth/refresh-token", {
      body: { refreshToken: rotated.body.data?.refreshToken },
      record: false,
    }),
    401,
  );
  const pw = await call("PATCH", "/auth/change-password", {
    token: memberB.token,
    body: { currentPassword: PASSWORD, newPassword: `${PASSWORD}x` },
  });
  expectStatus("change password", pw, 200);
  memberB.token = pw.body.data?.accessToken ?? memberB.token;
  expectStatus(
    "logout",
    await call("POST", "/auth/logout", {
      token: memberB.token,
      body: { refreshToken: pw.body.data?.refreshToken },
    }),
    200,
  );
  expectStatus(
    "Google OAuth start redirects (or 503 without keys)",
    await call("GET", "/auth/google", { query: { role: "MEMBER" } }),
    302,
    503,
  );

  section("Organizations & invitations");
  const orgRes = await call("POST", "/organizations", {
    token: manager.token,
    body: { name: `E2E Studio ${RUN}` },
  });
  expectStatus("manager creates an organization", orgRes, 201);
  const orgId = orgRes.body.data?.id as string;
  expectStatus(
    "member creates an organization",
    await call("POST", "/organizations", { token: memberA.token, body: { name: "Nope" } }),
    403,
  );
  expectStatus(
    "admin creates an organization",
    await call("POST", "/organizations", { token: admin.token, body: { name: "Nope" } }),
    403,
  );
  const otherOrg = await call("POST", "/organizations", {
    token: outsider.token,
    body: { name: `E2E Other ${RUN}` },
  });
  const otherOrgId = otherOrg.body.data?.id as string;
  expectStatus(
    "list my organizations",
    await call("GET", "/organizations", { token: manager.token, query: { limit: 5 } }),
    200,
  );
  expectStatus(
    "update organization",
    await call("PATCH", "/organizations/:orgId", {
      token: manager.token,
      params: { orgId },
      body: { description: "E2E run" },
    }),
    200,
  );
  expectStatus(
    "another manager reads the org",
    await call("GET", "/organizations/:orgId", { token: outsider.token, params: { orgId } }),
    403,
  );

  const inviteA = await call("POST", "/organizations/:orgId/invitations", {
    token: manager.token,
    params: { orgId },
    body: { email: email("ava") },
  });
  expectStatus("invite member A", inviteA, 201);
  expectStatus(
    "duplicate pending invitation",
    await call("POST", "/organizations/:orgId/invitations", {
      token: manager.token,
      params: { orgId },
      body: { email: email("ava") },
    }),
    409,
  );
  expectStatus(
    "invite yourself",
    await call("POST", "/organizations/:orgId/invitations", {
      token: manager.token,
      params: { orgId },
      body: { email: email("manager") },
    }),
    400,
  );
  expectStatus("my invitations", await call("GET", "/invitations/my", { token: memberA.token }), 200);
  expectStatus(
    "accept with another account (email mismatch)",
    await call("POST", "/invitations/accept", {
      token: memberB.token,
      body: { token: inviteA.body.data?.inviteToken },
    }),
    403,
  );
  expectStatus(
    "member A accepts",
    await call("POST", "/invitations/accept", {
      token: memberA.token,
      body: { token: inviteA.body.data?.inviteToken },
    }),
    200,
  );
  expectStatus(
    "invite an existing member",
    await call("POST", "/organizations/:orgId/invitations", {
      token: manager.token,
      params: { orgId },
      body: { email: email("ava") },
    }),
    409,
  );

  const inviteB1 = await call("POST", "/organizations/:orgId/invitations", {
    token: manager.token,
    params: { orgId },
    body: { email: email("ben") },
    record: false,
  });
  expectStatus(
    "revoke an invitation",
    await call("DELETE", "/invitations/:invitationId", {
      token: manager.token,
      params: { invitationId: inviteB1.body.data?.invitation?.id },
    }),
    200,
  );
  expectStatus(
    "accept a revoked invitation",
    await call("POST", "/invitations/accept", {
      token: memberB.token,
      body: { token: inviteB1.body.data?.inviteToken },
    }),
    400,
  );
  const inviteB2 = await call("POST", "/organizations/:orgId/invitations", {
    token: manager.token,
    params: { orgId },
    body: { email: email("ben") },
    record: false,
  });
  expectStatus(
    "member B accepts a new invitation",
    await call("POST", "/invitations/accept", {
      token: memberB.token,
      body: { token: inviteB2.body.data?.inviteToken },
    }),
    200,
  );
  expectStatus(
    "list org invitations",
    await call("GET", "/organizations/:orgId/invitations", {
      token: manager.token,
      params: { orgId },
      query: { status: "ACCEPTED" },
    }),
    200,
  );
  expectStatus(
    "list org members",
    await call("GET", "/organizations/:orgId/members", { token: memberA.token, params: { orgId } }),
    200,
  );

  // FREE = 5 seats including the owner and pending invitations: owner + A + B + 2 pending = 5.
  for (const who of ["seat4", "seat5"]) {
    await call("POST", "/organizations/:orgId/invitations", {
      token: manager.token,
      params: { orgId },
      body: { email: email(who) },
      record: false,
    });
  }
  const sixth = await call("POST", "/organizations/:orgId/invitations", {
    token: manager.token,
    params: { orgId },
    body: { email: email("seat6") },
  });
  check(
    "6th seat on FREE → 403 PLAN_LIMIT_REACHED",
    sixth.status === 403 && sixth.body.code === "PLAN_LIMIT_REACHED",
    sixth,
  );

  section("Projects, labels & sprints");
  const projRes = await call("POST", "/organizations/:orgId/projects", {
    token: manager.token,
    params: { orgId },
    body: { name: "E2E Website", key: "WEB", dueDate: "2027-03-31" },
  });
  expectStatus("create project", projRes, 201);
  const projectId = projRes.body.data?.id as string;
  expectStatus(
    "duplicate project key",
    await call("POST", "/organizations/:orgId/projects", {
      token: manager.token,
      params: { orgId },
      body: { name: "Dup", key: "web" },
    }),
    409,
  );
  expectStatus(
    "member creates a project",
    await call("POST", "/organizations/:orgId/projects", {
      token: memberA.token,
      params: { orgId },
      body: { name: "No", key: "NO" },
    }),
    403,
  );
  const p2 = await call("POST", "/organizations/:orgId/projects", {
    token: manager.token,
    params: { orgId },
    body: { name: "E2E Mobile", key: "MOB" },
    record: false,
  });
  const p3 = await call("POST", "/organizations/:orgId/projects", {
    token: manager.token,
    params: { orgId },
    body: { name: "E2E Archive", key: "ARC" },
    record: false,
  });
  const fourth = await call("POST", "/organizations/:orgId/projects", {
    token: manager.token,
    params: { orgId },
    body: { name: "Fourth", key: "FOUR" },
  });
  check(
    "4th active project on FREE → 403 PLAN_LIMIT_REACHED",
    fourth.status === 403 && fourth.body.code === "PLAN_LIMIT_REACHED",
    fourth,
  );

  expectStatus(
    "add members A and B",
    await call("POST", "/projects/:projectId/members", {
      token: manager.token,
      params: { projectId },
      body: { userIds: [memberA.id, memberB.id] },
    }),
    201,
  );
  expectStatus(
    "add a user outside the org",
    await call("POST", "/projects/:projectId/members", {
      token: manager.token,
      params: { projectId },
      body: { userIds: [outsider.id] },
      record: false,
    }),
    400,
  );
  expectStatus(
    "list projects",
    await call("GET", "/organizations/:orgId/projects", {
      token: manager.token,
      params: { orgId },
      query: { search: "e2e", sortBy: "name", sortOrder: "asc" },
    }),
    200,
  );
  expectStatus(
    "project details (member)",
    await call("GET", "/projects/:projectId", { token: memberA.token, params: { projectId } }),
    200,
  );
  expectStatus(
    "project details (admin, read-only)",
    await call("GET", "/projects/:projectId", { token: admin.token, params: { projectId }, record: false }),
    200,
  );
  expectStatus(
    "another org's manager reads the project",
    await call("GET", "/projects/:projectId", { token: outsider.token, params: { projectId } }),
    403,
  );
  expectStatus(
    "update project",
    await call("PATCH", "/projects/:projectId", {
      token: manager.token,
      params: { projectId },
      body: { description: "E2E project" },
    }),
    200,
  );

  const label = await call("POST", "/projects/:projectId/labels", {
    token: manager.token,
    params: { projectId },
    body: { name: "frontend", color: "#3b82f6" },
  });
  expectStatus("create label", label, 201);
  const labelId = label.body.data?.id as string;
  expectStatus(
    "duplicate label name (case-insensitive)",
    await call("POST", "/projects/:projectId/labels", {
      token: manager.token,
      params: { projectId },
      body: { name: "Frontend", color: "#000000" },
    }),
    409,
  );
  expectStatus(
    "list labels",
    await call("GET", "/projects/:projectId/labels", { token: memberA.token, params: { projectId } }),
    200,
  );

  expectStatus(
    "sprint endDate before startDate",
    await call("POST", "/projects/:projectId/sprints", {
      token: manager.token,
      params: { projectId },
      body: { name: "Bad", startDate: "2026-12-20", endDate: "2026-12-10" },
    }),
    400,
  );
  const s1 = await call("POST", "/projects/:projectId/sprints", {
    token: manager.token,
    params: { projectId },
    body: { name: "Sprint 1", goal: "Ship it", startDate: "2026-12-16", endDate: "2026-12-30" },
  });
  expectStatus("create sprint 1", s1, 201);
  const sprintId = s1.body.data?.id as string;
  const s2 = await call("POST", "/projects/:projectId/sprints", {
    token: manager.token,
    params: { projectId },
    body: { name: "Sprint 2", startDate: "2026-12-31", endDate: "2027-01-14" },
    record: false,
  });
  expectStatus(
    "update sprint",
    await call("PATCH", "/sprints/:sprintId", {
      token: manager.token,
      params: { sprintId },
      body: { goal: "Ship the landing page" },
    }),
    200,
  );
  expectStatus(
    "start sprint 1",
    await call("POST", "/sprints/:sprintId/start", { token: manager.token, params: { sprintId } }),
    200,
  );
  expectStatus(
    "start sprint 2 while 1 is active",
    await call("POST", "/sprints/:sprintId/start", {
      token: manager.token,
      params: { sprintId: s2.body.data?.id },
    }),
    409,
  );
  expectStatus(
    "list sprints",
    await call("GET", "/projects/:projectId/sprints", { token: memberA.token, params: { projectId } }),
    200,
  );

  section("Tasks & the state machine");
  const t1 = await call("POST", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    body: {
      title: "Build the hero section",
      priority: "HIGH",
      assigneeId: memberA.id,
      sprintId,
      labelIds: [labelId],
      estimate: 5,
      dueDate: "2026-12-24",
    },
  });
  expectStatus("create task assigned to A", t1, 201);
  const taskId = t1.body.data?.id as string;
  expectStatus(
    "member assigns a new task to someone else",
    await call("POST", "/projects/:projectId/tasks", {
      token: memberA.token,
      params: { projectId },
      body: { title: "x", assigneeId: memberB.id },
      record: false,
    }),
    403,
  );
  expectStatus(
    "admin creates a task (read-only)",
    await call("POST", "/projects/:projectId/tasks", {
      token: admin.token,
      params: { projectId },
      body: { title: "x" },
      record: false,
    }),
    403,
  );
  expectStatus(
    "assignee is not a project member",
    await call("POST", "/projects/:projectId/tasks", {
      token: manager.token,
      params: { projectId },
      body: { title: "x", assigneeId: outsider.id },
      record: false,
    }),
    400,
  );

  const parallel = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      call("POST", "/projects/:projectId/tasks", {
        token: memberA.token,
        params: { projectId },
        body: { title: `Parallel ${i + 1}` },
        record: false,
      }),
    ),
  );
  const numbers = parallel.map((r) => r.body.data?.number);
  check(
    `5 parallel creates → distinct numbers (${numbers.join(", ")})`,
    parallel.every((r) => r.status === 201) && new Set(numbers).size === 5,
  );

  const sub = await call("POST", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    body: { title: "Export assets", parentId: taskId },
    record: false,
  });
  expectStatus("create subtask", sub, 201);
  const subtaskId = sub.body.data?.id as string;
  expectStatus(
    "subtask of a subtask",
    await call("POST", "/projects/:projectId/tasks", {
      token: manager.token,
      params: { projectId },
      body: { title: "x", parentId: subtaskId },
      record: false,
    }),
    400,
  );
  expectStatus(
    "parent from another project",
    await call("POST", "/projects/:projectId/tasks", {
      token: manager.token,
      params: { projectId: p2.body.data?.id },
      body: { title: "x", parentId: taskId },
      record: false,
    }),
    400,
  );

  const list = await call("GET", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    query: { status: "TODO", priority: "HIGH,MEDIUM", sortBy: "createdAt", sortOrder: "asc", limit: 2 },
  });
  check(
    "list with filters + pagination (limit 2)",
    list.status === 200 && list.body.data?.length <= 2 && list.body.meta?.total >= 2,
    list,
  );
  const byKey = await call("GET", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    query: { search: `WEB-${t1.body.data?.number}` },
    record: false,
  });
  check("search by task key", byKey.body.data?.[0]?.id === taskId, byKey);
  const clamped = await call("GET", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    query: { limit: 1000 },
    record: false,
  });
  check("limit=1000 is clamped to 100", clamped.body.meta?.limit === 100, clamped);
  expectStatus(
    "kanban board",
    await call("GET", "/projects/:projectId/board", { token: memberA.token, params: { projectId } }),
    200,
  );
  expectStatus("my assigned tasks", await call("GET", "/tasks/my-assigned", { token: memberA.token }), 200);
  expectStatus(
    "task details",
    await call("GET", "/tasks/:taskId", { token: memberA.token, params: { taskId } }),
    200,
  );
  expectStatus(
    "assignee edits the task",
    await call("PATCH", "/tasks/:taskId", {
      token: memberA.token,
      params: { taskId },
      body: { estimate: 8 },
    }),
    200,
  );
  expectStatus(
    "member B edits A's task",
    await call("PATCH", "/tasks/:taskId", {
      token: memberB.token,
      params: { taskId },
      body: { estimate: 1 },
      record: false,
    }),
    403,
  );

  const status = (token: string, s: string, id = taskId, record = true) =>
    call("PATCH", "/tasks/:taskId/status", { token, params: { taskId: id }, body: { status: s }, record });
  expectStatus("member B moves A's task", await status(memberB.token, "IN_PROGRESS", taskId, false), 403);
  const invalid = await status(manager.token, "DONE", taskId, false);
  check(
    "TODO → DONE → 409 with the allowed list",
    invalid.status === 409 && invalid.body.errors?.length >= 1,
    invalid,
  );
  expectStatus("A: TODO → IN_PROGRESS", await status(memberA.token, "IN_PROGRESS"), 200);
  expectStatus("A: IN_PROGRESS → IN_REVIEW", await status(memberA.token, "IN_REVIEW", taskId, false), 200);
  expectStatus(
    "A approves own task (IN_REVIEW → DONE)",
    await status(memberA.token, "DONE", taskId, false),
    403,
  );
  expectStatus("manager: DONE with an open subtask", await status(manager.token, "DONE", taskId, false), 409);
  expectStatus(
    "manager cancels the subtask",
    await status(manager.token, "CANCELLED", subtaskId, false),
    200,
  );
  expectStatus("manager: IN_REVIEW → DONE", await status(manager.token, "DONE", taskId, false), 200);

  const t2 = await call("POST", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    body: { title: "Write the copy", sprintId },
    record: false,
  });
  const t2Id = t2.body.data?.id as string;
  expectStatus(
    "TODO → IN_PROGRESS without an assignee",
    await status(manager.token, "IN_PROGRESS", t2Id, false),
    409,
  );
  expectStatus(
    "assign task to B",
    await call("PATCH", "/tasks/:taskId/assign", {
      token: manager.token,
      params: { taskId: t2Id },
      body: { assigneeId: memberB.id },
    }),
    200,
  );
  expectStatus(
    "move task to the backlog",
    await call("PATCH", "/tasks/:taskId/move", {
      token: manager.token,
      params: { taskId: t2Id },
      body: { sprintId: null },
    }),
    200,
  );
  expectStatus(
    "assignee reorders (position only)",
    await call("PATCH", "/tasks/:taskId/move", {
      token: memberB.token,
      params: { taskId: t2Id },
      body: { position: 500 },
      record: false,
    }),
    200,
  );
  expectStatus(
    "assignee moves it to a sprint",
    await call("PATCH", "/tasks/:taskId/move", {
      token: memberB.token,
      params: { taskId: t2Id },
      body: { sprintId },
      record: false,
    }),
    403,
  );
  const activity = await call("GET", "/tasks/:taskId/activity", { token: memberA.token, params: { taskId } });
  check(
    "activity timeline has the status changes",
    activity.status === 200 && activity.body.data?.some((a: Body) => a.action === "TASK_STATUS_CHANGED"),
    activity,
  );

  section("Comments, attachments & notifications");
  const comment = await call("POST", "/tasks/:taskId/comments", {
    token: manager.token,
    params: { taskId },
    body: { body: "Great work!", mentionedUserIds: [memberA.id] },
  });
  expectStatus("comment with a mention", comment, 201);
  const commentId = comment.body.data?.id as string;
  expectStatus(
    "list comments",
    await call("GET", "/tasks/:taskId/comments", { token: memberA.token, params: { taskId } }),
    200,
  );
  expectStatus(
    "author edits the comment",
    await call("PATCH", "/comments/:commentId", {
      token: manager.token,
      params: { commentId },
      body: { body: "Great work, thanks!" },
    }),
    200,
  );
  expectStatus(
    "someone else edits it",
    await call("PATCH", "/comments/:commentId", {
      token: memberA.token,
      params: { commentId },
      body: { body: "x" },
      record: false,
    }),
    403,
  );

  const exe = new FormData();
  exe.append("file", new Blob([Buffer.from("MZ")], { type: "application/x-msdownload" }), "virus.exe");
  expectStatus(
    "upload a disallowed file type",
    await call("POST", "/tasks/:taskId/attachments", { token: memberA.token, params: { taskId }, form: exe }),
    400,
    503,
  );
  const png = new FormData();
  png.append(
    "file",
    new Blob(
      [
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "base64",
        ),
      ],
      { type: "image/png" },
    ),
    "dot.png",
  );
  const upload = await call("POST", "/tasks/:taskId/attachments", {
    token: memberA.token,
    params: { taskId },
    form: png,
  });
  if (upload.status === 503) skip("upload a PNG to Cloudinary", "Cloudinary is not configured");
  else expectStatus("upload a PNG to Cloudinary", upload, 201);
  expectStatus(
    "list attachments",
    await call("GET", "/tasks/:taskId/attachments", { token: memberA.token, params: { taskId } }),
    200,
  );
  if (upload.status === 201) {
    expectStatus(
      "delete the attachment",
      await call("DELETE", "/attachments/:attachmentId", {
        token: memberA.token,
        params: { attachmentId: upload.body.data?.id },
      }),
      200,
    );
  }

  const notes = await call("GET", "/notifications", { token: memberA.token, query: { unread: "true" } });
  check(
    "A got TASK_ASSIGNED and COMMENT_MENTION notifications",
    notes.status === 200 &&
      ["TASK_ASSIGNED", "COMMENT_MENTION"].every((t) => notes.body.data?.some((n: Body) => n.type === t)) &&
      notes.body.meta?.unreadCount > 0,
    notes,
  );
  expectStatus(
    "mark one as read",
    await call("PATCH", "/notifications/:notificationId/read", {
      token: memberA.token,
      params: { notificationId: notes.body.data?.[0]?.id },
    }),
    200,
  );
  expectStatus(
    "someone else's notification",
    await call("PATCH", "/notifications/:notificationId/read", {
      token: memberB.token,
      params: { notificationId: notes.body.data?.[1]?.id },
      record: false,
    }),
    404,
    403,
  );
  expectStatus(
    "mark all as read",
    await call("PATCH", "/notifications/read-all", { token: memberA.token }),
    200,
  );

  section("Search & analytics");
  const search = await call("GET", "/organizations/:orgId/search", {
    token: memberA.token,
    params: { orgId },
    query: { q: "hero" },
  });
  check("member searches the org", search.status === 200 && search.body.data?.tasks?.total >= 1, search);
  const pa1 = await call("GET", "/projects/:projectId/analytics", {
    token: manager.token,
    params: { projectId },
  });
  const pa2 = await call("GET", "/projects/:projectId/analytics", {
    token: memberA.token,
    params: { projectId },
    record: false,
  });
  check(
    "project analytics: miss then cache hit",
    pa1.status === 200 && pa1.body.meta?.cached === false && pa2.body.meta?.cached === true,
    pa2,
  );
  const oa = await call("GET", "/organizations/:orgId/analytics", {
    token: manager.token,
    params: { orgId },
  });
  check("org analytics (owner)", oa.status === 200 && oa.body.data?.tasks?.total >= 1, oa);
  expectStatus(
    "org analytics as a member",
    await call("GET", "/organizations/:orgId/analytics", { token: memberA.token, params: { orgId } }),
    403,
  );
  expectStatus(
    "org analytics as admin",
    await call("GET", "/organizations/:orgId/analytics", {
      token: admin.token,
      params: { orgId },
      record: false,
    }),
    200,
  );

  section("Archive & read-only");
  const p3Id = p3.body.data?.id as string;
  expectStatus(
    "archive a project",
    await call("PATCH", "/projects/:projectId/archive", {
      token: manager.token,
      params: { projectId: p3Id },
      body: { archived: true },
    }),
    200,
  );
  expectStatus(
    "create a task in an archived project",
    await call("POST", "/projects/:projectId/tasks", {
      token: manager.token,
      params: { projectId: p3Id },
      body: { title: "x" },
      record: false,
    }),
    409,
  );

  section("Payments");
  const plans = await call("GET", "/payments/plans");
  check(
    "plan catalog: 3 months = 2565 cents",
    plans.body.data?.plans?.[1]?.durations?.find((d: Body) => d.months === 3)?.amount === 2565,
    plans,
  );
  expectStatus(
    "checkout with a client-side amount",
    await call("POST", "/payments/checkout", {
      token: manager.token,
      body: { organizationId: orgId, months: 3, amount: 1 },
    }),
    400,
  );
  expectStatus(
    "checkout with 2 months",
    await call("POST", "/payments/checkout", {
      token: manager.token,
      body: { organizationId: orgId, months: 2 },
    }),
    400,
  );
  expectStatus(
    "member starts a checkout",
    await call("POST", "/payments/checkout", {
      token: memberA.token,
      body: { organizationId: orgId, months: 1 },
    }),
    403,
  );
  const checkout = await call("POST", "/payments/checkout", {
    token: manager.token,
    body: { organizationId: orgId, months: 3 },
  });
  if (checkout.status === 503) {
    skip("checkout + cancel + webhook with a real session", "Stripe is not configured on this server");
    expectStatus(
      "checkout for an org you don't own",
      await call("POST", "/payments/checkout", {
        token: manager.token,
        body: { organizationId: otherOrgId, months: 1 },
      }),
      403,
      503,
    );
  } else {
    check(
      "checkout → 201 with a Stripe URL and a PENDING payment",
      checkout.status === 201 &&
        String(checkout.body.data?.checkoutUrl).startsWith("https://checkout.stripe.com") &&
        checkout.body.data?.amount === 2565,
      checkout,
    );
    const paymentId = checkout.body.data?.paymentId as string;
    expectStatus(
      "checkout for an org you don't own",
      await call("POST", "/payments/checkout", {
        token: manager.token,
        body: { organizationId: otherOrgId, months: 1 },
      }),
      403,
    );
    const pending = await call("GET", "/payments/:paymentId", {
      token: manager.token,
      params: { paymentId },
    });
    check("payment status is PENDING", pending.body.data?.status === "PENDING", pending);
    expectStatus(
      "another manager reads the payment",
      await call("GET", "/payments/:paymentId", { token: outsider.token, params: { paymentId } }),
      403,
    );
    expectStatus(
      "admin reads the payment",
      await call("GET", "/payments/:paymentId", { token: admin.token, params: { paymentId }, record: false }),
      200,
    );
    const success = await call("GET", "/payments/success", {
      query: { session_id: checkout.body.data?.sessionId },
    });
    check(
      "success URL before paying → still PENDING",
      success.status === 200 && success.body.data?.payment?.status === "PENDING",
      success,
    );
    const cancelled = await call("GET", "/payments/cancel", { query: { paymentId } });
    check("cancel URL → CANCELLED", cancelled.body.data?.payment?.status === "CANCELLED", cancelled);
    expectStatus("my payments", await call("GET", "/payments/my", { token: manager.token }), 200);

    if (WEBHOOK_SECRET) {
      const second = await call("POST", "/payments/checkout", {
        token: manager.token,
        body: { organizationId: orgId, months: 1 },
        record: false,
      });
      const event = {
        id: `evt_e2e_${RUN}`,
        object: "event",
        type: "checkout.session.completed",
        data: {
          object: {
            object: "checkout.session",
            id: second.body.data?.sessionId,
            client_reference_id: second.body.data?.paymentId,
            payment_status: "paid",
            status: "complete",
            amount_total: second.body.data?.amount,
            currency: "usd",
            payment_intent: `pi_e2e_${RUN}`,
          },
        },
      };
      const payload = JSON.stringify(event);
      const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
      const send = () =>
        call("POST", "/payments/webhook", {
          raw: payload,
          headers: { "content-type": "application/json", "stripe-signature": signature },
        });
      const first = await send();
      check(
        "signed webhook → org upgraded",
        first.status === 200 && first.body.data?.outcome === "upgraded",
        first,
      );
      const dup = await send();
      check(
        "same event again → ignored as duplicate",
        dup.status === 200 && dup.body.data?.duplicate === true,
        dup,
      );
      const org = await call("GET", "/organizations/:orgId", {
        token: manager.token,
        params: { orgId },
        record: false,
      });
      check("organization is now PRO", org.body.data?.plan === "PRO", org);
    } else {
      skip("signed webhook → PAID → PRO", "set E2E_STRIPE_WEBHOOK_SECRET to the server's webhook secret");
    }
  }
  expectStatus(
    "webhook with a forged signature",
    await call("POST", "/payments/webhook", {
      raw: '{"id":"evt_forged"}',
      headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=forged" },
    }),
    400,
    503,
  );

  section("Admin");
  expectStatus(
    "manager calls an admin route",
    await call("GET", "/admin/users", { token: manager.token }),
    403,
  );
  const stats1 = await call("GET", "/admin/dashboard-stats", { token: admin.token });
  const stats2 = await call("GET", "/admin/dashboard-stats", { token: admin.token, record: false });
  check(
    "dashboard stats, second call cached",
    stats1.status === 200 && stats2.body.meta?.cached === true,
    stats2,
  );
  const users = await call("GET", "/admin/users", {
    token: admin.token,
    query: { search: `e2e.ava.${RUN}`, role: "MEMBER" },
  });
  check("admin finds member A", users.body.data?.[0]?.id === memberA.id, users);
  expectStatus(
    "admin changes own role",
    await call("PATCH", "/admin/users/:userId/role", {
      token: admin.token,
      params: { userId: admin.id },
      body: { role: "MEMBER" },
    }),
    400,
  );
  expectStatus(
    "admin suspends self",
    await call("PATCH", "/admin/users/:userId/status", {
      token: admin.token,
      params: { userId: admin.id },
      body: { status: "SUSPENDED" },
    }),
    400,
  );
  expectStatus(
    "demote a manager who owns an organization",
    await call("PATCH", "/admin/users/:userId/role", {
      token: admin.token,
      params: { userId: manager.id },
      body: { role: "MEMBER" },
    }),
    409,
  );
  expectStatus(
    "promote member B to MANAGER",
    await call("PATCH", "/admin/users/:userId/role", {
      token: admin.token,
      params: { userId: memberB.id },
      body: { role: "MANAGER" },
    }),
    200,
  );
  expectStatus(
    "…and back to MEMBER",
    await call("PATCH", "/admin/users/:userId/role", {
      token: admin.token,
      params: { userId: memberB.id },
      body: { role: "MEMBER" },
      record: false,
    }),
    200,
  );
  expectStatus(
    "suspend member A",
    await call("PATCH", "/admin/users/:userId/status", {
      token: admin.token,
      params: { userId: memberA.id },
      body: { status: "SUSPENDED", reason: "E2E test" },
    }),
    200,
  );
  expectStatus(
    "A's existing token is refused at once",
    await call("GET", "/users/me", { token: memberA.token, record: false }),
    403,
  );
  expectStatus("A can't log in", await login(email("ava"), PASSWORD, false), 403);
  expectStatus(
    "reactivate member A",
    await call("PATCH", "/admin/users/:userId/status", {
      token: admin.token,
      params: { userId: memberA.id },
      body: { status: "ACTIVE" },
      record: false,
    }),
    200,
  );
  expectStatus("A can log in again", await login(email("ava"), PASSWORD, false), 200);
  expectStatus(
    "admin lists organizations",
    await call("GET", "/admin/organizations", { token: admin.token, query: { search: RUN } }),
    200,
  );
  expectStatus(
    "admin lists payments",
    await call("GET", "/admin/payments", { token: admin.token, query: { from: "2026-01-01" } }),
    200,
  );
  const audit = await call("GET", "/admin/audit-logs", {
    token: admin.token,
    query: { entityId: memberA.id, action: "USER_STATUS_UPDATED" },
  });
  check(
    "audit log has both status changes of A",
    audit.status === 200 && audit.body.meta?.total === 2,
    audit,
  );
  const orgAudit = await call("GET", "/admin/audit-logs", {
    token: admin.token,
    query: { organizationId: orgId, limit: 100 },
    record: false,
  });
  const actions = new Set((orgAudit.body.data ?? []).map((a: Body) => a.action));
  const expected = [
    "ORG_CREATED",
    "MEMBER_INVITED",
    "INVITATION_ACCEPTED",
    "PROJECT_CREATED",
    "SPRINT_STARTED",
    "TASK_CREATED",
    "TASK_STATUS_CHANGED",
    "TASK_ASSIGNED",
  ];
  check(
    `audit log has ${expected.length} key org actions`,
    expected.every((a) => actions.has(a)),
    orgAudit,
  );

  section("Sprint complete & soft deletes");
  await call("POST", "/projects/:projectId/tasks", {
    token: manager.token,
    params: { projectId },
    body: { title: "Polish", sprintId },
    record: false,
  });
  const complete = await call("POST", "/sprints/:sprintId/complete", {
    token: manager.token,
    params: { sprintId },
    body: { moveUnfinishedTo: "BACKLOG" },
  });
  check(
    "complete sprint → unfinished tasks moved to the backlog",
    complete.status === 200 && complete.body.data?.summary?.moved >= 1,
    complete,
  );
  expectStatus(
    "member deletes a task they didn't report",
    await call("DELETE", "/tasks/:taskId", { token: memberA.token, params: { taskId: t2Id }, record: false }),
    403,
  );
  expectStatus(
    "delete comment",
    await call("DELETE", "/comments/:commentId", { token: manager.token, params: { commentId } }),
    200,
  );
  expectStatus(
    "delete label",
    await call("DELETE", "/labels/:labelId", { token: manager.token, params: { labelId } }),
    200,
  );
  expectStatus(
    "delete task",
    await call("DELETE", "/tasks/:taskId", { token: manager.token, params: { taskId: t2Id } }),
    200,
  );
  expectStatus(
    "deleted task",
    await call("GET", "/tasks/:taskId", { token: manager.token, params: { taskId: t2Id }, record: false }),
    404,
  );
  expectStatus(
    "remove B from the project",
    await call("DELETE", "/projects/:projectId/members/:userId", {
      token: manager.token,
      params: { projectId, userId: memberB.id },
    }),
    200,
  );
  expectStatus(
    "delete project 2",
    await call("DELETE", "/projects/:projectId", {
      token: manager.token,
      params: { projectId: p2.body.data?.id },
    }),
    200,
  );
  expectStatus(
    "deleted project",
    await call("GET", "/projects/:projectId", {
      token: manager.token,
      params: { projectId: p2.body.data?.id },
      record: false,
    }),
    404,
  );
  expectStatus(
    "remove B from the organization",
    await call("DELETE", "/organizations/:orgId/members/:userId", {
      token: manager.token,
      params: { orgId, userId: memberB.id },
    }),
    200,
  );
  expectStatus(
    "delete the other organization",
    await call("DELETE", "/organizations/:orgId", { token: outsider.token, params: { orgId: otherOrgId } }),
    200,
  );
  expectStatus(
    "checkout for a deleted organization",
    await call("POST", "/payments/checkout", {
      token: outsider.token,
      body: { organizationId: otherOrgId, months: 1 },
      record: false,
    }),
    404,
    503,
  );
  expectStatus(
    "delete the e2e organization",
    await call("DELETE", "/organizations/:orgId", { token: manager.token, params: { orgId }, record: false }),
    200,
  );
  expectStatus(
    "deleted organization",
    await call("GET", "/organizations/:orgId", { token: manager.token, params: { orgId }, record: false }),
    404,
  );

  if (RATE_LIMIT) {
    section("Rate limit");
    const attempts = await Promise.all(
      Array.from({ length: 12 }, () => login(email("nobody"), "Wrong12345", false)),
    );
    check(
      "12 quick logins → at least one 429",
      attempts.some((r) => r.status === 429),
    );
  }

  if (RECORD) {
    const file = join(import.meta.dirname, "..", "src", "docs", "examples.json");
    const sorted = Object.fromEntries(Object.entries(examples).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
    console.info(`\n📝 Recorded ${Object.keys(sorted).length} response examples → src/docs/examples.json`);
  }

  console.info(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (failed) {
    console.info(`Failed:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    process.exit(1);
  }
};

main().catch((err) => {
  console.error("e2e crashed:", err);
  process.exit(1);
});
