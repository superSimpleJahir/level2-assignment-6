import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { ProjectService } from "./project.service";
import type { ListProjectsQuery } from "./project.validation";

const create = catchAsync(async (req, res) => {
  const data = await ProjectService.create(
    getAuthUser(req),
    getParam(req, "orgId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { statusCode: 201, message: "Project created successfully", data });
});

const list = catchAsync(async (req, res) => {
  const { data, meta } = await ProjectService.list(
    getAuthUser(req),
    getParam(req, "orgId"),
    getQuery<ListProjectsQuery>(req),
  );
  sendResponse(res, { message: "Projects retrieved successfully", meta, data });
});

const getById = catchAsync(async (req, res) => {
  const data = await ProjectService.getById(getAuthUser(req), getParam(req, "projectId"));
  sendResponse(res, { message: "Project retrieved successfully", data });
});

const update = catchAsync(async (req, res) => {
  const data = await ProjectService.update(
    getAuthUser(req),
    getParam(req, "projectId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: "Project updated successfully", data });
});

const softDelete = catchAsync(async (req, res) => {
  const data = await ProjectService.softDelete(
    getAuthUser(req),
    getParam(req, "projectId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Project deleted successfully", data });
});

const setArchived = catchAsync(async (req, res) => {
  const data = await ProjectService.setArchived(
    getAuthUser(req),
    getParam(req, "projectId"),
    req.body.archived,
    getRequestContext(req),
  );
  sendResponse(res, {
    message: data.status === "ARCHIVED" ? "Project archived" : "Project unarchived",
    data,
  });
});

const addMembers = catchAsync(async (req, res) => {
  const data = await ProjectService.addMembers(
    getAuthUser(req),
    getParam(req, "projectId"),
    req.body.userIds,
    getRequestContext(req),
  );
  sendResponse(res, {
    statusCode: data.added.length ? 201 : 200,
    message: data.added.length
      ? `${data.added.length} member(s) added to the project`
      : "No new members added",
    data,
  });
});

const removeMember = catchAsync(async (req, res) => {
  const data = await ProjectService.removeMember(
    getAuthUser(req),
    getParam(req, "projectId"),
    getParam(req, "userId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Member removed from the project", data });
});

export const ProjectController = {
  create,
  list,
  getById,
  update,
  softDelete,
  setArchived,
  addMembers,
  removeMember,
};
