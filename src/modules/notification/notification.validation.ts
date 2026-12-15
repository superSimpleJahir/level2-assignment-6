import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { uuidParams } from "../../utils/validation";

const list = z.object({
  query: z.object({
    ...paginationQuery,
    unread: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
  }),
});

const markRead = z.object({ params: uuidParams("notificationId"), body: z.strictObject({}).optional() });

const markAllRead = z.object({ body: z.strictObject({}).optional() });

export const NotificationValidation = { list, markRead, markAllRead };

export type ListNotificationsQuery = z.infer<typeof list>["query"];
