import { z } from "zod";
import { emailSchema, nameSchema, passwordSchema } from "../../utils/validation";

const register = z.object({
  body: z.strictObject({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
    // ADMIN is not in the enum, so self-registering as an admin is a 400.
    role: z.enum(["MANAGER", "MEMBER"], "Role must be MANAGER or MEMBER").default("MEMBER"),
  }),
});

const login = z.object({
  body: z.strictObject({
    email: emailSchema,
    password: z.string("Password is required").min(1, "Password is required").max(72),
  }),
});

export const AuthValidation = { register, login };

export type RegisterInput = z.infer<typeof register>["body"];
export type LoginInput = z.infer<typeof login>["body"];
