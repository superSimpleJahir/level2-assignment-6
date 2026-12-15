import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Application } from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
import { globalErrorHandler } from "./middlewares/globalErrorHandler";
import { notFound } from "./middlewares/notFound";
import { globalLimiter } from "./middlewares/rateLimiter";
import { HealthController } from "./modules/health/health.controller";
import { PaymentController } from "./modules/payment/payment.controller";
import router from "./routes";

const app: Application = express();

// Vercel (and most hosts) sit behind one proxy; needed for correct client IPs in the rate limiter.
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(helmet());
app.use(
  cors({
    // Requests without an Origin header (Postman, curl, server-to-server) are allowed.
    origin: (origin, callback) => callback(null, !origin || env.CORS_ORIGINS.includes(origin)),
    credentials: true,
  }),
);
app.use(cookieParser());
// The Stripe signature covers the exact bytes that were sent, so the webhook gets the raw body and is
// mounted before express.json(). It is also outside the /api/v1 rate limiter: Stripe retries on 429.
app.post("/api/v1/payments/webhook", express.raw({ type: "*/*", limit: "1mb" }), PaymentController.webhook);
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));
if (env.NODE_ENV === "development") app.use(morgan("dev"));

app.get("/", HealthController.root);
app.use("/api/v1", globalLimiter, router);

app.use(notFound);
app.use(globalErrorHandler);

export default app;
