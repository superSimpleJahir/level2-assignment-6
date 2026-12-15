import type { NotificationType, Prisma, PrismaClient } from "@prisma/client";

type Db = Prisma.TransactionClient | PrismaClient;

export type NotificationInput = {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  // Ids for deep links, e.g. { taskId, projectId }.
  data?: Prisma.InputJsonValue;
};

// In-app notifications, written inside the caller's transaction. Nobody is notified about their
// own action (excludeUserId), and one call never notifies the same user twice.
export const createNotifications = async (
  db: Db,
  items: NotificationInput[],
  options: { excludeUserId?: string } = {},
): Promise<number> => {
  const seen = new Set<string>();
  const rows = items.filter((item) => {
    if (item.userId === options.excludeUserId || seen.has(item.userId)) return false;
    seen.add(item.userId);
    return true;
  });
  if (!rows.length) return 0;
  const { count } = await db.notification.createMany({ data: rows });
  return count;
};
