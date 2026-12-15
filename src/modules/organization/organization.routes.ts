import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { OrganizationController } from "./organization.controller";
import { OrganizationValidation as V } from "./organization.validation";

const router = Router();

router.post("/", auth("MANAGER"), validateRequest(V.create), OrganizationController.create);
router.get("/", auth("MANAGER", "MEMBER"), validateRequest(V.list), OrganizationController.listMine);
router.get("/:orgId", auth(), validateRequest(V.byId), OrganizationController.getById);
router.patch("/:orgId", auth("MANAGER"), validateRequest(V.update), OrganizationController.update);
router.delete("/:orgId", auth("MANAGER"), validateRequest(V.byId), OrganizationController.softDelete);
router.get("/:orgId/members", auth(), validateRequest(V.listMembers), OrganizationController.listMembers);
router.delete(
  "/:orgId/members/:userId",
  auth("MANAGER"),
  validateRequest(V.removeMember),
  OrganizationController.removeMember,
);

export const OrganizationRoutes = router;
