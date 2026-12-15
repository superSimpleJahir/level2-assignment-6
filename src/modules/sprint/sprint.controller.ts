import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { SprintService } from "./sprint.service";
import type { ListSprintsQuery } from "./sprint.validation";

const create = catchAsync(async (req, res) => {
  const data = await SprintService.create(
    getAuthUser(req),
    getParam(req, "projectId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { statusCode: 201, message: "Sprint created successfully", data });
});

const list = catchAsync(async (req, res) => {
  const data = await SprintService.list(
    getAuthUser(req),
    getParam(req, "projectId"),
    getQuery<ListSprintsQuery>(req),
  );
  sendResponse(res, { message: "Sprints retrieved successfully", data });
});

const update = catchAsync(async (req, res) => {
  const data = await SprintService.update(getAuthUser(req), getParam(req, "sprintId"), req.body);
  sendResponse(res, { message: "Sprint updated successfully", data });
});

const start = catchAsync(async (req, res) => {
  const data = await SprintService.start(getAuthUser(req), getParam(req, "sprintId"), getRequestContext(req));
  sendResponse(res, { message: "Sprint started", data });
});

const complete = catchAsync(async (req, res) => {
  const data = await SprintService.complete(
    getAuthUser(req),
    getParam(req, "sprintId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: "Sprint completed", data });
});

export const SprintController = { create, list, update, start, complete };
