const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const {
  verifyCheckoutSignature,
  verifyWebhookSignature,
} = require("../utils/signature");
const service = require("../services/payment.service");
const { successResponse, errorResponse } = require("../utils/apiResponse");

const sendError = (res, status, code, message) =>
  errorResponse(res, message, status, [{ code }]);

/** Wraps a handler so every unexpected error is logged and answered the same way. */
const handle = (label, status, code, message, fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (err) {
    console.error(`${label}:`, err);
    return sendError(res, status, code, message);
  }
};

const summary = async (userId) => {
  const s = await Subscription.effective(userId);
  return {
    plan: s.plan,
    billing: s.billing,
    status: s.status,
    expiresAt: s.expiresAt,
  };
};

const respond = async (res, userId, state) => {
  if (state === "paid") {
    return successResponse(res, "Payment successful", {
      state,
      ...(await summary(userId)),
    });
  }
  if (state === "failed")
    return sendError(res, 402, "PAYMENT_FAILED", "The payment failed");
  if (state === "refunded")
    return sendError(res, 409, "PAYMENT_REFUNDED", "This payment was refunded");
  return successResponse(
    res,
    "Payment is not confirmed yet",
    { state: "pending" },
    202,
  );
};

// POST /api/payments/order   { planId, billing }
exports.createOrder = handle(
  "createOrder",
  502,
  "ORDER_FAILED",
  "Could not start the payment. Please try again.",
  async (req, res) => {
    const { planId, billing } = req.body || {};
    if (
      !["pro", "premium"].includes(planId) ||
      !["monthly", "yearly"].includes(billing)
    ) {
      return sendError(
        res,
        400,
        "INVALID_PLAN",
        "Invalid plan or billing cycle",
      );
    }

    const plan = PLANS[planId];
    const current = await Subscription.effective(req.user.id);
    if (PLANS[current.plan].rank > plan.rank) {
      return sendError(
        res,
        409,
        "PLAN_ALREADY_HIGHER",
        `You already have ${PLANS[current.plan].name}`,
      );
    }

    const amount = plan.price[billing] * 100; // paise
    const order = await service.createOrder({
      userId: req.user.id,
      planId,
      billing,
      amount,
    });

    return successResponse(
      res,
      "Order created",
      {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        description: `Career OS ${plan.name} (${billing})`,
      },
      201,
    );
  },
);

// POST /api/payments/verify
exports.verify = handle(
  "verify",
  500,
  "VERIFY_ERROR",
  "We could not confirm the payment yet",
  async (req, res) => {
    const {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    } = req.body || {};
    if (
      ![orderId, paymentId, signature].every((v) => typeof v === "string" && v)
    ) {
      return sendError(res, 400, "INVALID_REQUEST", "Missing payment details");
    }

    const payment = await Payment.findOne({ orderId, user: req.user.id });
    if (!payment)
      return sendError(res, 404, "ORDER_NOT_FOUND", "Order not found");

    const valid = verifyCheckoutSignature({
      orderId,
      paymentId,
      signature,
      secret: process.env.RAZORPAY_KEY_SECRET,
    });
    if (!valid)
      return sendError(
        res,
        400,
        "SIGNATURE_MISMATCH",
        "Payment verification failed",
      );

    return respond(res, req.user.id, await service.settle(payment, paymentId));
  },
);

// GET /api/payments/status/:orderId
exports.status = handle(
  "status",
  500,
  "STATUS_ERROR",
  "Could not check the payment",
  async (req, res) => {
    const payment = await Payment.findOne({
      orderId: req.params.orderId,
      user: req.user.id,
    });
    if (!payment)
      return sendError(res, 404, "ORDER_NOT_FOUND", "Order not found");
    return respond(res, req.user.id, await service.reconcile(payment));
  },
);

// POST /api/payments/webhook  (mounted with express.raw in app.js)
// A non-2xx response makes Razorpay retry.
exports.webhook = handle(
  "webhook",
  500,
  "WEBHOOK_ERROR",
  "Webhook error",
  async (req, res) => {
    const valid = verifyWebhookSignature({
      rawBody: req.body,
      signature: req.headers["x-razorpay-signature"],
      secret: process.env.RAZORPAY_WEBHOOK_SECRET,
    });
    if (!valid)
      return sendError(res, 400, "SIGNATURE_MISMATCH", "Invalid signature");

    await service.handleEvent(JSON.parse(req.body.toString("utf8")));
    return successResponse(res, "Received");
  },
);

// GET /api/payments/me
exports.me = handle(
  "me",
  500,
  "FETCH_ERROR",
  "Could not load your subscription",
  async (req, res) => {
    const [subscription, payments] = await Promise.all([
      summary(req.user.id),
      Payment.find({ user: req.user.id, status: { $ne: "created" } })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("orderId paymentId plan billing amount status paidAt createdAt")
        .lean(),
    ]);
    return successResponse(res, "Subscription fetched", {
      subscription,
      payments,
    });
  },
);
