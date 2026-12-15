import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { AdminController } from "./admin.controller";
import { AdminValidation as V } from "./admin.validation";

// Every route here is ADMIN only.
const router = Router();
router.use(auth("ADMIN"));

router.get("/dashboard-stats", AdminController.dashboardStats);
router.get("/users", validateRequest(V.listUsers), AdminController.listUsers);
router.patch("/users/:userId/role", validateRequest(V.updateRole), AdminController.updateRole);
router.patch("/users/:userId/status", validateRequest(V.updateStatus), AdminController.updateStatus);
router.get("/organizations", validateRequest(V.listOrganizations), AdminController.listOrganizations);
router.get("/payments", validateRequest(V.listPayments), AdminController.listPayments);
router.get("/audit-logs", validateRequest(V.listAuditLogs), AdminController.listAuditLogs);

export const AdminRoutes = router;
