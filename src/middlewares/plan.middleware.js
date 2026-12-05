const Subscription = require("../models/Subscription");
const { PLANS } = require("../config/plans");
const { tierOf } = require("../config/templates");

exports.requireTemplateAccess = async (req, res, next) => {
  try {
    const templateId = req.body?.templateId || req.params?.templateId;
    if (typeof templateId !== "string" || !templateId) {
      return res
        .status(400)
        .json({
          success: false,
          code: "TEMPLATE_REQUIRED",
          message: "templateId is required",
        });
    }

    const required = tierOf(templateId);
    const sub = await Subscription.effective(req.user.id);

    if (PLANS[sub.plan].rank < PLANS[required].rank) {
      return res.status(403).json({
        success: false,
        code: "PLAN_REQUIRED",
        message: `This template needs the ${PLANS[required].name} plan`,
        data: { requiredPlan: required, currentPlan: sub.plan },
      });
    }
    next();
  } catch (err) {
    next(err);
  }
};
