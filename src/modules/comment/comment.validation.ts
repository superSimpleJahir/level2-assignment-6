import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { uuidParams } from "../../utils/validation";

const body = z.string("Comment body is required").trim().min(1, "Comment can't be empty").max(5000);

const create = z.object({
  params: uuidParams("taskId"),
  body: z.strictObject({
    body,
    // Who to notify. Ids that aren't members of the project are ignored.
    mentionedUserIds: z
      .array(z.uuid("Each mentioned user id must be a valid UUID"))
      .max(20, "At most 20 mentions per comment")
      .transform((ids) => [...new Set(ids)])
      .optional(),
  }),
});

const list = z.object({
  params: uuidParams("taskId"),
  query: z.object({ ...paginationQuery, sortOrder: z.enum(["asc", "desc"]).default("asc") }),
});

const update = z.object({ params: uuidParams("commentId"), body: z.strictObject({ body }) });

const remove = z.object({ params: uuidParams("commentId") });

export const CommentValidation = { create, list, update, remove };

export type CreateCommentInput = z.infer<typeof create>["body"];
export type ListCommentsQuery = z.infer<typeof list>["query"];
