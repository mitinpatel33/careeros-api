const Razorpay = require("razorpay");
const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");
const { PLANS, BILLING_DAYS } = require("../config/plans");

const DAY = 24 * 60 * 60 * 1000;
let client;

const razorpay = () =>
  (client ??= new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  }));

/** Creates the Razorpay order and its local Payment record. */
const createOrder = async ({ userId, planId, billing, amount }) => {
  const order = await razorpay().orders.create({
    amount,
    currency: "INR",
    receipt: `cos_${String(userId).slice(-8)}_${Date.now()}`.slice(0, 40),
    notes: { userId: String(userId), planId, billing },
  });
  await Payment.create({
    user: userId,
    orderId: order.id,
    plan: planId,
    billing,
    amount,
  });
  return order;
};

/** Creates the free subscription document if the user has none. */
const ensureSubscription = async (user) => {
  try {
    await Subscription.updateOne(
      { user },
      { $setOnInsert: { user, plan: "free" } },
      { upsert: true },
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // another request created it first
  }
};

/** Extends/starts the subscription exactly once per order (single atomic update). */
const applyToSubscription = async (payment) => {
  const { user, plan, billing, orderId } = payment;
  await ensureSubscription(user);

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

  const result = await Subscription.collection.updateOne(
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

  if (result.modifiedCount) {
    const sub = await Subscription.effective(user);
    if (higher.includes(sub.plan)) {
      console.warn(
        `Order ${orderId} paid for a lower plan than the active one. Review for refund.`,
      );
    }
  }
};

/** Safe to call many times (verify, webhook and status check can race or retry). */
const activate = async (orderId, paymentId) => {
  try {
    await Payment.updateOne(
      { orderId, status: { $in: ["created", "failed"] } },
      {
        $set: { status: "paid", paymentId, paidAt: new Date() },
        $unset: { failureReason: "" },
      },
    );
    const payment = await Payment.findOne({ orderId });
    // Runs even if already "paid", so a crash between the two writes heals on retry.
    if (payment?.status === "paid") await applyToSubscription(payment);
    return payment;
  } catch (err) {
    console.error(
      `activate failed (order ${orderId}, payment ${paymentId}):`,
      err,
    );
    throw err;
  }
};

/** Captures an authorized payment, tolerating a parallel auto-capture. */
const capture = async (payment, paymentId) => {
  try {
    return await razorpay().payments.capture(
      paymentId,
      payment.amount,
      payment.currency,
    );
  } catch (err) {
    const latest = await razorpay().payments.fetch(paymentId);
    if (latest.status !== "captured")
      console.error(`capture failed (payment ${paymentId}):`, err);
    return latest;
  }
};

/** Asks Razorpay for the real state of a payment. Returns "paid" | "pending" | "failed". */
const settle = async (payment, paymentId) => {
  let rp = await razorpay().payments.fetch(paymentId);
  if (
    rp.order_id !== payment.orderId ||
    Number(rp.amount) !== payment.amount ||
    rp.currency !== payment.currency
  ) {
    throw new Error(
      `Payment ${paymentId} does not match order ${payment.orderId}`,
    );
  }
  if (rp.status === "authorized") rp = await capture(payment, paymentId);

  if (rp.status === "captured") {
    const saved = await activate(payment.orderId, paymentId);
    return saved?.status === "refunded" ? "refunded" : "paid";
  }
  return rp.status === "failed" ? "failed" : "pending";
};

/** Recovery when the browser closed or the webhook was missed. */
const reconcile = async (payment) => {
  if (payment.status === "refunded") return "refunded";
  if (payment.status === "paid") {
    await applyToSubscription(payment);
    return "paid";
  }
  const { items } = await razorpay().orders.fetchPayments(payment.orderId);
  const hit =
    items.find((p) => p.status === "captured") ||
    items.find((p) => p.status === "authorized");
  if (hit) return settle(payment, hit.id);
  return "pending"; // the customer can still retry on this order
};

/** Full refunds only: removes the days that order added. Safe to retry. */
const revoke = async (paymentId) => {
  try {
    // Also matches "refunded", so a retry can finish a half-done revoke.
    const payment = await Payment.findOneAndUpdate(
      { paymentId, status: { $in: ["paid", "refunded"] } },
      { $set: { status: "refunded" } },
      { new: true },
    );
    if (!payment) return;

    const { user, plan, billing, orderId } = payment;
    // One atomic update, so the days are removed only once.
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

/** Routes a verified webhook event. Errors are thrown so Razorpay retries. */
const handleEvent = async (event) => {
  const entity = event?.payload?.payment?.entity;
  if (!entity) return;

  if (
    ["payment.captured", "order.paid"].includes(event.event) &&
    entity.order_id
  ) {
    const payment = await Payment.findOne({ orderId: entity.order_id });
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
