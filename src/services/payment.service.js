// services/payment.service.js
const Razorpay = require("razorpay");
const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { PLANS, BILLING_DAYS } = require("../config/plans");

const DAY = 24 * 60 * 60 * 1000;
const RAZORPAY_TIMEOUT_MS = Number(process.env.RAZORPAY_TIMEOUT_MS || 8000);

let client;

const razorpay = () => {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new Error("RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is not configured");
  }
  if (!client) {
    client = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
      headers: {
        "Content-Type": "application/json",
      },
    });
    // Enforce request timeout on underlying axios/request instance if present
    if (client.instance?.defaults) {
      client.instance.defaults.timeout = RAZORPAY_TIMEOUT_MS;
    }
  }
  return client;
};

/** Helper to race any Razorpay call against a hard timeout */
const withTimeout = (
  promise,
  ms = RAZORPAY_TIMEOUT_MS,
  label = "Razorpay request",
) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error(`${label} timed out after ${ms}ms`)),
        ms,
      ),
    ),
  ]);

/** Creates the Razorpay order and its local Payment record. */
const createOrder = async ({ userId, planId, billing, amount }) => {
  const order = await withTimeout(
    razorpay().orders.create({
      amount,
      currency: "INR",
      receipt: `cos_${String(userId).slice(-8)}_${Date.now()}`.slice(0, 40),
      notes: { userId: String(userId), planId, billing },
    }),
    RAZORPAY_TIMEOUT_MS,
    "Razorpay createOrder",
  );

  const payment = await Payment.create({
    user: userId,
    orderId: order.id,
    plan: planId,
    billing,
    amount,
  });

  return { order, payment };
};

/** Extends/starts the subscription once per order using a single atomic upsert. */
const applyToSubscription = async (payment) => {
  const { user, plan, billing, orderId } = payment;
  const now = new Date();
  const length = BILLING_DAYS[billing] * DAY;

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
          user: { $ifNull: ["$user", user] },
          plan: { $cond: [keepHigher, { $ifNull: ["$plan", "free"] }, plan] },
          billing: { $cond: [keepHigher, "$billing", billing] },
          expiresAt: {
            $cond: [keepHigher, "$expiresAt", { $add: [start, length] }],
          },
          status: "active",
          appliedOrders: {
            $concatArrays: [{ $ifNull: ["$appliedOrders", []] }, [orderId]],
          },
          createdAt: { $ifNull: ["$createdAt", now] },
          updatedAt: now,
        },
      },
    ],
    { upsert: true },
  );
};

/** Idempotent activation: safe to call from verify, webhook, or status check. */
const activate = async (orderId, paymentId) => {
  try {
    let payment = await Payment.findOneAndUpdate(
      { orderId, status: { $in: ["created", "failed"] } },
      {
        $set: { status: "paid", paymentId, paidAt: new Date() },
        $unset: { failureReason: "" },
      },
      { new: true },
    );

    // If already "paid" (e.g., retry after crash), fetch once to heal subscription
    if (!payment) {
      payment = await Payment.findOne({ orderId }).lean();
    }

    if (payment?.status === "paid") {
      await applyToSubscription(payment);
    }
    return payment;
  } catch (err) {
    console.error(
      `activate failed (order ${orderId}, payment ${paymentId}):`,
      err,
    );
    throw err;
  }
};

/** Captures an authorized payment, tolerating parallel auto-capture. */
const capture = async (payment, paymentId) => {
  try {
    return await withTimeout(
      razorpay().payments.capture(paymentId, payment.amount, payment.currency),
      RAZORPAY_TIMEOUT_MS,
      "Razorpay capture",
    );
  } catch (err) {
    const latest = await withTimeout(
      razorpay().payments.fetch(paymentId),
      RAZORPAY_TIMEOUT_MS,
      "Razorpay fetch after capture",
    );
    if (latest.status !== "captured") {
      console.error(`capture failed (payment ${paymentId}):`, err);
    }
    return latest;
  }
};

/** Verifies real payment state from Razorpay without redundant re-fetches. */
const settleWithFetchedPayment = async (payment, rp) => {
  if (
    rp.order_id !== payment.orderId ||
    Number(rp.amount) !== payment.amount ||
    rp.currency !== payment.currency
  ) {
    throw new Error(`Payment ${rp.id} does not match order ${payment.orderId}`);
  }

  let current = rp;
  if (current.status === "authorized") {
    current = await capture(payment, current.id);
  }

  if (current.status === "captured") {
    const saved = await activate(payment.orderId, current.id);
    return saved?.status === "refunded" ? "refunded" : "paid";
  }

  return current.status === "failed" ? "failed" : "pending";
};

const settle = async (payment, paymentId) => {
  const rp = await withTimeout(
    razorpay().payments.fetch(paymentId),
    RAZORPAY_TIMEOUT_MS,
    "Razorpay fetch payment",
  );
  return settleWithFetchedPayment(payment, rp);
};

/** Recovers state when browser closed or webhook was delayed. */
const reconcile = async (payment) => {
  if (payment.status === "refunded") return "refunded";
  if (payment.status === "paid") {
    await applyToSubscription(payment);
    return "paid";
  }

  const { items } = await withTimeout(
    razorpay().orders.fetchPayments(payment.orderId),
    RAZORPAY_TIMEOUT_MS,
    "Razorpay fetch order payments",
  );

  const hit =
    items.find((p) => p.status === "captured") ||
    items.find((p) => p.status === "authorized");

  if (hit) {
    return settleWithFetchedPayment(payment, hit);
  }
  return "pending";
};

/** Full refunds only: removes the days added by that order once. */
const revoke = async (paymentId) => {
  try {
    const payment = await Payment.findOneAndUpdate(
      { paymentId, status: { $in: ["paid", "refunded"] } },
      { $set: { status: "refunded" } },
      { new: true },
    );
    if (!payment) return;

    const { user, plan, billing, orderId } = payment;
    await Subscription.collection.updateOne(
      {
        user,
        plan,
        expiresAt: { $ne: null },
        appliedOrders: orderId,
        revokedOrders: { $ne: orderId },
      },
      [
        {
          $set: {
            expiresAt: {
              $subtract: ["$expiresAt", BILLING_DAYS[billing] * DAY],
            },
            revokedOrders: {
              $concatArrays: [{ $ifNull: ["$revokedOrders", []] }, [orderId]],
            },
            updatedAt: new Date(),
          },
        },
      ],
    );
  } catch (err) {
    console.error(`revoke failed (payment ${paymentId}):`, err);
    throw err;
  }
};

/** Routes verified webhook events. Throws on error so Razorpay retries. */
const handleEvent = async (event) => {
  const entity = event?.payload?.payment?.entity;
  if (!entity) return;

  if (
    ["payment.captured", "order.paid"].includes(event.event) &&
    entity.order_id
  ) {
    const payment = await Payment.findOne({ orderId: entity.order_id }).lean();
    if (payment && Number(entity.amount) === payment.amount) {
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

module.exports = {
  razorpay,
  createOrder,
  activate,
  settle,
  reconcile,
  revoke,
  handleEvent,
};
