const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const { verifyCheckoutSignature, verifyWebhookSignature } = require("../utils/signature");
const { ok, fail } = require("../utils/paymentResponse");
const service = require("../services/payment.service");

const summary = async (userId) => {
  const s = await Subscription.effective(userId);
  return { plan: s.plan, billing: s.billing, status: s.status, expiresAt: s.expiresAt };
};

const respond = async (res, userId, state) => {
  if (state === "paid") {
    return ok(res, "PAYMENT_SUCCESS", "Payment successful", { state, ...(await summary(userId)) });
  }
  if (state === "failed") return fail(res, 402, "PAYMENT_FAILED", "The payment failed");
  if (state === "refunded") return fail(res, 409, "PAYMENT_REFUNDED", "This payment was refunded");
  return ok(res, "PAYMENT_PENDING", "Payment is not confirmed yet", { state: "pending" }, 202);
};

// POST /api/payments/order   { planId, billing }
exports.createOrder = async (req, res) => {
  try {
    const { planId, billing } = req.body;
    if (!["pro", "premium"].includes(planId) || !["monthly", "yearly"].includes(billing)) {
      return fail(res, 400, "INVALID_PLAN", "Invalid plan or billing cycle");
    }
    const plan = PLANS[planId];
    const current = await Subscription.effective(req.user.id);
    if (PLANS[current.plan].rank > plan.rank) {
      return fail(res, 409, "PLAN_ALREADY_HIGHER", `You already have ${PLANS[current.plan].name}`);
    }

    const amount = plan.price[billing] * 100; // paise
    const order = await service.razorpay().orders.create({
      amount,
      currency: "INR",
      receipt: `cos_${String(req.user.id).slice(-8)}_${Date.now()}`.slice(0, 40),
      notes: { userId: String(req.user.id), planId, billing },
    });
    await Payment.create({ user: req.user.id, orderId: order.id, plan: planId, billing, amount });

    return ok(res, "ORDER_CREATED", "Order created", {
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
      description: `Career OS ${plan.name} (${billing})`,
    }, 201);
  } catch (err) {
    console.error("createOrder:", err);
    return fail(res, 502, "ORDER_FAILED", "Could not start the payment. Please try again.");
  }
};

// POST /api/payments/verify
exports.verify = async (req, res) => {
  try {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body;
    if (![orderId, paymentId, signature].every((v) => typeof v === "string" && v)) {
      return fail(res, 400, "INVALID_REQUEST", "Missing payment details");
    }
    const payment = await Payment.findOne({ orderId, user: req.user.id });
    if (!payment) return fail(res, 404, "ORDER_NOT_FOUND", "Order not found");

    const valid = verifyCheckoutSignature({ orderId, paymentId, signature, secret: process.env.RAZORPAY_KEY_SECRET });
    if (!valid) return fail(res, 400, "SIGNATURE_MISMATCH", "Payment verification failed");

    return await respond(res, req.user.id, await service.settle(payment, paymentId));
  } catch (err) {
    console.error("verify:", err);
    return fail(res, 500, "VERIFY_ERROR", "We could not confirm the payment yet");
  }
};

// GET /api/payments/status/:orderId
exports.status = async (req, res) => {
  try {
    const payment = await Payment.findOne({ orderId: req.params.orderId, user: req.user.id });
    if (!payment) return fail(res, 404, "ORDER_NOT_FOUND", "Order not found");
    return await respond(res, req.user.id, await service.reconcile(payment));
  } catch (err) {
    console.error("status:", err);
    return fail(res, 500, "STATUS_ERROR", "Could not check the payment");
  }
};

// POST /api/payments/webhook  (mounted with express.raw in app.js)
exports.webhook = async (req, res) => {
  const valid = verifyWebhookSignature({
    rawBody: req.body,
    signature: req.headers["x-razorpay-signature"],
    secret: process.env.RAZORPAY_WEBHOOK_SECRET,
  });
  if (!valid) return fail(res, 400, "SIGNATURE_MISMATCH", "Invalid signature");

  try {
    const event = JSON.parse(req.body.toString("utf8"));
    const entity = event?.payload?.payment?.entity;

    if (["payment.captured", "order.paid"].includes(event.event) && entity?.order_id) {
      const payment = await Payment.findOne({ orderId: entity.order_id });
      if (payment && Number(entity.amount) === payment.amount) {
        await service.activate(payment.orderId, entity.id);
      }
    } else if (event.event === "payment.failed" && entity?.order_id) {
      await Payment.updateOne(
        { orderId: entity.order_id, status: "created" },
        { status: "failed", paymentId: entity.id, failureReason: entity.error_description },
      );
    } else if (event.event === "refund.processed" && entity?.amount_refunded >= entity?.amount) {
      await service.revoke(entity.id);
    }
    return ok(res, "WEBHOOK_RECEIVED", "Received");
  } catch (err) {
    console.error("webhook:", err);
    return fail(res, 500, "WEBHOOK_ERROR", "Webhook error"); // non-2xx makes Razorpay retry
  }
};

// GET /api/payments/me
exports.me = async (req, res) => {
  try {
    const [subscription, payments] = await Promise.all([
      summary(req.user.id),
      Payment.find({ user: req.user.id, status: { $ne: "created" } })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("orderId paymentId plan billing amount status paidAt createdAt")
        .lean(),
    ]);
    return ok(res, "SUBSCRIPTION", "Subscription fetched", { subscription, payments });
  } catch (err) {
    console.error("me:", err);
    return fail(res, 500, "FETCH_ERROR", "Could not load your subscription");
  }
};