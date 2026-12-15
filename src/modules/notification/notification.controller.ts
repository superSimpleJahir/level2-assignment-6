import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { NotificationService } from "./notification.service";
import type { ListNotificationsQuery } from "./notification.validation";

const list = catchAsync(async (req, res) => {
  const { data, meta } = await NotificationService.list(
    getAuthUser(req).id,
    getQuery<ListNotificationsQuery>(req),
  );
  sendResponse(res, { message: "Notifications retrieved successfully", meta, data });
});

const markRead = catchAsync(async (req, res) => {
  const data = await NotificationService.markRead(getAuthUser(req).id, getParam(req, "notificationId"));
  sendResponse(res, { message: "Notification marked as read", data });
});

const markAllRead = catchAsync(async (req, res) => {
  const data = await NotificationService.markAllRead(getAuthUser(req).id);
  sendResponse(res, { message: "All notifications marked as read", data });
});

export const NotificationController = { list, markRead, markAllRead };
