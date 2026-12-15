import { z } from "zod";
import { paginationQuery } from "../../utils/pagination";
import { PLAN_DURATIONS } from "../../utils/plan";
import { uuid, uuidParams } from "../../utils/validation";

const PAYMENT_STATUSES = ["PENDING", "PAID", "FAILED", "CANCELLED"] as const;

const months = z.literal([...PLAN_DURATIONS], `months must be one of: ${PLAN_DURATIONS.join(", ")}`);

// Strict: the client chooses only the organization and the duration. An `amount`, `currency` or
// `plan` field is rejected (400); the price is always computed on the server.
const checkout = z.object({
  body: z.strictObject({
    organizationId: uuid("organizationId"),
    months,
  }),
});

// Stripe's success_url: ?session_id={CHECKOUT_SESSION_ID}
const success = z.object({
  query: z.object({
    session_id: z
      .string("session_id is required")
      .trim()
      .regex(/^cs_[A-Za-z0-9_]+$/, "session_id must be a Stripe Checkout Session id (cs_...)")
      .max(255),
  }),
});

// Stripe's cancel_url: ?paymentId=<uuid>
const cancel = z.object({ query: z.object({ paymentId: uuid("paymentId") }) });

const listMine = z.object({
  query: z.object({
    ...paginationQuery,
    status: z.enum(PAYMENT_STATUSES).optional(),
    organizationId: uuid("organizationId").optional(),
    sortBy: z.enum(["createdAt", "amount", "paidAt"]).default("createdAt"),
  }),
});

const byId = z.object({ params: uuidParams("paymentId") });

export const PaymentValidation = { checkout, success, cancel, listMine, byId };

export type CheckoutInput = z.infer<typeof checkout>["body"];
export type ListMyPaymentsQuery = z.infer<typeof listMine>["query"];
