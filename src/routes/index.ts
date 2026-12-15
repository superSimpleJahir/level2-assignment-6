import { Router } from "express";
import { HealthRoutes } from "../modules/health/health.routes";

const router = Router();

// Every module router is mounted here under /api/v1.
const moduleRoutes: { path: string; route: Router }[] = [{ path: "/", route: HealthRoutes }];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
