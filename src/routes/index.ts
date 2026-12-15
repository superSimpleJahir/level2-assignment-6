import { Router } from "express";
import { AuthRoutes } from "../modules/auth/auth.routes";
import { HealthRoutes } from "../modules/health/health.routes";
import { UserRoutes } from "../modules/user/user.routes";

const router = Router();

// Every module router is mounted here under /api/v1.
const moduleRoutes: { path: string; route: Router }[] = [
  { path: "/", route: HealthRoutes },
  { path: "/auth", route: AuthRoutes },
  { path: "/users", route: UserRoutes },
];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
