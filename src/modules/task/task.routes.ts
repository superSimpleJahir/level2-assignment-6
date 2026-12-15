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
router.get("/projects/:projectId/board", auth(), validateRequest(V.board), TaskController.board);

// Before /tasks/:taskId, so "my-assigned" isn't read as a task id.
router.get(
  "/tasks/my-assigned",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.myAssigned),
  TaskController.myAssigned,
);
router.get("/tasks/:taskId", auth(), validateRequest(V.byId), TaskController.getById);
router.patch("/tasks/:taskId", auth("MANAGER", "MEMBER"), validateRequest(V.update), TaskController.update);
router.delete(
  "/tasks/:taskId",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.byId),
  TaskController.softDelete,
);

router.patch(
  "/tasks/:taskId/status",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.changeStatus),
  TaskController.changeStatus,
);
router.patch("/tasks/:taskId/assign", auth("MANAGER"), validateRequest(V.assign), TaskController.assign);
router.patch("/tasks/:taskId/move", auth("MANAGER", "MEMBER"), validateRequest(V.move), TaskController.move);
router.get("/tasks/:taskId/activity", auth(), validateRequest(V.activity), TaskController.activity);

export const TaskRoutes = router;
