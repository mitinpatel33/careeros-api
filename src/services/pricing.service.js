const Subscription = require("../models/Subscription");
const { PLANS, BILLING_DAYS, MIN_PAISE, toPaise } = require("../config/plans");
const { MESSAGES } = require("../constants/messages");

const DAY = 24 * 60 * 60 * 1000;

class PricingError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * Single source of truth for what a user pays. All amounts are in paise.
 * kind: "new" | "renew" (same plan, extends expiry) | "upgrade" (credit for unused days of the lower plan).
 */
const quote = async (userId, planId, billing = "monthly") => {
  const plan =
    typeof planId === "string" && Object.hasOwn(PLANS, planId)
      ? PLANS[planId]
      : null;
  if (
    !plan ||
    plan.rank === 0 ||
    typeof billing !== "string" ||
    !Object.hasOwn(BILLING_DAYS, billing)
  ) {
    throw new PricingError(
      "INVALID_PLAN_BILLING",
      MESSAGES.PAYMENT.INVALID_PLAN,
    );
  }

  const sub = await Subscription.effective(userId);
  const currentRank = PLANS[sub.plan].rank;
  if (currentRank > plan.rank) {
    throw new PricingError(
      "HIGHER_PLAN_ACTIVE",
      MESSAGES.PAYMENT.HIGHER_PLAN(PLANS[sub.plan].name),
      409,
    );
  }

  const baseAmount = toPaise(plan.prices[billing]);
  let creditAmount = 0;
  let kind = "new";

  if (sub.plan === planId) {
    kind = "renew";
  } else if (
    currentRank > 0 &&
    sub.expiresAt &&
    sub.billing &&
    PLANS[sub.plan].prices[sub.billing]
  ) {
    kind = "upgrade";
    const remainingMs = Math.max(
      0,
      new Date(sub.expiresAt).getTime() - Date.now(),
    );
    const paid = toPaise(PLANS[sub.plan].prices[sub.billing]); // list price; see notes
    creditAmount = Math.floor(
      (paid * remainingMs) / (BILLING_DAYS[sub.billing] * DAY),
    );
    creditAmount = Math.max(0, Math.min(creditAmount, baseAmount - MIN_PAISE));
  }

  return {
    planId,
    billing,
    kind,
    currency: "INR",
    baseAmount,
    creditAmount,
    amount: baseAmount - creditAmount,
    currentPlan: sub.plan,
    expiresAt: sub.expiresAt || null,
  };
};

module.exports = { quote, PricingError };
