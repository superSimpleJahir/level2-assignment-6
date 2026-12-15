import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { CommentController } from "./comment.controller";
import { CommentValidation as V } from "./comment.validation";

const router = Router();

router.post(
  "/tasks/:taskId/comments",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.create),
  CommentController.create,
);
router.get("/tasks/:taskId/comments", auth(), validateRequest(V.list), CommentController.list);
router.patch(
  "/comments/:commentId",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.update),
  CommentController.update,
);
router.delete(
  "/comments/:commentId",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.remove),
  CommentController.remove,
);

export const CommentRoutes = router;
