import { Router } from "express";
import { DocsRoutes } from "../docs/swagger";
import { AdminRoutes } from "../modules/admin/admin.routes";
import { AnalyticsRoutes } from "../modules/analytics/analytics.routes";
import { AttachmentRoutes } from "../modules/attachment/attachment.routes";
import { AuthRoutes } from "../modules/auth/auth.routes";
import { CommentRoutes } from "../modules/comment/comment.routes";
import { HealthRoutes } from "../modules/health/health.routes";
import { InvitationRoutes } from "../modules/invitation/invitation.routes";
import { LabelRoutes } from "../modules/label/label.routes";
import { NotificationRoutes } from "../modules/notification/notification.routes";
import { OrganizationRoutes } from "../modules/organization/organization.routes";
import { PaymentRoutes } from "../modules/payment/payment.routes";
import { ProjectRoutes } from "../modules/project/project.routes";
import { SearchRoutes } from "../modules/search/search.routes";
import { SprintRoutes } from "../modules/sprint/sprint.routes";
import { TaskRoutes } from "../modules/task/task.routes";
import { UserRoutes } from "../modules/user/user.routes";

const router = Router();

// Every module router is mounted here under /api/v1.
const moduleRoutes: { path: string; route: Router }[] = [
  { path: "/", route: HealthRoutes },
  { path: "/docs", route: DocsRoutes },
  { path: "/auth", route: AuthRoutes },
  { path: "/users", route: UserRoutes },
  { path: "/organizations", route: OrganizationRoutes },
  { path: "/", route: InvitationRoutes },
  { path: "/", route: ProjectRoutes },
  { path: "/", route: LabelRoutes },
  { path: "/", route: SprintRoutes },
  { path: "/", route: TaskRoutes },
  { path: "/", route: CommentRoutes },
  { path: "/", route: AttachmentRoutes },
  { path: "/notifications", route: NotificationRoutes },
  { path: "/", route: SearchRoutes },
  { path: "/", route: AnalyticsRoutes },
  { path: "/payments", route: PaymentRoutes },
  { path: "/admin", route: AdminRoutes },
];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
