# 📋 SprintDesk API

**SprintDesk** is a multi-tenant **project management SaaS** backend. Organizations create projects, plan sprints,
track tasks on a kanban board, collaborate with comments and attachments, and upgrade from the FREE plan to a paid
**PRO plan through Stripe**.

> Backend-only REST API (no frontend). It is demonstrated through Postman and Swagger.

| | Link |
|---|------|
| 🌐 Live API | https://sprintdesk-api.vercel.app |
| 📚 Swagger UI | https://sprintdesk-api.vercel.app/api/v1/docs |
| 📮 Postman docs | https://documenter.getpostman.com/view/36806886/2sBYPy2XNM |
| 🎬 Video walkthrough | 🚧 added before submission |
| 💻 Repository | https://github.com/superSimpleJahir/level2-assignment-6 |

---

## ✨ Features

- **Auth:** email/password, Google OAuth 2.0 (GCP), JWT access tokens + rotating refresh tokens
- **3 roles, strictly enforced:** `ADMIN` (platform), `MANAGER` (workspace owner), `MEMBER` (team member),
  plus tenant ownership checks on every resource
- **Multi-tenancy:** organizations, email invitations, plan-based seat and project limits
- **Work management:** projects with keys (`WEB-12`), sprints (plan → start → complete), tasks and subtasks,
  labels, a kanban board and a strict task status state machine
- **Collaboration:** comments with mentions, Cloudinary attachments, in-app notifications
- **Payments:** Stripe Checkout (test mode), a signed and idempotent webhook, server-side success verification
- **Admin:** user management (role / suspend), dashboard statistics, organizations, payments and audit logs
- **Docs & tests:** Swagger UI generated from the Zod schemas, a runnable Postman collection, an end-to-end test script
- **Quality:** Zod validation, one response format, soft deletes, audit logs, Redis caching, rate limiting

## 🧰 Tech Stack

| Area | Technology |
|------|------------|
| Runtime / language | Node.js 22+, TypeScript (strict) |
| Framework | Express 5 |
| Database | PostgreSQL 16 + Prisma ORM |
| Validation | Zod |
| Auth | JWT (`jsonwebtoken`), `bcryptjs`, Google OAuth (`google-auth-library`) |
| Cache / rate limit | Redis (`ioredis`), `express-rate-limit` + `rate-limit-redis` |
| Files / email / payments | Multer + Cloudinary, Nodemailer, Stripe |
| Security | `helmet`, CORS allowlist, rate limiting |
| Tooling | Biome (lint + format), tsup (build), tsx (dev) |
| Deployment | Vercel (serverless), Neon (Postgres), Upstash (Redis) |

## 🗂️ Project Structure

```text
src/
├── server.ts            # local: app.listen(); Vercel: default export of the app
├── app.ts               # middlewares, routes, 404 and the global error handler
├── config/env.ts        # Zod-validated environment (fails fast)
├── lib/                 # prisma, redis, stripe, cloudinary, Google OAuth client, mailer
├── middlewares/         # auth (JWT + roles), error handler, validation, rate limiting, uploads, 404
├── constants/           # task status state machine
├── utils/               # errors, responses, pagination, tokens, cache, audit, notifications, access checks, plans
├── routes/index.ts      # mounts every module under /api/v1
├── docs/                # endpoint registry → OpenAPI spec + Swagger UI, recorded response examples
└── modules/<name>/      # <name>.routes | controller | service | validation .ts
scripts/
├── e2e.ts               # end-to-end test against a running API (local or live)
└── generate-postman.ts  # builds the Postman collection + environment in docs/
prisma/
├── schema.prisma        # 17 models, enums, relations and indexes
├── migrations/          # includes a hand-written SQL migration (partial unique indexes + CHECKs)
└── seed.ts              # demo data
```

Request flow: **route → auth → Zod validation → controller → service → Prisma**. Errors from any layer end in
one global error handler.

## 🧬 Database (ERD)

17 models in PostgreSQL. Users, organizations, projects, tasks, comments and attachments are soft deleted
(`deletedAt`). A hand-written migration adds partial unique indexes (one active sprint per project, one pending
invitation per email and organization) and CHECK constraints.

