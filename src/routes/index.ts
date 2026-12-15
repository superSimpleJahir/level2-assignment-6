import { Router } from "express";
import { AuthRoutes } from "../modules/auth/auth.routes";
import { HealthRoutes } from "../modules/health/health.routes";
import { OrganizationRoutes } from "../modules/organization/organization.routes";
import { UserRoutes } from "../modules/user/user.routes";

const router = Router();

// Every module router is mounted here under /api/v1.
const moduleRoutes: { path: string; route: Router }[] = [
  { path: "/", route: HealthRoutes },
  { path: "/auth", route: AuthRoutes },
  { path: "/users", route: UserRoutes },
  { path: "/organizations", route: OrganizationRoutes },
];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
