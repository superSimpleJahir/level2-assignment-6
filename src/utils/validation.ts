import { z } from "zod";

// Shared Zod building blocks, so every module validates the same things the same way.

// Normalised first (trim + lowercase), then checked, so " Ava@Example.com " is accepted as "ava@example.com".
export const emailSchema = z
  .string("Email is required")
  .trim()
  .toLowerCase()
  .max(255)
  .pipe(z.email("Invalid email address"));

// bcrypt only looks at the first 72 bytes, so longer passwords are rejected instead of silently truncated.
export const passwordSchema = z
  .string("Password is required")
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be at most 72 characters")
  .regex(/[A-Za-z]/, "Password must contain at least one letter")
  .regex(/\d/, "Password must contain at least one number");

export const nameSchema = z.string().trim().min(2, "Name must be at least 2 characters").max(100);

export const uuid = (label = "id") => z.uuid(`${label} must be a valid UUID`);

// z.object({ orgId: uuid }) etc. for route params.
export const uuidParams = <K extends string>(...keys: K[]) =>
  z.object(Object.fromEntries(keys.map((k) => [k, uuid(k)])) as Record<K, ReturnType<typeof uuid>>);