```mermaid
erDiagram
    User ||--o{ RefreshToken : has
    User ||--o{ Organization : owns
    User ||--o{ OrganizationMember : "member of"
    Organization ||--o{ OrganizationMember : has
    Organization ||--o{ Invitation : sends
    User ||--o{ Invitation : "invited by"
    Organization ||--o{ Project : contains
    Project ||--o{ ProjectMember : has
    User ||--o{ ProjectMember : "works on"
    Project ||--o{ Sprint : has
    Project ||--o{ Task : has
    Project ||--o{ Label : defines
    Sprint |o--o{ Task : groups
    Task |o--o{ Task : "parent of (subtasks)"
    User |o--o{ Task : assignee
    User ||--o{ Task : reporter
    Task ||--o{ TaskLabel : tagged
    Label ||--o{ TaskLabel : tags
    Task ||--o{ Comment : has
    User ||--o{ Comment : writes
    Task ||--o{ Attachment : has
    User ||--o{ Attachment : uploads
    User ||--o{ Notification : receives
    Organization ||--o{ Payment : "paid for"
    User ||--o{ Payment : pays
    User |o--o{ AuditLog : actor
    Organization |o--o{ AuditLog : scope
```

`WebhookEvent` stands alone: it stores processed Stripe event ids for idempotency.

## 📦 Response Format

```jsonc
// success
{ "success": true, "message": "Tasks retrieved successfully", "meta": { "page": 1, "limit": 10, "total": 42, "totalPages": 5 }, "data": [] }

// error
{ "success": false, "message": "Validation failed", "errors": [{ "field": "body.email", "message": "Invalid email address" }] }
```

## 🚀 Local Setup

Requirements: Node.js 22+, npm, Docker.

```bash
git clone https://github.com/superSimpleJahir/level2-assignment-6.git
cd level2-assignment-6

cp .env.example .env          # then set JWT_ACCESS_SECRET and JWT_STATE_SECRET (32+ chars)
docker compose up -d          # PostgreSQL on 5432, Redis on 6380
npm install                   # also runs prisma generate
npm run db:migrate            # apply migrations
npm run db:seed               # demo data (resets the database)
npm run dev                   # http://localhost:5000
```

Generate a secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Check that it works:

```bash
curl http://localhost:5000/api/v1/health
# { "success": true, "message": "Service is healthy", "data": { "status": "ok", "db": "up", ... } }
```

## 🔐 Environment Variables

Copy `.env.example` to `.env`. Only the database URLs and the two JWT secrets are required; every integration is
checked where it is used, so the API still boots without it (those routes answer **503**).

| Variable | Required | Purpose |
|----------|:--------:|---------|
| `NODE_ENV`, `PORT` | – | `development` / `production`, local port (default `5000`) |
| `API_URL` | – | Public base URL, used to build the Stripe and invitation links |
| `CORS_ORIGINS` | – | Comma-separated allowlist of browser origins |
| `DATABASE_URL` | ✅ | PostgreSQL URL used by the app (on Neon: the **pooled** URL) |
| `DIRECT_URL` | ✅ | Direct PostgreSQL URL used by migrations (same as `DATABASE_URL` locally) |
| `REDIS_URL` | – | Redis for caching and shared rate limits (Upstash `rediss://…` in production) |
| `JWT_ACCESS_SECRET`, `JWT_STATE_SECRET` | ✅ | 32+ character secrets for access tokens and the Google OAuth `state` |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_DAYS`, `BCRYPT_SALT_ROUNDS` | – | Token lifetimes (`15m`, `7`) and hashing cost (`12`) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | – | Google OAuth client from GCP |
| `SMTP_USER`, `GOOGLE_APP_PASSWORD`, `MAIL_FROM` | – | Gmail App Password for invitation emails |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | – | Attachment and avatar uploads |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | – | Stripe test mode key and the webhook signing secret |
| `PRO_PRICE_PER_MONTH_CENTS` | – | PRO price per month in cents (default `900` = $9) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | – | The admin account created by the seed |

## 📜 Scripts

| Script | What it does |
|--------|--------------|
| `npm run dev` | Start the API with hot reload (tsx) |
| `npm run build` | `prisma generate` + bundle to `dist/server.js` with tsup |
| `npm start` | Run the built bundle |
| `npm run typecheck` | TypeScript type check |
| `npm run lint` / `npm run lint:fix` | Biome lint + format check / auto-fix |
| `npm run db:migrate` | Create/apply migrations in development |
| `npm run db:deploy` | Apply migrations in production |
| `npm run db:seed` | Reset the database and load demo data |
| `npm run db:studio` | Open Prisma Studio |
| `npm run test:e2e` | End-to-end test against `BASE_URL` (default `http://localhost:5000`); `-- --record` saves real responses as docs examples |
| `npm run docs:postman` | Regenerate the Postman collection and environment in `docs/` |

