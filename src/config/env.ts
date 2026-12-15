import "dotenv/config";
import { z } from "zod";

// Empty strings in .env ("GOOGLE_CLIENT_ID=") are treated as "not set".
const optional = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  API_URL: z.url().default("http://localhost:5000"),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000")
    .transform((v) =>
      v
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_URL: z.string().min(1, "DIRECT_URL is required (use the same value as DATABASE_URL locally)"),
  REDIS_URL: optional,

  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  JWT_STATE_SECRET: z.string().min(32, "JWT_STATE_SECRET must be at least 32 characters"),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(14).default(12),

  // Integrations. Each one is checked where it is used, so the API still boots without them.
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_REDIRECT_URI: optional,
  SMTP_USER: optional,
  GOOGLE_APP_PASSWORD: optional,
  MAIL_FROM: optional,
  CLOUDINARY_CLOUD_NAME: optional,
  CLOUDINARY_API_KEY: optional,
  CLOUDINARY_API_SECRET: optional,
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  PRO_PRICE_PER_MONTH_CENTS: z.coerce.number().int().positive().default(900),

  ADMIN_EMAIL: z.email().default("admin@sprintdesk.com"),
  ADMIN_PASSWORD: z.string().min(8).default("Admin@12345"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Fail fast with a readable list instead of crashing later inside a request.
  const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  console.error(`\n❌ Invalid environment variables:\n${problems}\n`);
  throw new Error("Invalid environment variables");
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
