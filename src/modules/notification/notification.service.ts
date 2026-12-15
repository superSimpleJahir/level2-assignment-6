import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { buildMeta } from "../../utils/pagination";
import type { ListNotificationsQuery } from "./notification.validation";

const notificationSelect = {
  id: true,
  type: true,
  title: true,
  message: true,
  data: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

// Newest first. meta.unreadCount is always the total unread, whatever the filter.
const list = async (userId: string, query: ListNotificationsQuery) => {
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(query.unread === true ? { readAt: null } : {}),
    ...(query.unread === false ? { readAt: { not: null } } : {}),
  };
  const [total, unreadCount, data] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { userId, readAt: null } }),
    prisma.notification.findMany({
      where,
      orderBy: [{ createdAt: query.sortOrder }, { id: "asc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: notificationSelect,
    }),
  ]);
  return { data, meta: { ...buildMeta(total, query.page, query.limit), unreadCount } };
};

// Someone else's notification answers 404, so ids can't be probed.
const markRead = async (userId: string, notificationId: string) => {
  const notification = await prisma.notification.findFirst({
    where: { id: notificationId, userId },
    select: { id: true, readAt: true },
  });
  if (!notification) throw new AppError(404, "Notification not found");
  if (notification.readAt) {
    return prisma.notification.findUniqueOrThrow({
      where: { id: notificationId },
      select: notificationSelect,
    });
  }
  return prisma.notification.update({
    where: { id: notificationId },
    data: { readAt: new Date() },
    select: notificationSelect,
  });
};

const markAllRead = async (userId: string) => {
  const { count } = await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return { markedAsRead: count };
};

export const NotificationService = { list, markRead, markAllRead };
