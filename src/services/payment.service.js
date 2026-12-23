const Razorpay = require("razorpay");
const mongoose = require("mongoose");
const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const WebhookEvent = require("../models/WebhookEvent");
const { PLANS, BILLING_DAYS } = require("../config/plans");
const { PricingError } = require("./pricing.service");
const { MESSAGES } = require("../constants/messages");

const DAY = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = Number(process.env.RAZORPAY_TIMEOUT_MS || 6000);
const REUSE_MS = 15 * 60 * 1000;
const toObjectId = (v) => new mongoose.Types.ObjectId(String(v));

let client;
const razorpay = () => {
  const { RAZORPAY_KEY_ID: key_id, RAZORPAY_KEY_SECRET: key_secret } =
    process.env;
  if (!key_id || !key_secret)
    throw new Error("Razorpay keys are not configured");
  return (client ||= new Razorpay({ key_id, key_secret }));
};

const withTimeout = (promise, label = "Razorpay request", ms = TIMEOUT_MS) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

/** Creates (or reuses a recent unpaid, identical) order. q comes from pricing.quote(). */
const createOrder = async (userId, q) => {
  const reusable = await Payment.findOne({
    user: userId,
    plan: q.planId,
    billing: q.billing,
    amount: q.amount,
    status: "created",
    createdAt: { $gte: new Date(Date.now() - REUSE_MS) },
  })
    .sort({ createdAt: -1 })
    .lean();

  if (reusable)
    return {
      id: reusable.orderId,
      amount: reusable.amount,
      currency: reusable.currency,
    };

  const order = await withTimeout(
    razorpay().orders.create({
      amount: q.amount,
      currency: q.currency,
      receipt: `cos_${String(userId).slice(-8)}_${Date.now().toString(36)}`,
      notes: {
        userId: String(userId),
        planId: q.planId,
        billing: q.billing,
        kind: q.kind,
      },
    }),
    "Razorpay createOrder",
  );

  await Payment.create({
    user: userId,
    orderId: order.id,
    plan: q.planId,
    billing: q.billing,
    kind: q.kind,
    baseAmount: q.baseAmount,
    creditAmount: q.creditAmount,
    amount: q.amount,
    currency: q.currency,
  });
  return order;
};

/**
 * Applies an order to the subscription exactly once (guarded by appliedOrders).
 * Same plan active  -> extend from expiresAt. Upgrade/new -> start now (credit was already
 * deducted from the price). The raw driver does not cast, so user is converted to ObjectId.
 */