## 👤 Demo Accounts (seed data)

| Role | Email | Password |
|------|-------|----------|
| Admin | `admin@sprintdesk.com` | `Admin@12345` |
| Manager | `manager1@sprintdesk.com` | `Manager@123` |
| Member | `member1@sprintdesk.com` | `Member@123` |

The seed creates 2 organizations (Acme Studio on FREE, Nova Labs on PRO), 3 projects, 4 sprints, 24 tasks with
subtasks and labels, comments, notifications, a paid payment and audit log entries.

## 🔗 Endpoints (78)

Base URL: `/api/v1`. 🔐 = needs `Authorization: Bearer <accessToken>`.

| Method | Path | Access | Description |
|--------|------|--------|-------------|
| GET | `/` | Public | Welcome message and links |
| GET | `/api/v1/health` | Public | Service health with a database ping |
| POST | `/auth/register` | Public | Register as `MANAGER` or `MEMBER` (default). Rate limited |
| POST | `/auth/login` | Public | Email + password login. Rate limited |
| GET | `/auth/google` | Public | Google OAuth 2.0 login (open in a browser, `?role=MANAGER` for new managers) |
| GET | `/auth/google/callback` | Public | Google redirect target, returns tokens |
| POST | `/auth/refresh-token` | Public | Rotates the refresh token (cookie or body), with reuse detection |
| POST | `/auth/logout` | 🔐 Any | Revokes the refresh token and clears the cookie |
| PATCH | `/auth/change-password` | 🔐 Any | Changes the password and signs out other sessions |
| GET | `/users/me` | 🔐 Any | My profile and organizations |
| PATCH | `/users/me` | 🔐 Any | Update my name |
| POST | `/organizations` | 🔐 Manager | Create an organization (FREE plan) |
| GET | `/organizations` | 🔐 Manager, Member | My organizations: pagination, search, sorting |
| GET | `/organizations/:orgId` | 🔐 Admin, members | Details, effective plan and usage against the limits |
| PATCH | `/organizations/:orgId` | 🔐 Owner | Update name / description |
| DELETE | `/organizations/:orgId` | 🔐 Owner | Soft delete (with its projects and tasks) |
| GET | `/organizations/:orgId/members` | 🔐 Admin, members | Members: pagination, search, sorting |
| DELETE | `/organizations/:orgId/members/:userId` | 🔐 Owner | Remove a member (also from projects, open tasks unassigned) |
| POST | `/organizations/:orgId/invitations` | 🔐 Owner | Invite by email, checks the plan's seat limit |
| GET | `/organizations/:orgId/invitations` | 🔐 Owner | Invitations, filter by `status` |
| DELETE | `/invitations/:invitationId` | 🔐 Owner | Revoke a pending invitation |
| GET | `/invitations/my` | 🔐 Member | My pending invitations |
| POST | `/invitations/accept` | 🔐 Member | Accept with the token from the email |
| PATCH | `/users/me/avatar` | 🔐 Any | Upload an avatar (`multipart/form-data`, field `avatar`) to Cloudinary |
| POST | `/organizations/:orgId/projects` | 🔐 Owner | Create a project with a unique key (`WEB`). FREE plan: 3 active projects |
| GET | `/organizations/:orgId/projects` | 🔐 Admin, members | Projects: pagination, `status`, `search`, sorting. Members see only their projects |
| GET | `/projects/:projectId` | 🔐 Admin, project members | Details: members, labels, sprint summary, task counts per status |
| PATCH | `/projects/:projectId` | 🔐 Owner | Update name, description, dates (the key never changes) |
| DELETE | `/projects/:projectId` | 🔐 Owner | Soft delete (with its tasks) |
| PATCH | `/projects/:projectId/archive` | 🔐 Owner | Archive (read-only) or unarchive (plan limit checked again) |
| POST | `/projects/:projectId/members` | 🔐 Owner | Add organization members to the project |
| DELETE | `/projects/:projectId/members/:userId` | 🔐 Owner | Remove a member, their open tasks are unassigned |
| GET | `/projects/:projectId/analytics` | 🔐 Admin, project members | Status/priority breakdown, overdue, workload, sprint velocity. Redis cached (`meta.cached`) |
| POST | `/projects/:projectId/labels` | 🔐 Owner | Create a label (`#RRGGBB`), unique per project |
| GET | `/projects/:projectId/labels` | 🔐 Admin, project members | Labels with task counts |
| DELETE | `/labels/:labelId` | 🔐 Owner | Delete a label (removed from its tasks too) |
| POST | `/projects/:projectId/sprints` | 🔐 Owner | Plan a sprint (`endDate` after `startDate`) |
| GET | `/projects/:projectId/sprints` | 🔐 Admin, project members | Sprints with task counts and story points, filter by `status` |
| PATCH | `/sprints/:sprintId` | 🔐 Owner | Edit a sprint that isn't completed |
| POST | `/sprints/:sprintId/start` | 🔐 Owner | PLANNED → ACTIVE (one active sprint per project), notifies assignees |
| POST | `/sprints/:sprintId/complete` | 🔐 Owner | ACTIVE → COMPLETED, unfinished tasks move to the backlog or a planned sprint; returns a summary |
| POST | `/projects/:projectId/tasks` | 🔐 Owner, project members | Create a task or subtask, numbered per project (`WEB-13`) |
| GET | `/projects/:projectId/tasks` | 🔐 Admin, project members | Pagination, filters (`status`, `priority`, `assigneeId`, `labelId`, `sprintId`/`backlog`, `parentId`, `dueBefore`, `overdue` …), `search` (text or `WEB-12`), sorting |
| GET | `/projects/:projectId/board` | 🔐 Admin, project members | Kanban columns for the active sprint (or `?sprintId`, `?sprintId=backlog`) |
| GET | `/tasks/my-assigned` | 🔐 Manager, Member | My tasks across all organizations, with filters |
| GET | `/tasks/:taskId` | 🔐 Admin, project members | Details with subtasks and their progress |
| PATCH | `/tasks/:taskId` | 🔐 Owner, reporter, assignee | Edit details and the label set |
| PATCH | `/tasks/:taskId/status` | 🔐 Owner, assignee | Status change through the state machine (below) |
| PATCH | `/tasks/:taskId/assign` | 🔐 Owner | Assign / unassign (project members only), notifies the assignee |
| PATCH | `/tasks/:taskId/move` | 🔐 Owner, assignee (reorder only) | Move between sprint and backlog, or reorder with a `position` |
| DELETE | `/tasks/:taskId` | 🔐 Owner, reporter (TODO only) | Soft delete (with subtasks) |
| GET | `/tasks/:taskId/activity` | 🔐 Admin, project members | Timeline from the audit log |
| POST | `/tasks/:taskId/comments` | 🔐 Owner, project members | Comment, `mentionedUserIds` get a notification |
| GET | `/tasks/:taskId/comments` | 🔐 Admin, project members | Comments, oldest first, paginated |
| PATCH | `/comments/:commentId` | 🔐 Author | Edit a comment |
| DELETE | `/comments/:commentId` | 🔐 Author or owner | Soft delete |
| POST | `/tasks/:taskId/attachments` | 🔐 Owner, project members | Upload a file (field `file`, max 5 MB: images, PDF, DOCX, TXT, ZIP) |
| GET | `/tasks/:taskId/attachments` | 🔐 Admin, project members | Attachments of a task |
| DELETE | `/attachments/:attachmentId` | 🔐 Uploader or owner | Soft delete + removed from Cloudinary |
| GET | `/notifications` | 🔐 Any | My notifications, `?unread=true`, `meta.unreadCount` |
| PATCH | `/notifications/:notificationId/read` | 🔐 Any | Mark one as read |
| PATCH | `/notifications/read-all` | 🔐 Any | Mark all as read |
| GET | `/organizations/:orgId/search` | 🔐 Manager, Member | Search projects and tasks (`?q=`, `type=all\|projects\|tasks`) |
| GET | `/organizations/:orgId/analytics` | 🔐 Owner, Admin | Plan usage, tasks by status, overdue, top contributors, 30-day trend. Redis cached |
| GET | `/payments/plans` | Public | FREE / PRO limits and PRO prices for 1, 3, 6, 12 months |
| POST | `/payments/checkout` | 🔐 Owner | `{ organizationId, months }` → PENDING payment + Stripe Checkout URL. Price computed on the server |
| POST | `/payments/webhook` | Stripe | Signature-verified raw body, idempotent per event id |
| GET | `/payments/success` | Public (`?session_id`) | Stripe success redirect, verified with the Stripe API |
| GET | `/payments/cancel` | Public (`?paymentId`) | Stripe cancel redirect: session expired, payment `CANCELLED` |
| GET | `/payments/my` | 🔐 Manager | My payment history, `status` / `organizationId` filters |
| GET | `/payments/:paymentId` | 🔐 Payer, Admin | Payment status tracking (a PENDING one is re-checked with Stripe) |
| GET | `/admin/dashboard-stats` | 🔐 Admin | Users, organizations, projects, tasks, revenue, payments. Redis cached 60 s |
| GET | `/admin/users` | 🔐 Admin | `role`, `status`, `provider`, `search`, sorting, pagination |
| PATCH | `/admin/users/:userId/role` | 🔐 Admin | Change a role (not your own, not the last admin, not a manager who owns organizations) |
| PATCH | `/admin/users/:userId/status` | 🔐 Admin | Suspend (signs the user out everywhere at once) or reactivate, with a reason |
| GET | `/admin/organizations` | 🔐 Admin | Effective `plan`, `search`, `includeDeleted` |
| GET | `/admin/payments` | 🔐 Admin | `status`, `organizationId`, `userId`, `from` / `to`; `meta.paidAmount` |
| GET | `/admin/audit-logs` | 🔐 Admin | `action`, `entityType`, `entityId`, `actorId`, `organizationId`, `from` / `to` |

