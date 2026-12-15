import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { checkoutLimiter } from "../../middlewares/rateLimiter";
import { validateRequest } from "../../middlewares/validateRequest";
import { PaymentController } from "./payment.controller";
import { PaymentValidation as V } from "./payment.validation";

// POST /payments/webhook is not here: it needs the raw body, so app.ts mounts it before express.json().
const router = Router();

router.get("/plans", PaymentController.plans);
router.post(
  "/checkout",
  auth("MANAGER"),
  checkoutLimiter,
  validateRequest(V.checkout),
  PaymentController.checkout,
);
// Stripe redirects the browser here, so these two are public. The session / payment id is the key.
router.get("/success", validateRequest(V.success), PaymentController.success);
router.get("/cancel", validateRequest(V.cancel), PaymentController.cancel);
router.get("/my", auth("MANAGER"), validateRequest(V.listMine), PaymentController.listMine);
router.get("/:paymentId", auth("ADMIN", "MANAGER"), validateRequest(V.byId), PaymentController.getById);

export const PaymentRoutes = router;
