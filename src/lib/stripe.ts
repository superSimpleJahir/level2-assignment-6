import Stripe from "stripe";
import { env } from "../config/env";
import { AppError } from "../utils/AppError";

let client: Stripe | undefined;

// The .env.example placeholders ("sk_test_", "whsec_") count as "not set".
const isRealKey = (value: string | undefined, prefix: string): value is string =>
  !!value && value.startsWith(prefix) && value.length > prefix.length + 8;

// Created lazily, so the API boots (and every other route works) without Stripe keys.
export const getStripe = (): Stripe => {
  if (!isRealKey(env.STRIPE_SECRET_KEY, "sk_")) {
    throw new AppError(503, "Payments are not configured on this server");
  }
  client ??= new Stripe(env.STRIPE_SECRET_KEY, {
    // Serverless functions are short-lived: fail fast instead of hanging until the platform timeout.
    timeout: 15_000,
    maxNetworkRetries: 2,
    appInfo: { name: "SprintDesk API" },
  });
  return client;
};

export const isStripeConfigured = () => isRealKey(env.STRIPE_SECRET_KEY, "sk_");

export const getWebhookSecret = (): string => {
  if (!isRealKey(env.STRIPE_WEBHOOK_SECRET, "whsec_")) {
    throw new AppError(503, "Stripe webhooks are not configured on this server");
  }
  return env.STRIPE_WEBHOOK_SECRET;
};

// Verifies the `stripe-signature` header over the exact raw bytes Stripe sent.
// A bad signature throws StripeSignatureVerificationError, which globalErrorHandler turns into 400.
// Webhooks need only the signing secret, not the API key, so this works with a webhook secret alone.
export const constructWebhookEvent = (rawBody: Buffer, signature: string): Stripe.Event =>
  Stripe.webhooks.constructEvent(rawBody, signature, getWebhookSecret());

export type { Stripe };
