import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { CommentService } from "./comment.service";
import type { ListCommentsQuery } from "./comment.validation";

const create = catchAsync(async (req, res) => {
  const data = await CommentService.create(
    getAuthUser(req),
    getParam(req, "taskId"),
    req.body,
    getRequestContext(req),
  );
  sendResponse(res, { statusCode: 201, message: "Comment added", data });
});

const list = catchAsync(async (req, res) => {
  const { data, meta } = await CommentService.list(
    getAuthUser(req),
    getParam(req, "taskId"),
    getQuery<ListCommentsQuery>(req),
  );
  sendResponse(res, { message: "Comments retrieved successfully", meta, data });
});

const update = catchAsync(async (req, res) => {
  const data = await CommentService.update(getAuthUser(req), getParam(req, "commentId"), req.body.body);
  sendResponse(res, { message: "Comment updated", data });
});

const remove = catchAsync(async (req, res) => {
  const data = await CommentService.remove(
    getAuthUser(req),
    getParam(req, "commentId"),
    getRequestContext(req),
  );
  sendResponse(res, { message: "Comment deleted", data });
});

export const CommentController = { create, list, update, remove };
