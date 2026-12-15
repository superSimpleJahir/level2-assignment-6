import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { effectivePlan } from "../../utils/plan";
import { publicUserSelect } from "../../utils/selects";
import type { UpdateMeInput } from "./user.validation";

const getMe = async (userId: string) => {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: {
      ...publicUserSelect,
      password: true,
      googleId: true,
      memberships: {
        where: { organization: { deletedAt: null } },
        orderBy: { joinedAt: "asc" },
        select: {
          joinedAt: true,
          organization: {
            select: { id: true, name: true, slug: true, plan: true, planExpiresAt: true, ownerId: true },
          },
        },
      },
    },
  });
  if (!user) throw new AppError(404, "User not found");

  const { password, googleId, memberships, ...profile } = user;
  return {
    ...profile,
    // Booleans only: the hash and the Google id never leave the server.
    hasPassword: password !== null,
    googleLinked: googleId !== null,
    organizations: memberships.map(({ joinedAt, organization: org }) => ({
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: effectivePlan(org),
      isOwner: org.ownerId === userId,
      joinedAt,
    })),
  };
};

const updateMe = (userId: string, input: UpdateMeInput) =>
  prisma.user.update({ where: { id: userId }, data: { name: input.name }, select: publicUserSelect });

export const UserService = { getMe, updateMe };
