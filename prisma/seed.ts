/**
 * Demo data for SprintDesk.
 *
 * Idempotent by clean reset: every table is truncated first, then the demo data is created again.
 * Safe to re-run (also on production for the demo), but it WIPES all existing data.
 *
 *   npm run db:seed
 */
import "dotenv/config";
import {
  type NotificationType,
  Prisma,
  PrismaClient,
  type TaskPriority,
  type TaskStatus,
} from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL ?? "admin@sprintdesk.com").toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "Admin@12345";
const SALT_ROUNDS = Number(process.env.BCRYPT_SALT_ROUNDS ?? 12);

const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const daysFromNow = (n: number) => new Date(now.getTime() + n * DAY);
const addMonths = (date: Date, months: number) => {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
};

async function resetDatabase() {
  const tables = Object.values(Prisma.ModelName)
    .map((name) => `"${name}"`)
    .join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

async function main() {
  console.info("🌱 Seeding SprintDesk demo data (clean reset)...");
  await resetDatabase();

  // ───────────── Users ─────────────
  const [adminHash, managerHash, memberHash] = await Promise.all([
    bcrypt.hash(ADMIN_PASSWORD, SALT_ROUNDS),
    bcrypt.hash("Manager@123", SALT_ROUNDS),
    bcrypt.hash("Member@123", SALT_ROUNDS),
  ]);

  await prisma.user.create({
    data: { name: "Platform Admin", email: ADMIN_EMAIL, password: adminHash, role: "ADMIN" },
  });

  const [manager1, manager2] = await Promise.all(
    [
      { name: "Maya Manager", email: "manager1@sprintdesk.com" },
      { name: "Noah Manager", email: "manager2@sprintdesk.com" },
    ].map((u) => prisma.user.create({ data: { ...u, password: managerHash, role: "MANAGER" } })),
  );

  const [member1, member2, member3, member4] = await Promise.all(
    [
      { name: "Ava Developer", email: "member1@sprintdesk.com" },
      { name: "Ben Designer", email: "member2@sprintdesk.com" },
      { name: "Cara QA", email: "member3@sprintdesk.com" },
      { name: "Dev Backend", email: "member4@sprintdesk.com" },
    ].map((u) => prisma.user.create({ data: { ...u, password: memberHash, role: "MEMBER" } })),
  );
  if (!manager1 || !manager2 || !member1 || !member2 || !member3 || !member4)
    throw new Error("User seed failed");

  // ───────────── Organizations ─────────────
  const acme = await prisma.organization.create({
    data: {
      name: "Acme Studio",
      slug: "acme-studio",
      description: "A small web and mobile agency",
      ownerId: manager1.id,
      plan: "FREE",
      members: {
        create: [manager1, member1, member2, member3].map((u) => ({ userId: u.id })),
      },
    },
  });

  const paidAt = daysFromNow(-10);
  const nova = await prisma.organization.create({
    data: {
      name: "Nova Labs",
      slug: "nova-labs",
      description: "API-first product team",
      ownerId: manager2.id,
      plan: "PRO",
      planExpiresAt: addMonths(paidAt, 3),
      members: { create: [manager2, member4].map((u) => ({ userId: u.id })) },
    },
  });

  // ───────────── Projects ─────────────
  const web = await prisma.project.create({
    data: {
      organizationId: acme.id,
      name: "Website Revamp",
      key: "WEB",
      description: "Redesign and rebuild the marketing website",
      createdById: manager1.id,
      startDate: daysFromNow(-30),
      dueDate: daysFromNow(45),
      members: { create: [manager1, member1, member2, member3].map((u) => ({ userId: u.id })) },
      labels: {
        create: [
          { name: "frontend", color: "#3B82F6" },
          { name: "backend", color: "#10B981" },
          { name: "bug", color: "#EF4444" },
          { name: "design", color: "#A855F7" },
        ],
      },
    },
    include: { labels: true },
  });

  const mob = await prisma.project.create({
    data: {
      organizationId: acme.id,
      name: "Mobile App",
      key: "MOB",
      description: "Companion app for iOS and Android",
      createdById: manager1.id,
      startDate: daysFromNow(-7),
      members: { create: [manager1, member1, member2].map((u) => ({ userId: u.id })) },
      labels: {
        create: [
          { name: "ios", color: "#64748B" },
          { name: "android", color: "#22C55E" },
        ],
      },
    },
    include: { labels: true },
  });

  const api = await prisma.project.create({
    data: {
      organizationId: nova.id,
      name: "Core API",
      key: "API",
      description: "Public REST API and SDKs",
      createdById: manager2.id,
      startDate: daysFromNow(-20),
      dueDate: daysFromNow(60),
      members: { create: [manager2, member4].map((u) => ({ userId: u.id })) },
      labels: {
        create: [
          { name: "feature", color: "#0EA5E9" },
          { name: "bug", color: "#EF4444" },
        ],
      },
    },
    include: { labels: true },
  });

  const label = (project: { labels: { id: string; name: string }[] }, name: string) => {
    const found = project.labels.find((l) => l.name === name);
    if (!found) throw new Error(`Label ${name} not found`);
    return found.id;
  };

  // ───────────── Sprints ─────────────
  const webSprint1 = await prisma.sprint.create({
    data: {
      projectId: web.id,
      name: "WEB Sprint 1",
      goal: "Design system and new homepage",
      status: "COMPLETED",
      startDate: daysFromNow(-28),
      endDate: daysFromNow(-14),
      startedAt: daysFromNow(-28),
      completedAt: daysFromNow(-14),
    },
  });
  const webSprint2 = await prisma.sprint.create({
    data: {
      projectId: web.id,
      name: "WEB Sprint 2",
      goal: "Blog, contact form and performance",
      status: "ACTIVE",
      startDate: daysFromNow(-4),
      endDate: daysFromNow(10),
      startedAt: daysFromNow(-4),
    },
  });
  const webSprint3 = await prisma.sprint.create({
    data: {
      projectId: web.id,
      name: "WEB Sprint 3",
      goal: "Launch preparation",
      status: "PLANNED",
      startDate: daysFromNow(11),
      endDate: daysFromNow(25),
    },
  });
  const apiSprint1 = await prisma.sprint.create({
    data: {
      projectId: api.id,
      name: "API Sprint 1",
      goal: "Authentication and rate limits",
      status: "ACTIVE",
      startDate: daysFromNow(-6),
      endDate: daysFromNow(8),
      startedAt: daysFromNow(-6),
    },
  });

  // ───────────── Tasks ─────────────
  type SeedTask = {
    title: string;
    description?: string;
    status: TaskStatus;
    priority?: TaskPriority;
    estimate?: number;
    dueInDays?: number;
    sprintId?: string;
    assigneeId?: string;
    reporterId: string;
    labelIds?: string[];
    subtasks?: Omit<SeedTask, "subtasks" | "sprintId">[];
  };

  const createTasks = async (project: { id: string; key: string }, tasks: SeedTask[]) => {
    let number = 0;
    const positions = new Map<TaskStatus, number>();
    const created: Record<string, string> = {};

    const createOne = async (t: Omit<SeedTask, "subtasks">, parentId?: string) => {
      number += 1;
      const position = (positions.get(t.status) ?? 0) + 1000;
      positions.set(t.status, position);
      const task = await prisma.task.create({
        data: {
          projectId: project.id,
          number,
          title: t.title,
          description: t.description,
          status: t.status,
          priority: t.priority ?? "MEDIUM",
          estimate: t.estimate,
          dueDate: t.dueInDays === undefined ? undefined : daysFromNow(t.dueInDays),
          sprintId: t.sprintId,
          parentId,
          assigneeId: t.assigneeId,
          reporterId: t.reporterId,
          position,
          completedAt: t.status === "DONE" ? daysFromNow(-1) : undefined,
          labels: t.labelIds?.length ? { create: t.labelIds.map((labelId) => ({ labelId })) } : undefined,
        },
      });
      created[`${project.key}-${number}`] = task.id;
      return task;
    };

    for (const t of tasks) {
      const { subtasks, ...rest } = t;
      const parent = await createOne(rest);
      for (const s of subtasks ?? []) await createOne({ ...s, sprintId: t.sprintId }, parent.id);
    }

    await prisma.project.update({ where: { id: project.id }, data: { taskCounter: number } });
    return created;
  };

  const webTasks = await createTasks(web, [
    // Sprint 1 (completed)
    {
      title: "Create design tokens and color palette",
      status: "DONE",
      priority: "HIGH",
      estimate: 3,
      sprintId: webSprint1.id,
      assigneeId: member2.id,
      reporterId: manager1.id,
      labelIds: [label(web, "design")],
    },
    {
      title: "Build responsive navigation bar",
      status: "DONE",
      estimate: 5,
      sprintId: webSprint1.id,
      assigneeId: member1.id,
      reporterId: manager1.id,
      labelIds: [label(web, "frontend")],
    },
    {
      title: "Homepage hero section",
      status: "DONE",
      priority: "HIGH",
      estimate: 3,
      sprintId: webSprint1.id,
      assigneeId: member1.id,
      reporterId: manager1.id,
      labelIds: [label(web, "frontend"), label(web, "design")],
    },
    // Sprint 2 (active)
    {
      title: "Blog listing page",
      description: "Paginated list of posts with tags and search",
      status: "IN_PROGRESS",
      priority: "HIGH",
      estimate: 8,
      dueInDays: 5,
      sprintId: webSprint2.id,
      assigneeId: member1.id,
      reporterId: manager1.id,
      labelIds: [label(web, "frontend")],
      subtasks: [
        {
          title: "Post card component",
          status: "DONE",
          estimate: 2,
          assigneeId: member1.id,
          reporterId: member1.id,
        },
        {
          title: "Tag filter",
          status: "IN_PROGRESS",
          estimate: 3,
          assigneeId: member1.id,
          reporterId: member1.id,
        },
        { title: "Pagination controls", status: "TODO", estimate: 2, reporterId: member1.id },
      ],
    },
    {
      title: "Contact form with spam protection",
      status: "IN_REVIEW",
      priority: "MEDIUM",
      estimate: 5,
      dueInDays: 2,
      sprintId: webSprint2.id,
      assigneeId: member1.id,
      reporterId: manager1.id,
      labelIds: [label(web, "frontend"), label(web, "backend")],
    },
    {
      title: "Fix broken footer links on mobile",
      status: "TODO",
      priority: "URGENT",
      estimate: 1,
      dueInDays: -2, // overdue
      sprintId: webSprint2.id,
      assigneeId: member3.id,
      reporterId: member3.id,
      labelIds: [label(web, "bug")],
    },
    {
      title: "Optimize images and lazy loading",
      status: "TODO",
      priority: "MEDIUM",
      estimate: 3,
      dueInDays: 8,
      sprintId: webSprint2.id,
      assigneeId: member2.id,
      reporterId: manager1.id,
      labelIds: [label(web, "frontend")],
    },
    {
      title: "Write cross-browser test plan",
      status: "IN_PROGRESS",
      priority: "LOW",
      estimate: 2,
      dueInDays: -1, // overdue
      sprintId: webSprint2.id,
      assigneeId: member3.id,
      reporterId: manager1.id,
    },
    {
      title: "Old carousel widget",
      description: "Replaced by the new hero section",
      status: "CANCELLED",
      priority: "LOW",
      sprintId: webSprint2.id,
      reporterId: manager1.id,
    },
    // Sprint 3 (planned)
    {
      title: "SEO meta tags and sitemap",
      status: "TODO",
      estimate: 3,
      sprintId: webSprint3.id,
      assigneeId: member1.id,
      reporterId: manager1.id,
      labelIds: [label(web, "backend")],
    },
    // Backlog
    {
      title: "Dark mode",
      status: "TODO",
      priority: "LOW",
      estimate: 5,
      reporterId: member2.id,
      labelIds: [label(web, "design"), label(web, "frontend")],
    },
    {
      title: "Newsletter signup integration",
      status: "TODO",
      priority: "MEDIUM",
      estimate: 3,
      reporterId: manager1.id,
      labelIds: [label(web, "backend")],
    },
  ]);

  await createTasks(mob, [
    {
      title: "Set up React Native project",
      status: "DONE",
      priority: "HIGH",
      estimate: 2,
      assigneeId: member1.id,
      reporterId: manager1.id,
    },
    {
      title: "Login screen",
      status: "IN_PROGRESS",
      priority: "HIGH",
      estimate: 3,
      dueInDays: 4,
      assigneeId: member2.id,
      reporterId: manager1.id,
      labelIds: [label(mob, "ios"), label(mob, "android")],
    },
    {
      title: "Push notification permissions",
      status: "TODO",
      estimate: 3,
      dueInDays: -3, // overdue
      assigneeId: member1.id,
      reporterId: manager1.id,
      labelIds: [label(mob, "ios")],
    },
    { title: "App store screenshots", status: "TODO", priority: "LOW", reporterId: member2.id },
  ]);

  await createTasks(api, [
    {
      title: "JWT authentication",
      status: "DONE",
      priority: "URGENT",
      estimate: 5,
      sprintId: apiSprint1.id,
      assigneeId: member4.id,
      reporterId: manager2.id,
      labelIds: [label(api, "feature")],
    },
    {
      title: "Per-key rate limiting",
      status: "IN_REVIEW",
      priority: "HIGH",
      estimate: 5,
      dueInDays: 3,
      sprintId: apiSprint1.id,
      assigneeId: member4.id,
      reporterId: manager2.id,
      labelIds: [label(api, "feature")],
    },
    {
      title: "500 error on empty search query",
      status: "IN_PROGRESS",
      priority: "HIGH",
      estimate: 2,
      dueInDays: -1, // overdue
      sprintId: apiSprint1.id,
      assigneeId: member4.id,
      reporterId: member4.id,
      labelIds: [label(api, "bug")],
    },
    {
      title: "OpenAPI documentation",
      status: "TODO",
      estimate: 3,
      sprintId: apiSprint1.id,
      reporterId: manager2.id,
    },
    { title: "TypeScript SDK", status: "TODO", priority: "LOW", estimate: 8, reporterId: manager2.id },
  ]);

  // ───────────── Comments & notifications ─────────────
  const blogTaskId = webTasks["WEB-4"];
  const contactTaskId = webTasks["WEB-8"];
  const footerTaskId = webTasks["WEB-9"];
  if (!blogTaskId || !contactTaskId || !footerTaskId) throw new Error("Task seed failed");

  await prisma.comment.createMany({
    data: [
      {
        taskId: blogTaskId,
        authorId: manager1.id,
        body: "Please reuse the card component from the design system.",
      },
      {
        taskId: blogTaskId,
        authorId: member1.id,
        body: "Done, the post card is merged. Tag filter is next.",
      },
      {
        taskId: contactTaskId,
        authorId: member1.id,
        body: "@Maya Manager ready for review. Honeypot + rate limit added.",
      },
      { taskId: footerTaskId, authorId: member3.id, body: "Reproduced on iOS Safari and Chrome Android." },
    ],
  });

  const notifications: {
    userId: string;
    type: NotificationType;
    title: string;
    message: string;
    data?: Prisma.InputJsonValue;
    readAt?: Date;
  }[] = [
    {
      userId: member1.id,
      type: "TASK_ASSIGNED",
      title: "New task assigned",
      message: "Maya Manager assigned you WEB-4: Blog listing page",
      data: { taskId: blogTaskId, projectId: web.id },
      readAt: daysFromNow(-3),
    },
    {
      userId: member1.id,
      type: "SPRINT_STARTED",
      title: "Sprint started",
      message: "WEB Sprint 2 has started",
      data: { sprintId: webSprint2.id, projectId: web.id },
    },
    {
      userId: manager1.id,
      type: "COMMENT_MENTION",
      title: "You were mentioned",
      message: "Ava Developer mentioned you on WEB-8: Contact form with spam protection",
      data: { taskId: contactTaskId, projectId: web.id },
    },
    {
      userId: manager1.id,
      type: "TASK_STATUS_CHANGED",
      title: "Task ready for review",
      message: "WEB-8 moved to IN_REVIEW",
      data: { taskId: contactTaskId, projectId: web.id },
    },
    {
      userId: manager2.id,
      type: "PAYMENT_SUCCEEDED",
      title: "Payment received",
      message: "Nova Labs is now on the PRO plan for 3 months",
      data: { organizationId: nova.id },
      readAt: daysFromNow(-9),
    },
  ];
  await prisma.notification.createMany({ data: notifications });

  // ───────────── Payment ─────────────
  const payment = await prisma.payment.create({
    data: {
      organizationId: nova.id,
      userId: manager2.id,
      plan: "PRO",
      months: 3,
      amount: 2565, // 900 × 3 × 0.95
      currency: "usd",
      status: "PAID",
      paidAt,
      createdAt: paidAt,
    },
  });

  // ───────────── Audit logs ─────────────
  await prisma.auditLog.createMany({
    data: [
      { action: "USER_REGISTERED", entityType: "USER", entityId: manager1.id, actorId: manager1.id },
      {
        action: "ORG_CREATED",
        entityType: "ORGANIZATION",
        entityId: acme.id,
        actorId: manager1.id,
        organizationId: acme.id,
        metadata: { after: { name: acme.name, plan: "FREE" } },
      },
      {
        action: "ORG_CREATED",
        entityType: "ORGANIZATION",
        entityId: nova.id,
        actorId: manager2.id,
        organizationId: nova.id,
        metadata: { after: { name: nova.name, plan: "FREE" } },
      },
      ...[web, mob].map((p) => ({
        action: "PROJECT_CREATED",
        entityType: "PROJECT",
        entityId: p.id,
        actorId: manager1.id,
        organizationId: acme.id,
        metadata: { after: { name: p.name, key: p.key } },
      })),
      {
        action: "PROJECT_CREATED",
        entityType: "PROJECT",
        entityId: api.id,
        actorId: manager2.id,
        organizationId: nova.id,
        metadata: { after: { name: api.name, key: api.key } },
      },
      {
        action: "SPRINT_COMPLETED",
        entityType: "SPRINT",
        entityId: webSprint1.id,
        actorId: manager1.id,
        organizationId: acme.id,
        metadata: { summary: { completed: 3, moved: 0, completedPoints: 11, totalPoints: 11 } },
      },
      {
        action: "SPRINT_STARTED",
        entityType: "SPRINT",
        entityId: webSprint2.id,
        actorId: manager1.id,
        organizationId: acme.id,
      },
      {
        action: "TASK_CREATED",
        entityType: "TASK",
        entityId: contactTaskId,
        actorId: manager1.id,
        organizationId: acme.id,
        metadata: { after: { key: "WEB-8", status: "TODO" } },
      },
      {
        action: "TASK_STATUS_CHANGED",
        entityType: "TASK",
        entityId: contactTaskId,
        actorId: member1.id,
        organizationId: acme.id,
        metadata: { before: { status: "TODO" }, after: { status: "IN_PROGRESS" } },
      },
      {
        action: "TASK_STATUS_CHANGED",
        entityType: "TASK",
        entityId: contactTaskId,
        actorId: member1.id,
        organizationId: acme.id,
        metadata: { before: { status: "IN_PROGRESS" }, after: { status: "IN_REVIEW" } },
      },
      {
        action: "PAYMENT_SUCCEEDED",
        entityType: "PAYMENT",
        entityId: payment.id,
        actorId: manager2.id,
        organizationId: nova.id,
        metadata: { months: 3, amount: 2565, currency: "usd" },
      },
    ],
  });

  const counts = {
    users: await prisma.user.count(),
    organizations: await prisma.organization.count(),
    projects: await prisma.project.count(),
    sprints: await prisma.sprint.count(),
    tasks: await prisma.task.count(),
    comments: await prisma.comment.count(),
    notifications: await prisma.notification.count(),
    payments: await prisma.payment.count(),
    auditLogs: await prisma.auditLog.count(),
  };
  console.info("✅ Seed complete:", counts);
  console.info(`   Admin:   ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`);
  console.info("   Manager: manager1@sprintdesk.com / Manager@123");
  console.info("   Member:  member1@sprintdesk.com / Member@123");
}

main()
  .catch((err) => {
    console.error("❌ Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
