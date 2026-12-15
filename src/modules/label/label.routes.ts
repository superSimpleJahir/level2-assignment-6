import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { LabelController } from "./label.controller";
import { LabelValidation as V } from "./label.validation";

const router = Router();

router.post(
  "/projects/:projectId/labels",
  auth("MANAGER"),
  validateRequest(V.create),
  LabelController.create,
);
router.get("/projects/:projectId/labels", auth(), validateRequest(V.list), LabelController.list);
router.delete("/labels/:labelId", auth("MANAGER"), validateRequest(V.remove), LabelController.remove);

export const LabelRoutes = router;