### Task workflow

```text
TODO ──start──► IN_PROGRESS ──submit──► IN_REVIEW ──approve*──► DONE
TODO ◄──back─── IN_PROGRESS ◄──request changes*── IN_REVIEW
DONE ──reopen*──► IN_PROGRESS
TODO / IN_PROGRESS / IN_REVIEW ──cancel*──► CANCELLED ──restore*──► TODO
                                            (* manager only; the rest: the assignee or the manager)
```

An invalid transition answers **409** with the allowed next statuses; a member trying a manager-only step gets
**403**. A task needs an assignee before it starts, and a parent can only be `DONE` when all its subtasks are closed.

### Payment flow (Stripe, test mode)

```text
POST /payments/checkout ──► Payment PENDING + Stripe Checkout Session ──► checkoutUrl
   user pays with 4242 4242 4242 4242
Stripe ──► POST /payments/webhook (signed)  ┐  whichever arrives first marks the payment PAID and extends
Browser ─► GET  /payments/success?session_id ┘  the organization's PRO plan; the other one is a no-op
GET /payments/cancel?paymentId ──► session expired at Stripe, payment CANCELLED
```

The webhook stores each Stripe event id in the same transaction as the change it causes, so a repeated delivery
is acknowledged and ignored. The payment update is guarded on its status, and the plan expiry is extended in one
SQL statement (from the current expiry while PRO is active, otherwise from now), so the organization is upgraded
exactly once per payment even when several requests race. The amount Stripe collected must match the stored
amount. Local webhooks: `stripe listen --forward-to localhost:5000/api/v1/payments/webhook`.

