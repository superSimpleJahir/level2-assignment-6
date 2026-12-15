import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { OrganizationService } from "./organization.service";
import type { ListMembersQuery, ListOrgsQuery } from "./organization.validation";

const create = catchAsync(async (req, res) => {
  const data = await OrganizationService.create(getAuthUser(req), req.body, getRequestContext(req));
  sendResponse(res, { statusCode: 201, message: "Organization created successfully", data });
});

const listMine = catchAsync(async (req, res) => {
  const { data, meta } = await OrganizationService.listMine(getAuthUser(req), getQuery<ListOrgsQuery>(req));
  sendResponse(res, { message: "Organizations retrieved successfully", meta, data });
});

const getById = catchAsync(async (req, res) => {
  const data = await OrganizationService.getById(getAuthUser(req), getParam(req, "orgId"));
  sendResponse(res, { message: "Organization retrieved successfully", data });
});

const update = catchAsync(async (req, res) => {
  const data = await OrganizationService.update(
    getAuthUser(req),
    getParam(req, "orgId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: "Organization updated successfully", data });
});

const softDelete = catchAsync(async (req, res) => {
  const data = await OrganizationService.softDelete(
    getAuthUser(req),
    getParam(req, "orgId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Organization deleted successfully", data });
});

const listMembers = catchAsync(async (req, res) => {
  const { data, meta } = await OrganizationService.listMembers(
    getAuthUser(req),
    getParam(req, "orgId"),
    getQuery<ListMembersQuery>(req),
  );
  sendResponse(res, { message: "Members retrieved successfully", meta, data });
});

const removeMember = catchAsync(async (req, res) => {
  const data = await OrganizationService.removeMember(
    getAuthUser(req),
    getParam(req, "orgId"),
    getParam(req, "userId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Member removed from the organization", data });
});

export const OrganizationController = {
  create,
  listMine,
  getById,
  update,
  softDelete,
  listMembers,
  removeMember,
};
