const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const { tierOf } = require("../config/templates");
const { errorResponse } = require("../utils/apiResponse");
const getUserId = require("../utils/getUserId");

const check = async (req, res, next, required) => {
  try {
    const userId = getUserId(req);
    if (!userId)
      return errorResponse(res, "Unauthorized", 401, [
        { code: "UNAUTHORIZED" },
      ]);

    const sub = await Subscription.effective(userId);
    if (PLANS[sub.plan].rank < PLANS[required].rank) {
      return errorResponse(
        res,
        `This needs the ${PLANS[required].name} plan`,
        403,
        [
          {
            code: "PLAN_REQUIRED",
            requiredPlan: required,
            currentPlan: sub.plan,
          },
        ],
      );
    }
    req.subscription = sub;
    return next();
  } catch (err) {
    console.error("plan middleware:", err);
    return errorResponse(res, "Could not check plan access", 500, [
      { code: "ACCESS_CHECK_ERROR" },
    ]);
  }
};

/** If the request is not trying to set a template, let it through. */
const checkTemplate = (req, res, next, templateId) => {
  if (templateId === undefined || templateId === null || templateId === "") {
    return next();
  }
  if (typeof templateId !== "string") {
    return errorResponse(res, "templateId must be a string", 400, [
      { code: "TEMPLATE_INVALID" },
    ]);
  }
  return check(req, res, next, tierOf(templateId));
};

/** router.post("/publish", protect, requirePlan("pro"), handler) */
exports.requirePlan = (minPlan) => (req, res, next) =>
  check(req, res, next, minPlan);

/** PUT/POST /settings -> body: { templateId } */
exports.requireTemplateAccess = (req, res, next) =>
  checkTemplate(req, res, next, req.body?.templateId ?? req.params?.templateId);

/** POST /bulk-save -> body: { settings: { templateId }, ... } */
exports.requireBulkTemplateAccess = (req, res, next) =>
  checkTemplate(req, res, next, req.body?.settings?.templateId);
