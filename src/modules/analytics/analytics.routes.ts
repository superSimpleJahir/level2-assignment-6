import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { AnalyticsController } from "./analytics.controller";
import { AnalyticsValidation as V } from "./analytics.validation";

const router = Router();

router.get(
  "/projects/:projectId/analytics",
  auth(),
  validateRequest(V.projectAnalytics),
  AnalyticsController.projectAnalytics,
);

router.get(
  "/organizations/:orgId/analytics",
  auth("ADMIN", "MANAGER"),
  validateRequest(V.orgAnalytics),
  AnalyticsController.orgAnalytics,
);

export const AnalyticsRoutes = router;
