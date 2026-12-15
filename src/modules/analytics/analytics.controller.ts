import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { AnalyticsService } from "./analytics.service";

const projectAnalytics = catchAsync(async (req, res) => {
  const { data, cached } = await AnalyticsService.projectAnalytics(
    getAuthUser(req),
    getParam(req, "projectId"),
  );
  sendResponse(res, { message: "Project analytics retrieved successfully", meta: { cached }, data });
});

const orgAnalytics = catchAsync(async (req, res) => {
  const { data, cached } = await AnalyticsService.orgAnalytics(getAuthUser(req), getParam(req, "orgId"));
  sendResponse(res, { message: "Organization analytics retrieved successfully", meta: { cached }, data });
});

export const AnalyticsController = { projectAnalytics, orgAnalytics };
