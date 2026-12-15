import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { SprintController } from "./sprint.controller";
import { SprintValidation as V } from "./sprint.validation";

const router = Router();

router.post(
  "/projects/:projectId/sprints",
  auth("MANAGER"),
  validateRequest(V.create),
  SprintController.create,
);
router.get("/projects/:projectId/sprints", auth(), validateRequest(V.list), SprintController.list);
router.patch("/sprints/:sprintId", auth("MANAGER"), validateRequest(V.update), SprintController.update);
router.post("/sprints/:sprintId/start", auth("MANAGER"), validateRequest(V.start), SprintController.start);
router.post(
  "/sprints/:sprintId/complete",
  auth("MANAGER"),
  validateRequest(V.complete),
  SprintController.complete,
);

export const SprintRoutes = router;
