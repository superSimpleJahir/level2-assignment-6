import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { SearchService } from "./search.service";
import type { SearchQuery } from "./search.validation";

const search = catchAsync(async (req, res) => {
  const data = await SearchService.search(
    getAuthUser(req),
    getParam(req, "orgId"),
    getQuery<SearchQuery>(req),
  );
  sendResponse(res, {
    message: `${data.projects.total} project(s) and ${data.tasks.total} task(s) found`,
    data,
  });
});

export const SearchController = { search };
