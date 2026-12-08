const PLANS = {
  free: { name: "Free", rank: 0, prices: { monthly: 0, yearly: 0 } },
  pro: { name: "Pro", rank: 1, prices: { monthly: 299, yearly: 2979 } },
  premium: { name: "Premium", rank: 2, prices: { monthly: 799, yearly: 7959 } },
};
const BILLING_DAYS = { monthly: 30, yearly: 365 };
const MIN_PAISE = 100; // Razorpay minimum order amount
const toPaise = (rupees) => Math.round(rupees * 100);

module.exports = { PLANS, BILLING_DAYS, MIN_PAISE, toPaise };
