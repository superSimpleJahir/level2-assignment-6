import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { TaskService } from "./task.service";
import type { ActivityQuery, BoardQuery, ListTasksQuery, MyAssignedQuery } from "./task.validation";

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

const myAssigned = catchAsync(async (req, res) => {
  const { data, meta } = await TaskService.myAssigned(getAuthUser(req), getQuery<MyAssignedQuery>(req));
  sendResponse(res, { message: "Your assigned tasks", meta, data });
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

const changeStatus = catchAsync(async (req, res) => {
  const data = await TaskService.changeStatus(
    getAuthUser(req),
    getParam(req, "taskId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: `Task ${data.key} moved to ${data.status}`, data });
});

const assign = catchAsync(async (req, res) => {
  const data = await TaskService.assign(
    getAuthUser(req),
    getParam(req, "taskId"),
    req.body.assigneeId,
    getRequestContext(req),
  );
  sendResponse(res, {
    message: data.assignee
      ? `Task ${data.key} assigned to ${data.assignee.name}`
      : `Task ${data.key} unassigned`,
    data,
  });
});

const move = catchAsync(async (req, res) => {
  const data = await TaskService.move(
    getAuthUser(req),
    getParam(req, "taskId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: `Task ${data.key} moved`, data });
});

const board = catchAsync(async (req, res) => {
  const data = await TaskService.board(
    getAuthUser(req),
    getParam(req, "projectId"),
    getQuery<BoardQuery>(req),
  );
  sendResponse(res, { message: "Board retrieved successfully", data });
});

const activity = catchAsync(async (req, res) => {
  const { data, meta } = await TaskService.activity(
    getAuthUser(req),
    getParam(req, "taskId"),
    getQuery<ActivityQuery>(req),
  );
  sendResponse(res, { message: "Task activity retrieved successfully", meta, data });
});

export const TaskController = {
  create,
  list,
  myAssigned,
  getById,
  update,
  softDelete,
  changeStatus,
  assign,
  move,
  board,
  activity,
};
