import { requireFile } from "../../middlewares/upload";
import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { UserService } from "./user.service";

const getMe = catchAsync(async (req, res) => {
  const data = await UserService.getMe(getAuthUser(req).id);
  sendResponse(res, { message: "Profile retrieved successfully", data });
});

const updateMe = catchAsync(async (req, res) => {
  const data = await UserService.updateMe(getAuthUser(req).id, req.body);
  sendResponse(res, { message: "Profile updated successfully", data });
});

const updateAvatar = catchAsync(async (req, res) => {
  const data = await UserService.updateAvatar(getAuthUser(req).id, requireFile(req.file, "avatar"));
  sendResponse(res, { message: "Avatar updated successfully", data });
});

export const UserController = { getMe, updateMe, updateAvatar };
