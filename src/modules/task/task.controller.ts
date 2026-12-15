import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { TaskService } from "./task.service";
import type { ListTasksQuery } from "./task.validation";

const create = catchAsync(async (req, res) => {
  const data = await TaskService.create(
    getAuthUser(req),
    getParam(req, "projectId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { statusCode: 201, message: `Task ${data.key} created successfully`, data });
});

const list = catchAsync(async (req, res) => {
  const { data, meta } = await TaskService.list(
    getAuthUser(req),
    getParam(req, "projectId"),
    getQuery<ListTasksQuery>(req),
  );
  sendResponse(res, { message: "Tasks retrieved successfully", meta, data });
});

const getById = catchAsync(async (req, res) => {
  const data = await TaskService.getById(getAuthUser(req), getParam(req, "taskId"));
  sendResponse(res, { message: "Task retrieved successfully", data });
});

const update = catchAsync(async (req, res) => {
  const data = await TaskService.update(
    getAuthUser(req),
    getParam(req, "taskId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: "Task updated successfully", data });
});

const softDelete = catchAsync(async (req, res) => {
  const data = await TaskService.softDelete(
    getAuthUser(req),
    getParam(req, "taskId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: `Task ${data.key} deleted successfully`, data });
});

export const TaskController = { create, list, getById, update, softDelete };
