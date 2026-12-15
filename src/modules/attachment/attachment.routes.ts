import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { uploadAttachment } from "../../middlewares/upload";
import { validateRequest } from "../../middlewares/validateRequest";
import { AttachmentController } from "./attachment.controller";
import { AttachmentValidation as V } from "./attachment.validation";

const router = Router();

// Params are validated before multer reads the file, so a bad id is rejected without buffering 5 MB.
router.post(
  "/tasks/:taskId/attachments",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.upload),
  uploadAttachment,
  validateRequest(V.uploadFields),
  AttachmentController.upload,
);
router.get("/tasks/:taskId/attachments", auth(), validateRequest(V.list), AttachmentController.list);
router.delete(
  "/attachments/:attachmentId",
  auth("MANAGER", "MEMBER"),
  validateRequest(V.remove),
  AttachmentController.remove,
);

export const AttachmentRoutes = router;
