import { z } from "zod";
import { nameSchema } from "../../utils/validation";

// Email and role can't be changed here: email is the login identity, role is admin-only.
const updateMe = z.object({
  body: z.strictObject({ name: nameSchema }),
});

// multipart/form-data: the image is checked by the upload middleware; no other field is accepted.
const updateAvatar = z.object({ body: z.strictObject({}).optional() });

export const UserValidation = { updateMe, updateAvatar };

export type UpdateMeInput = z.infer<typeof updateMe>["body"];
