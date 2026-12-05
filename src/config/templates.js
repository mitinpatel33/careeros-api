// Minimum plan per resume template.
const TEMPLATE_PLAN = {
  classic: "free",
  modern: "pro",
  executive: "premium",
};

// Keep in sync with the frontend TEMPLATE_TIER. Anything not listed is "pro".
const FREE = [
  "crimson-header",
  "midnight-sidebar",
  "navy-classic",
  // legacy templates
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

const tierOf = (templateId) => {
  if (FREE.includes(templateId)) return "free";
  if (PREMIUM.includes(templateId)) return "premium";
  return "pro";
};

module.exports = { TEMPLATE_PLAN, tierOf };
