const Razorpar = require("razorpay");
const { Payment } = require("../models/Payment");
const Subscription = require("../models/Subscription");

const DAY = 24 * 60 * 60 * 1000;
let client;

const razorpay = () =>
  (client ??= new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  }));

/** Extends/starts the subscription exactly once per order (single atomic update). */
const applyToSubscription = async (payment) => {
  const { user, plan, billing, orderId } = payment;
  try {
    await Subscription.updateOne({ user }, { $setOnInsert: { user, plan: "free" } }, { upsert: true });
  } catch (err) {
    if (err.code !== 11000) throw err; // another request created it first
  }

  const now = new Date();
  const length = BILLING_DAYS[billing] * DAY;
  const higher = Object.keys(PLANS).filter((id) => PLANS[id].rank > PLANS[plan].rank);
  const active = { $gt: ["$expiresAt", now] };
  const keepHigher = { $and: [active, { $in: ["$plan", higher] }] };
  const start = { $cond: [{ $and: [active, { $eq: ["$plan", plan] }] }, "$expiresAt", now] };

  const result = await Subscription.collection.updateOne(
    { user, appliedOrders: { $ne: orderId } },
    [
      {
        $set: {
          plan: { $cond: [keepHigher, "$plan", plan] },
          billing: { $cond: [keepHigher, "$billing", billing] },
          expiresAt: { $cond: [keepHigher, "$expiresAt", { $add: [start, length] }] },
          status: "active",
          appliedOrders: { $concatArrays: [{ $ifNull: ["$appliedOrders", []] }, [orderId]] },
          updatedAt: now,
        },
      },
    ],
  );
  const sub = await Subscription.effective(user);
  if (result.modifiedCount && higher.includes(sub.plan)) {
    console.warn(`Order ${orderId} paid for a lower plan than the active one. Review for refund.`);
  }
};

/** Safe to call many times (verify, webhook and status check can race or retry). */
const activate = async (orderId, paymentId) => {
  await Payment.updateOne(
    { orderId, status: { $in: ["created", "failed"] } },
    { $set: { status: "paid", paymentId, paidAt: new Date() }, $unset: { failureReason: "" } },
  );
  const payment = await Payment.findOne({ orderId });
  // Runs even if already "paid", so a crash between the two writes heals on retry.
  if (payment?.status === "paid") await applyToSubscription(payment);
  return payment;
};

/** Asks Razorpay for the real state of a payment. Returns "paid" | "pending" | "failed". */
const settle = async (payment, paymentId) => {
  let rp = await razorpay().payments.fetch(paymentId);
  if (rp.order_id !== payment.orderId || Number(rp.amount) !== payment.amount || rp.currency !== payment.currency) {
    throw new Error(`Payment ${paymentId} does not match order ${payment.orderId}`);
  }
  if (rp.status === "authorized") {
    try {
      rp = await razorpay().payments.capture(paymentId, payment.amount, payment.currency);
    } catch (err) {
      rp = await razorpay().payments.fetch(paymentId); // may have been auto-captured meanwhile
    }
  }
  if (rp.status === "captured") {
    await activate(payment.orderId, paymentId);
    return "paid";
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
  const hit = items.find((p) => p.status === "captured") || items.find((p) => p.status === "authorized");
  if (hit) return settle(payment, hit.id);
  return "pending"; // the customer can still retry on this order
};

/** Full refunds only: removes the days that order added. */
const revoke = async (paymentId) => {
  const payment = await Payment.findOneAndUpdate({ paymentId, status: "paid" }, { status: "refunded" });
  if (!payment) return;
  const sub = await Subscription.findOne({ user: payment.user, plan: payment.plan });
  if (!sub?.expiresAt) return;
  sub.expiresAt = new Date(sub.expiresAt.getTime() - BILLING_DAYS[payment.billing] * DAY);
  await sub.save();
};

module.exports = { razorpay, activate, settle, reconcile, revoke };

