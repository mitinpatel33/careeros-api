const {
  createOrder,
  settle,
  reconcile,
  handleWebhook,
} = require("../services/payment.service");
const { quote, PricingError } = require("../services/pricing.service");
const {
  verifyCheckoutSignature,
  verifyWebhookSignature,
} = require("../utils/signature");
const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const { FREE, PREMIUM } = require("../config/templates");
const { successResponse, errorResponse } = require("../utils/apiResponse");
const getUserId = require("../utils/getUserId");

const unauthorized = (res) =>
  errorResponse(res, "Unauthorized", 401, [{ code: "UNAUTHORIZED" }]);

const fail = (res, err, code, message, status = 500) =>
  err instanceof PricingError
    ? errorResponse(res, err.message, err.status, [{ code: err.code }])
    : errorResponse(res, message, status, [{ code }]);

const publicQuote = (q) => ({
  planId: q.planId,
  billing: q.billing,
  kind: q.kind,
  currency: q.currency,
  baseAmount: q.baseAmount,
  creditAmount: q.creditAmount,
  amount: q.amount,
  currentPlan: q.currentPlan,
  expiresAt: q.expiresAt,
});

const paymentPayload = (state, payment, subscription) => ({
  state,
  status: state,
  orderId: payment.orderId,
  plan: payment.plan,
  billing: payment.billing,
  expiresAt: subscription?.expiresAt,
  subscription,
});

const isStr = (v) => typeof v === "string" && v.length > 0 && v.length < 100;

// GET /api/payments/plans (public)
exports.getPlans = (req, res) =>
  successResponse(res, "Plans", {
    plans: Object.entries(PLANS).map(([id, p]) => ({
      id,
      name: p.name,
      rank: p.rank,
      prices: p.prices,
    })),
    templateTiers: { free: FREE, premium: PREMIUM },
  });

// POST /api/payments/quote
exports.getQuote = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return unauthorized(res);
    const q = await quote(userId, req.body?.planId, req.body?.billing);
    res.set("Cache-Control", "no-store");
    return successResponse(res, "Quote", publicQuote(q));
  } catch (err) {
    console.error("[PAYMENT] quote:", err);
    return fail(res, err, "QUOTE_FAILED", "Could not calculate the price");
  }
};

// POST /api/payments/order
exports.createPaymentOrder = async (req, res) => {
  const start = Date.now();
  try {
    const userId = getUserId(req);
    if (!userId) return unauthorized(res);

    const q = await quote(userId, req.body?.planId, req.body?.billing); // amount decided here, never by the client
    const order = await createOrder(userId, q);

    console.log(
      `[PAYMENT] order ${order.id} (${q.kind}, ${q.amount}p) in ${Date.now() - start}ms`,
    );
    return successResponse(
      res,
      "Payment order created",
      {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        description: `Career OS ${PLANS[q.planId].name} (${q.billing})`,
        plan: q.planId,
        billing: q.billing,
      },
      201,
    );
  } catch (err) {
    console.error(
      `[PAYMENT] createPaymentOrder failed after ${Date.now() - start}ms:`,
      err,
    );
    const timeout =
      err.message?.includes("timed out") || err.code === "ECONNABORTED";
    return fail(
      res,
      err,
      timeout ? "GATEWAY_TIMEOUT" : "ORDER_CREATION_FAILED",
      timeout
        ? "Payment gateway took too long. Please try again."
        : "Could not start the payment. Please try again.",
      timeout ? 504 : 502,
    );
  }
};

// POST /api/payments/verify
exports.verifyPayment = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return unauthorized(res);

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body || {};
    if (
      ![razorpay_order_id, razorpay_payment_id, razorpay_signature].every(isStr)
    ) {
      return errorResponse(res, "Invalid request", 400, [
        { code: "INVALID_BODY" },
      ]);
    }

    const valid = verifyCheckoutSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      secret: process.env.RAZORPAY_KEY_SECRET,
    });
    if (!valid)
      return errorResponse(res, "Invalid payment signature", 400, [
        { code: "INVALID_SIGNATURE" },
      ]);

    const payment = await Payment.findOne({
      orderId: razorpay_order_id,
      user: userId,
    }).lean();
    if (!payment)
      return errorResponse(res, "Payment order not found", 404, [
        { code: "ORDER_NOT_FOUND" },
      ]);

    const state = await settle(payment, razorpay_payment_id); // asks Razorpay, checks amount/currency/order
    const subscription = await Subscription.effective(userId);
    return successResponse(
      res,
      "Payment processed",
      paymentPayload(state, payment, subscription),
    );
  } catch (err) {
    console.error("[PAYMENT] verifyPayment error:", err);
    return fail(res, err, "VERIFICATION_FAILED", "Payment verification failed");
  }
};

// GET /api/payments/status/:orderId
exports.getPaymentStatus = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return unauthorized(res);
    if (!isStr(req.params.orderId))
      return errorResponse(res, "Invalid order", 400, [
        { code: "INVALID_BODY" },
      ]);

    const payment = await Payment.findOne({
      orderId: req.params.orderId,
      user: userId,
    }).lean();
    if (!payment)
      return errorResponse(res, "Order not found", 404, [
        { code: "ORDER_NOT_FOUND" },
      ]);

    const state = await reconcile(payment);
    const subscription = await Subscription.effective(userId);
    res.set("Cache-Control", "no-store");
    return successResponse(
      res,
      "Payment status fetched",
      paymentPayload(state, payment, subscription),
    );
  } catch (err) {
    console.error("[PAYMENT] getPaymentStatus error:", err);
    return fail(
      res,
      err,
      "STATUS_CHECK_FAILED",
      "Failed to check payment status",
    );
  }
};

// GET /api/payments/me -> { subscription, payments }
exports.getMe = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return unauthorized(res);

    const [subscription, rows] = await Promise.all([
      Subscription.effective(userId),
      Payment.find({ user: userId, status: { $in: ["paid", "refunded"] } })
        .sort({ createdAt: -1 })
        .limit(20)
        .select("orderId paymentId plan billing amount status paidAt createdAt")
        .lean(),
    ]);

    res.set("Cache-Control", "no-store");
    return successResponse(res, "Subscription loaded", {
      subscription,
      payments: rows.map((p) => ({
        ...p,
        _id: undefined,
        amount: p.amount / 100,
      })), // rupees
    });
  } catch (err) {
    console.error("[PAYMENT] getMe error:", err);
    return errorResponse(res, "Could not load subscription", 500, [
      { code: "SUBSCRIPTION_ERROR" },
    ]);
  }
};

// POST /api/payments/webhook (raw body, registered in app.js)
exports.razorpayWebhook = async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body)) {
      return errorResponse(res, "Webhook body must be raw", 400, [
        { code: "RAW_BODY_REQUIRED" },
      ]);
    }
    const valid = verifyWebhookSignature({
      rawBody: req.body,
      signature: req.headers["x-razorpay-signature"],
      secret: process.env.RAZORPAY_WEBHOOK_SECRET,
    });
    if (!valid)
      return errorResponse(res, "Invalid webhook signature", 400, [
        { code: "INVALID_WEBHOOK_SIGNATURE" },
      ]);

    const result = await handleWebhook(
      JSON.parse(req.body.toString("utf8")),
      req.headers["x-razorpay-event-id"],
    );
    return successResponse(res, "Webhook handled", { received: true, result });
  } catch (err) {
    console.error("[PAYMENT] razorpayWebhook error:", err);
    return errorResponse(res, "Webhook processing failed", 500, [
      { code: "WEBHOOK_ERROR" },
    ]);
  }
};
