import { uploadBuffer } from "../../lib/cloudinary";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/AppError";
import { cacheKeys, invalidate } from "../../utils/cache";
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

const updateMe = async (userId: string, input: UpdateMeInput) => {
  const user = await prisma.user.update({
    where: { id: userId },
    data: { name: input.name },
    select: publicUserSelect,
  });
  // The auth middleware caches the name (req.user.name), so drop the cached copy.
  await invalidate(cacheKeys.authUser(userId));
  return user;
};

// One avatar per user: the Cloudinary public id is fixed, so a new upload overwrites the old file.
// Cloudinary crops it to a 256×256 square around the face.
const updateAvatar = async (userId: string, file: Express.Multer.File) => {
  const stored = await uploadBuffer({
    buffer: file.buffer,
    mimeType: file.mimetype,
    fileName: file.originalname,
    folder: "sprintdesk/avatars",
    publicId: `user-${userId}`,
    overwrite: true,
    transformation: [{ width: 256, height: 256, crop: "fill", gravity: "face" }],
  });
  return prisma.user.update({
    where: { id: userId },
    data: { avatarUrl: stored.secure_url },
    select: publicUserSelect,
  });
};

export const UserService = { getMe, updateMe, updateAvatar };
