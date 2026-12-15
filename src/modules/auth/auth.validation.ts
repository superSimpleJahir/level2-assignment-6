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

// The refresh token can come from the httpOnly cookie (browsers) or the body (Postman / mobile).
const refreshToken = z.object({
  body: z.strictObject({ refreshToken: z.string().min(1).max(256).optional() }).optional(),
});

const changePassword = z.object({
  body: z
    .strictObject({
      currentPassword: z.string("Current password is required").min(1).max(72),
      newPassword: passwordSchema,
    })
    .refine((d) => d.currentPassword !== d.newPassword, {
      message: "New password must be different from the current password",
      path: ["newPassword"],
    }),
});

// New Google accounts become MEMBER unless the flow is started with ?role=MANAGER.
const googleStart = z.object({
  query: z.object({
    role: z.enum(["MANAGER", "MEMBER"], "Role must be MANAGER or MEMBER").default("MEMBER"),
  }),
});

// Google adds extra params (scope, authuser, prompt ...); unknown ones are stripped, not rejected.
const googleCallback = z.object({
  query: z.object({
    code: z.string().min(1).max(2048).optional(),
    state: z.string().min(1).max(2048).optional(),
    error: z.string().max(200).optional(),
  }),
});

export const AuthValidation = { register, login, refreshToken, changePassword, googleStart, googleCallback };

export type RegisterInput = z.infer<typeof register>["body"];
export type LoginInput = z.infer<typeof login>["body"];
export type ChangePasswordInput = z.infer<typeof changePassword>["body"];