### Caching and rate limiting

Redis (`REDIS_URL`) caches project and organization analytics (120 s), the admin dashboard (60 s) and the auth
middleware's user lookup (60 s); analytics and the user lookup are dropped as soon as the underlying data changes
(a suspension applies on the very next request). Rate-limit counters live in Redis too, so every serverless
instance shares them. If Redis is down, the API keeps working: the cache is skipped and rate limits are counted
in memory. File uploads need the Cloudinary variables and payments the Stripe variables; without them those
routes answer **503**. Checkout is limited to 10 per 10 minutes per user; the webhook is not rate limited.

### Roles

| Role | How you get it | In short |
|------|----------------|----------|
| `ADMIN` | Seeded, or promoted by another admin | Platform operator, read access to every organization |
| `MANAGER` | `role: "MANAGER"` on register, or `/auth/google?role=MANAGER` | Owns organizations, invites members |
| `MEMBER` | Default | Joins organizations through invitations only |

On top of the role, every organization route checks that you belong to that organization (owner or member);
otherwise the API answers **403**.

## 📚 API Documentation

- **Swagger UI:** `GET /api/v1/docs` (spec: `/api/v1/docs/openapi.json`). Every endpoint has its access rule,
  parameters, a request schema generated from the same Zod schema that validates it, and a real response example
  recorded by the e2e test. Click **Authorize** and paste an `accessToken` to try requests.
