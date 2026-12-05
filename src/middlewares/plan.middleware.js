const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const { tierOf } = require("../config/templates");
const { errorResponse } = require("../utils/apiResponse");

exports.requireTemplateAccess = async (req, res, next) => {
  try {
    const templateId = req.body?.templateId || req.params?.templateId;
    if (typeof templateId !== "string" || !templateId) {
      return errorResponse(res, "templateId is required", 400, [
        { code: "TEMPLATE_REQUIRED" },
      ]);
    }

    const required = tierOf(templateId);
    const sub = await Subscription.effective(req.user.id);

    if (PLANS[sub.plan].rank < PLANS[required].rank) {
      return errorResponse(
        res,
        `This template needs the ${PLANS[required].name} plan`,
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
    return next();
  } catch (err) {
    console.error("requireTemplateAccess:", err);
    return errorResponse(res, "Could not check template access", 500, [
      { code: "ACCESS_CHECK_ERROR" },
    ]);
  }
};
