import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { TaskController } from "./task.controller";
import { TaskValidation as V } from "./task.validation";

const router = Router();

router.post(
  "/projects/:projectId/tasks",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.create),
  TaskController.create,
);
router.get("/projects/:projectId/tasks", auth(), validateRequest(V.list), TaskController.list);

router.get("/tasks/:taskId", auth(), validateRequest(V.byId), TaskController.getById);
router.patch("/tasks/:taskId", auth("MANAGER", "MEMBER"), validateRequest(V.update), TaskController.update);
router.delete(
  "/tasks/:taskId",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.byId),
  TaskController.softDelete,
);

export const TaskRoutes = router;
