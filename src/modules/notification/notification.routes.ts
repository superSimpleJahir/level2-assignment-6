import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { NotificationController } from "./notification.controller";
import { NotificationValidation as V } from "./notification.validation";

const router = Router();

router.get("/", auth(), validateRequest(V.list), NotificationController.list);
router.patch("/read-all", auth(), validateRequest(V.markAllRead), NotificationController.markAllRead);
router.patch("/:notificationId/read", auth(), validateRequest(V.markRead), NotificationController.markRead);

export const NotificationRoutes = router;
