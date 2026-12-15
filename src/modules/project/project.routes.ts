import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { ProjectController } from "./project.controller";
import { ProjectValidation as V } from "./project.validation";

// Mounted at /api/v1: projects are created and listed under their organization,
// and addressed directly by id after that.
const router = Router();

router.post(
  "/organizations/:orgId/projects",
  auth("MANAGER"),
  validateRequest(V.create),
  ProjectController.create,
);
router.get("/organizations/:orgId/projects", auth(), validateRequest(V.list), ProjectController.list);

router.get("/projects/:projectId", auth(), validateRequest(V.byId), ProjectController.getById);
router.patch("/projects/:projectId", auth("MANAGER"), validateRequest(V.update), ProjectController.update);
router.delete("/projects/:projectId", auth("MANAGER"), validateRequest(V.byId), ProjectController.softDelete);
router.patch(
  "/projects/:projectId/archive",
  auth("MANAGER"),
  validateRequest(V.archive),
  ProjectController.setArchived,
);
router.post(
  "/projects/:projectId/members",
  auth("MANAGER"),
  validateRequest(V.addMembers),
  ProjectController.addMembers,
);
router.delete(
  "/projects/:projectId/members/:userId",
  auth("MANAGER"),
  validateRequest(V.removeMember),
  ProjectController.removeMember,
);

export const ProjectRoutes = router;
