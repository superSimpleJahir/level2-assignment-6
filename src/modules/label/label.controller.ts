import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { LabelService } from "./label.service";

const create = catchAsync(async (req, res) => {
  const data = await LabelService.create(getAuthUser(req), getParam(req, "projectId"), req.body);
  sendResponse(res, { statusCode: 201, message: "Label created successfully", data });
});

const list = catchAsync(async (req, res) => {
  const data = await LabelService.list(getAuthUser(req), getParam(req, "projectId"));
  sendResponse(res, { message: "Labels retrieved successfully", data });
});

const remove = catchAsync(async (req, res) => {
  const data = await LabelService.remove(getAuthUser(req), getParam(req, "labelId"));
  sendResponse(res, { message: "Label deleted successfully", data });
});

export const LabelController = { create, list, remove };
