const { PLANS } = require("./plans");

const FREE = [
  "crimson-header",
  "midnight-sidebar",
  "navy-classic",
  // legacy
  "classic-blue",
  "sidebar-network",
  "photo-top-classic",
  "teal-banner",
  "pink-sidebar",
  "dark-header",
  "teal-dotted",
  "blue-sidebar",
  "coral-header",
];
const PREMIUM = [
  "violet-cards",
  "rose-banner",
  "sunset-boxes",
  "magenta-duo",
  "mint-ledger",
  "plum-overlap",
  "charcoal-terminal",
  "ruby-monogram",
];
const DEFAULT_TEMPLATE = "crimson-header";

const tierOf = (id) =>
  FREE.includes(id) ? "free" : PREMIUM.includes(id) ? "premium" : "pro";
const canUse = (plan, id) => PLANS[plan].rank >= PLANS[tierOf(id)].rank;
/** Use at render/export time: lapsed plan => safe free template. */
const resolveTemplate = (id, plan) =>
  id && canUse(plan, id) ? id : DEFAULT_TEMPLATE;

module.exports = {
  FREE,
  PREMIUM,
  DEFAULT_TEMPLATE,
  tierOf,
  canUse,
  resolveTemplate,
};
