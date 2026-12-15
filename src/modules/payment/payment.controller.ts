import { catchAsync } from "../../utils/catchAsync";
import { getAuthUser, getParam, getQuery, getRequestContext } from "../../utils/requestContext";
import { sendResponse } from "../../utils/sendResponse";
import { PaymentService } from "./payment.service";
import type { ListMyPaymentsQuery } from "./payment.validation";

const plans = catchAsync(async (_req, res) => {
  sendResponse(res, { message: "Plans retrieved successfully", data: PaymentService.plans() });
});

const checkout = catchAsync(async (req, res) => {
  const data = await PaymentService.checkout(getAuthUser(req), req.body, getRequestContext(req));
  sendResponse(res, {
    statusCode: 201,
    message: "Checkout session created. Open checkoutUrl to pay with Stripe",
    data,
  });
});

const webhook = catchAsync(async (req, res) => {
  const data = await PaymentService.handleWebhook(req.body, req.get("stripe-signature"));
  sendResponse(res, {
    message: data.duplicate ? "Event already processed" : "Webhook processed",
    data,
  });
});

const success = catchAsync(async (req, res) => {
  const data = await PaymentService.verifySuccess(getQuery<{ session_id: string }>(req).session_id);
  const paid = data.payment.status === "PAID";
  sendResponse(res, {
    message: paid
      ? `Payment verified. ${data.organization.name} is on PRO until ${data.organization.planExpiresAt?.toISOString().slice(0, 10)}`
      : `Payment is ${data.payment.status}. Check again with GET /api/v1/payments/${data.payment.id}`,
    data,
  });
});

const cancel = catchAsync(async (req, res) => {
  const data = await PaymentService.cancel(getQuery<{ paymentId: string }>(req).paymentId);
  const status = data.payment.status;
  sendResponse(res, {
    message:
      status === "CANCELLED"
        ? data.changed
          ? "Payment cancelled. You have not been charged"
          : "Payment was already cancelled"
        : `Payment is ${status}`,
    data,
  });
});

const listMine = catchAsync(async (req, res) => {
  const { data, meta } = await PaymentService.listMine(getAuthUser(req), getQuery<ListMyPaymentsQuery>(req));
  sendResponse(res, { message: "Payments retrieved successfully", meta, data });
});

const getById = catchAsync(async (req, res) => {
  const data = await PaymentService.getById(getAuthUser(req), getParam(req, "paymentId"));
  sendResponse(res, { message: "Payment retrieved successfully", data });
});

export const PaymentController = { plans, checkout, webhook, success, cancel, listMine, getById };
