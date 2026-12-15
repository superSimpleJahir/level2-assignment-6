import { z } from "zod";
import { nameSchema } from "../../utils/validation";

// Email and role can't be changed here: email is the login identity, role is admin-only.
const updateMe = z.object({
  body: z.strictObject({ name: nameSchema }),
});

export const UserValidation = { updateMe };

export type UpdateMeInput = z.infer<typeof updateMe>["body"];
