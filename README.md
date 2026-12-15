# 📋 SprintDesk API

**SprintDesk** is a multi-tenant **project management SaaS** backend. Organizations create projects, plan sprints,
track tasks on a kanban board, collaborate with comments and attachments, and upgrade from the FREE plan to a paid
**PRO plan through Stripe**.

> Backend-only REST API (no frontend). It is demonstrated through Postman and Swagger.
> 🚧 Work in progress. Live URL, API docs and the video link are added when the project is complete.

---

## ✨ Features (planned scope)

- **Auth:** email/password, Google OAuth 2.0 (GCP), JWT access tokens + rotating refresh tokens
- **3 roles, strictly enforced:** `ADMIN` (platform), `MANAGER` (workspace owner), `MEMBER` (team member),
  plus tenant ownership checks on every resource
- **Multi-tenancy:** organizations, email invitations, plan-based seat and project limits
- **Work management:** projects with keys (`WEB-12`), sprints (plan → start → complete), tasks and subtasks,
  labels, a kanban board and a strict task status state machine
- **Collaboration:** comments with mentions, Cloudinary attachments, in-app notifications
- **Payments:** Stripe Checkout (test mode) with a signed, idempotent webhook
- **Admin:** user management, dashboard statistics and audit logs
- **Quality:** Zod validation, one response format, soft deletes, audit logs, Redis caching, rate limiting

## 🧰 Tech Stack

| Area | Technology |
|------|------------|
| Runtime / language | Node.js 22+, TypeScript (strict) |
| Framework | Express 5 |
| Database | PostgreSQL 16 + Prisma ORM |
| Validation | Zod |
| Auth | JWT (`jsonwebtoken`), `bcryptjs`, Google OAuth (`google-auth-library`) |
| Cache / rate limit | Redis (`ioredis`), `express-rate-limit` |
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
├── lib/                 # prisma client and third-party clients
├── middlewares/         # error handler, validation, rate limiting, 404
├── utils/               # AppError, catchAsync, sendResponse, pagination
├── routes/index.ts      # mounts every module under /api/v1
└── modules/<name>/      # <name>.routes | controller | service | validation .ts
prisma/
├── schema.prisma        # 17 models, enums, relations and indexes
├── migrations/          # includes a hand-written SQL migration (partial unique indexes + CHECKs)
└── seed.ts              # demo data
```

Request flow: **route → auth → Zod validation → controller → service → Prisma**. Errors from any layer end in
one global error handler.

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

## 👤 Demo Accounts (seed data)

| Role | Email | Password |
|------|-------|----------|
| Admin | `admin@sprintdesk.com` | `Admin@12345` |
| Manager | `manager1@sprintdesk.com` | `Manager@123` |
| Member | `member1@sprintdesk.com` | `Member@123` |

The seed creates 2 organizations (Acme Studio on FREE, Nova Labs on PRO), 3 projects, 4 sprints, 24 tasks with
subtasks and labels, comments, notifications, a paid payment and audit log entries.

## 🔗 Endpoints Available Now

| Method | Path | Description |
|--------|------|-------------|
| GET | `/` | Welcome message and links |
| GET | `/api/v1/health` | Service health with a database ping |