const applyToSubscription = async (payment) => {
  const { plan, billing, orderId } = payment;
  const user = toObjectId(payment.user);
  const now = new Date();
  const length = BILLING_DAYS[billing] * DAY;

  try {
    await Subscription.collection.updateOne(
      { user },
      {
        $setOnInsert: {
          plan: "free",
          status: "active",
          appliedOrders: [],
          revokedOrders: [],
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  } catch (e) {
    if (e.code !== 11000) throw e;
  }

  const higher = Object.keys(PLANS).filter(
    (id) => PLANS[id].rank > PLANS[plan].rank,
  );
  const active = { $gt: ["$expiresAt", now] };
  const keepHigher = { $and: [active, { $in: ["$plan", higher] }] };
  const start = {
    $cond: [{ $and: [active, { $eq: ["$plan", plan] }] }, "$expiresAt", now],
  };

  await Subscription.collection.updateOne(
    { user, appliedOrders: { $ne: orderId } },
    [
      {
        $set: {
          plan: { $cond: [keepHigher, "$plan", plan] },
          billing: { $cond: [keepHigher, "$billing", billing] },
          expiresAt: {
            $cond: [keepHigher, "$expiresAt", { $add: [start, length] }],
          },
          status: "active",
          appliedOrders: {
            $concatArrays: [{ $ifNull: ["$appliedOrders", []] }, [orderId]],
          },
          updatedAt: now,
        },
      },
    ],
  );
};

/** Idempotent. Called from verify, webhook and status. Self-heals a crash between the two writes. */
const activate = async (orderId, paymentId) => {
  let payment = await Payment.findOneAndUpdate(
    { orderId, status: { $in: ["created", "failed"] } },
    {
      $set: { status: "paid", paymentId, paidAt: new Date() },
      $unset: { failureReason: "" },
    },
    { new: true },
  ).lean();

  if (!payment) payment = await Payment.findOne({ orderId }).lean();
  if (payment?.status === "paid") await applyToSubscription(payment);
  return payment;
};

const capture = async (payment, paymentId) => {
  try {
    return await withTimeout(
      razorpay().payments.capture(paymentId, payment.amount, payment.currency),
      "Razorpay capture",
    );
  } catch {
    return withTimeout(
      razorpay().payments.fetch(paymentId),
      "Razorpay fetch after capture",
    );
  }
};

/** Trusts only what Razorpay says, and checks it matches OUR order record. */
const settleWithFetchedPayment = async (payment, rp) => {
  if (
    rp.order_id !== payment.orderId ||
    Number(rp.amount) !== payment.amount ||
    rp.currency !== payment.currency
  ) {
    throw new PricingError("PAYMENT_MISMATCH", MESSAGES.PAYMENT.MISMATCH, 400);
  }
  let current = rp;
  if (current.status === "authorized")
    current = await capture(payment, current.id);

  if (current.status === "captured") {
    const saved = await activate(payment.orderId, current.id);
    return saved?.status === "refunded" ? "refunded" : "paid";
  }
  return current.status === "failed" ? "failed" : "pending";
};

/** /verify path: signature already checked by the controller; now confirm with Razorpay. */
const settle = async (payment, paymentId) => {
  const rp = await withTimeout(
    razorpay().payments.fetch(paymentId),
    "Razorpay fetch payment",
  );
  return settleWithFetchedPayment(payment, rp);
};

/** /status path: browser closed or webhook delayed. */
const reconcile = async (payment) => {
  if (payment.status === "refunded") return "refunded";
  if (payment.status === "paid") {
    await applyToSubscription(payment);
    return "paid";
  }
  const { items } = await withTimeout(
    razorpay().orders.fetchPayments(payment.orderId),
    "Razorpay fetch order payments",
  );
  const hit =
    items.find((p) => p.status === "captured") ||
    items.find((p) => p.status === "authorized");
  return hit ? settleWithFetchedPayment(payment, hit) : "pending";
};

/** Full refunds only: removes the days that order added, once. */
const revoke = async (paymentId) => {
  const payment = await Payment.findOneAndUpdate(
    { paymentId, status: { $in: ["paid", "refunded"] } },
    { $set: { status: "refunded" } },
    { new: true },
  ).lean();
  if (!payment) return;

  const { plan, billing, orderId } = payment;
  await Subscription.collection.updateOne(
    {
      user: toObjectId(payment.user),
      plan,
      expiresAt: { $ne: null },
      appliedOrders: orderId,
      revokedOrders: { $ne: orderId },
    },
    [
      {
        $set: {
          expiresAt: { $subtract: ["$expiresAt", BILLING_DAYS[billing] * DAY] },
          revokedOrders: {
            $concatArrays: [{ $ifNull: ["$revokedOrders", []] }, [orderId]],
          },
          updatedAt: new Date(),
        },
      },
    ],
  );
};

const handleEvent = async (event) => {
  const entity = event?.payload?.payment?.entity;
  if (!entity) return;

  if (
    ["payment.captured", "order.paid"].includes(event.event) &&
    entity.order_id
  ) {
    const payment = await Payment.findOne({ orderId: entity.order_id }).lean();
    if (
      payment &&
      Number(entity.amount) === payment.amount &&
      entity.currency === payment.currency
    ) {
      await activate(payment.orderId, entity.id);
    }
  } else if (event.event === "payment.failed" && entity.order_id) {
    await Payment.updateOne(
      { orderId: entity.order_id, status: "created" },
      {
        $set: {
          status: "failed",
          paymentId: entity.id,
          failureReason: entity.error_description,
        },
      },
    );
  } else if (
    event.event === "refund.processed" &&
    entity.amount_refunded >= entity.amount
  ) {
    await revoke(entity.id);
  }
};

/** Webhook entry: de-duplicates by Razorpay event id. On failure the marker is removed so the retry runs. */
const handleWebhook = async (event, eventId) => {
  if (eventId) {
    try {
      await WebhookEvent.create({ eventId, event: event?.event });
    } catch (e) {
      if (e.code === 11000) return "duplicate";
      throw e;
    }
  }
  try {
    await handleEvent(event);
    return "processed";
  } catch (e) {
    if (eventId) await WebhookEvent.deleteOne({ eventId }).catch(() => {});
    throw e;
  }
};

module.exports = {
  razorpay,
  createOrder,
  activate,
  settle,
  reconcile,
  revoke,
  handleWebhook,
};