- **Postman:** see below. Both are built from one registry, `src/docs/endpoints.ts`.

## 📮 Postman

Published docs: https://documenter.getpostman.com/view/36806886/2sBYPy2XNM

Import `docs/SprintDesk.postman_collection.json` and one of the environments: `docs/SprintDesk-Live.postman_environment.json`
(**SprintDesk Live**, the deployed API) or `docs/SprintDesk.postman_environment.json` (**SprintDesk Local**). The collection has a folder per module,
the right token on every request, a saved example response, and test scripts that check the status code and save
the ids that later requests use. Run it top to bottom with the Collection Runner on freshly seeded data: it logs
in as all three roles, registers a new member, creates an organization, invites and accepts, runs a project,
sprint and task through the state machine, shows the 403s, starts a checkout, exercises the admin routes, and
cleans up in the last folder. Regenerate it with `npm run docs:postman`.

## 🧪 Testing

```bash
npm run test:e2e                                            # against http://localhost:5000
BASE_URL=https://sprintdesk-api.vercel.app npm run test:e2e # against the live API
```

`scripts/e2e.ts` registers its own users and organization and checks about 160 things: the 3 roles and their
403s, 401 / 404 / 400 responses, validation, refresh token reuse detection, invitations and seat limits, plan
limits, the task state machine, 5 parallel task creates getting distinct numbers, archived projects being
read-only, notifications, cache hits, payments, admin suspension and audit logs, sprint completion and soft
deletes. Steps that need Stripe or Cloudinary keys are skipped when the server has none. The auth routes allow
10 requests per 15 minutes per IP, so wait between runs.

## 💳 Stripe Test Cards

Payments run in Stripe **test mode**; no real money moves. Use any future expiry date, any CVC and any ZIP code.

| Card | Result |
|------|--------|
| `4242 4242 4242 4242` | Payment succeeds |
| `4000 0000 0000 9995` | Declined (insufficient funds) |
| `4000 0025 0000 3155` | Asks for 3-D Secure authentication |

## ☁️ Deployment (Vercel + Neon + Upstash)

The API runs as one Vercel serverless function in the Singapore region (`sin1`), next to the Neon database and the
Upstash Redis.

1. Create a Neon project (PostgreSQL 16) and an Upstash Redis database in the same region.
2. Apply the migrations and load the demo data once from your machine:
   ```bash
   DATABASE_URL="<neon direct url>" DIRECT_URL="<neon direct url>" npx prisma migrate deploy
   DATABASE_URL="<neon direct url>" DIRECT_URL="<neon direct url>" npm run db:seed
   ```
3. In Vercel, set every variable from the table above with production values: `NODE_ENV=production`,
   `DATABASE_URL` = the **pooled** Neon URL, `DIRECT_URL` = the direct one, `API_URL` = the Vercel URL and
   `GOOGLE_REDIRECT_URI` = `<API_URL>/api/v1/auth/google/callback`.
4. Add that redirect URI to the Google OAuth client, and create a Stripe webhook endpoint at
   `<API_URL>/api/v1/payments/webhook` for the `checkout.session.*` events; put its signing secret in
   `STRIPE_WEBHOOK_SECRET`.
5. Deploy with `npx vercel --prod`. `tsup` bundles `src/server.ts` into `dist/server.js`, which `vercel.json` serves
   for every route; the `vercel-build` script runs `prisma generate` and `prisma migrate deploy` first.
