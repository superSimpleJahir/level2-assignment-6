import { requireFile } from "../../middlewares/upload";
import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { AttachmentService } from "./attachment.service";

const upload = catchAsync(async (req, res) => {
  const data = await AttachmentService.upload(
    getAuthUser(req),
    getParam(req, "taskId"),
    requireFile(req.file, "file"),
    getRequestContext(req),
  );
  sendResponse(res, { statusCode: 201, message: "File uploaded", data });
});

const list = catchAsync(async (req, res) => {
  const data = await AttachmentService.list(getAuthUser(req), getParam(req, "taskId"));
  sendResponse(res, { message: "Attachments retrieved successfully", data });
});

const remove = catchAsync(async (req, res) => {
  const data = await AttachmentService.remove(
    getAuthUser(req),
    getParam(req, "attachmentId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Attachment deleted", data });
});

export const AttachmentController = { upload, list, remove };
