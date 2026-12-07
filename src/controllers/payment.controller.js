// controllers/payment.controller.js
const {
  createOrder,
  settle,
  reconcile,
  handleEvent,
} = require("../services/payment.service");
const {
  verifyCheckoutSignature,
  verifyWebhookSignature,
} = require("../utils/signature");
const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const { successResponse, errorResponse } = require("../utils/apiResponse");

// POST /api/payments/order
exports.createPaymentOrder = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    const { planId, billing = "monthly" } = req.body || {};

    const planConfig = PLANS[planId];
    if (!planConfig || !planConfig.prices?.[billing]) {
      return errorResponse(res, "Invalid plan or billing cycle", 400, [
        { code: "INVALID_PLAN_BILLING" },
      ]);
    }

    const amount = planConfig.prices[billing]; // in paise (e.g., 29900 for ₹299)
    const { order, payment } = await createOrder({
      userId,
      planId,
      billing,
      amount,
    });

    return successResponse(
      res,
      "Payment order created",
      {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        paymentId: payment._id,
        plan: planId,
        billing,
      },
      201,
    );
  } catch (err) {
    console.error("createPaymentOrder error:", err);
    const isTimeout = err.message?.includes("timed out");
    return errorResponse(
      res,
      isTimeout
        ? "Payment gateway took too long to respond. Please try again."
        : "Could not start the payment. Please try again.",
      isTimeout ? 504 : 502,
      [{ code: isTimeout ? "GATEWAY_TIMEOUT" : "ORDER_CREATION_FAILED" }],
    );
  }
};

// POST /api/payments/verify
exports.verifyPayment = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body || {};

    const isValid = verifyCheckoutSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      secret: process.env.RAZORPAY_KEY_SECRET,
    });

    if (!isValid) {
      return errorResponse(res, "Invalid payment signature", 400, [
        { code: "INVALID_SIGNATURE" },
      ]);
    }

    const payment = await Payment.findOne({
      orderId: razorpay_order_id,
      user: userId,
    });
    if (!payment) {
      return errorResponse(res, "Payment order not found", 404, [
        { code: "ORDER_NOT_FOUND" },
      ]);
    }

    const state = await settle(payment, razorpay_payment_id);
    const subscription = await Subscription.effective(userId);

    return successResponse(res, "Payment processed", {
      status: state,
      orderId: payment.orderId,
      subscription,
    });
  } catch (err) {
    console.error("verifyPayment error:", err);
    return errorResponse(res, "Payment verification failed", 500, [
      { code: "VERIFICATION_FAILED" },
    ]);
  }
};

// GET /api/payments/status/:orderId
exports.getPaymentStatus = async (req, res) => {
  try {
    const userId = req.user?.id || req.user?._id;
    const payment = await Payment.findOne({
      orderId: req.params.orderId,
      user: userId,
    });

    if (!payment) {
      return errorResponse(res, "Order not found", 404, [
        { code: "ORDER_NOT_FOUND" },
      ]);
    }

    const status = await reconcile(payment);
    const subscription = await Subscription.effective(userId);

    return successResponse(res, "Payment status fetched", {
      orderId: payment.orderId,
      status,
      subscription,
    });
  } catch (err) {
    console.error("getPaymentStatus error:", err);
    return errorResponse(res, "Failed to check payment status", 500, [
      { code: "STATUS_CHECK_FAILED" },
    ]);
  }
};

// POST /api/payments/webhook (mount with express.raw({ type: "application/json" }))
exports.razorpayWebhook = async (req, res) => {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : JSON.stringify(req.body);

    const valid = verifyWebhookSignature({
      rawBody,
      signature,
      secret: process.env.RAZORPAY_WEBHOOK_SECRET,
    });

    if (!valid) {
      return errorResponse(res, "Invalid webhook signature", 400, [
        { code: "INVALID_WEBHOOK_SIGNATURE" },
      ]);
    }

    const event = Buffer.isBuffer(req.body)
      ? JSON.parse(req.body.toString("utf8"))
      : req.body;
    await handleEvent(event);

    return successResponse(res, "Webhook handled", { received: true });
  } catch (err) {
    console.error("razorpayWebhook error:", err);
    return errorResponse(res, "Webhook processing failed", 500, [
      { code: "WEBHOOK_ERROR" },
    ]);
  }
};
