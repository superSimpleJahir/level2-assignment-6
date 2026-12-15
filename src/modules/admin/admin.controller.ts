import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { AdminService } from "./admin.service";
import type {
  ListAuditLogsQuery,
  ListOrganizationsQuery,
  ListPaymentsQuery,
  ListUsersQuery,
} from "./admin.validation";

const dashboardStats = catchAsync(async (_req, res) => {
  const { data, cached } = await AdminService.dashboardStats();
  sendResponse(res, { message: "Dashboard stats retrieved successfully", meta: { cached }, data });
});

const listUsers = catchAsync(async (req, res) => {
  const { data, meta } = await AdminService.listUsers(getQuery<ListUsersQuery>(req));
  sendResponse(res, { message: "Users retrieved successfully", meta, data });
});

const updateRole = catchAsync(async (req, res) => {
  const data = await AdminService.updateRole(
    getAuthUser(req),
    getParam(req, "userId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { message: `User role changed to ${data.role}`, data });
});

const updateStatus = catchAsync(async (req, res) => {
  const data = await AdminService.updateStatus(
    getAuthUser(req),
    getParam(req, "userId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, {
    message: data.status === "SUSPENDED" ? "User suspended and signed out" : "User reactivated",
    data,
  });
});

const listOrganizations = catchAsync(async (req, res) => {
  const { data, meta } = await AdminService.listOrganizations(getQuery<ListOrganizationsQuery>(req));
  sendResponse(res, { message: "Organizations retrieved successfully", meta, data });
});

const listPayments = catchAsync(async (req, res) => {
  const { data, meta } = await AdminService.listPayments(getQuery<ListPaymentsQuery>(req));
  sendResponse(res, { message: "Payments retrieved successfully", meta, data });
});

const listAuditLogs = catchAsync(async (req, res) => {
  const { data, meta } = await AdminService.listAuditLogs(getQuery<ListAuditLogsQuery>(req));
  sendResponse(res, { message: "Audit logs retrieved successfully", meta, data });
});

export const AdminController = {
  dashboardStats,
  listUsers,
  updateRole,
  updateStatus,
  listOrganizations,
  listPayments,
  listAuditLogs,
};
