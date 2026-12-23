const svc = require("../services/aiBuilder.service");
const { exportResume, FORMATS } = require("../services/resumeExport.service");
const { successResponse, errorResponse } = require("../utils/apiResponse");
const { asyncHandler } = require("../utils/asyncHandler");
const { appError } = require("../utils/appError");
const { MESSAGES } = require("../constants/messages");

const { BUILDER, RESUME } = MESSAGES;

const { canUse } = require("../config/templates");

const FORMAT_SET = new Set(FORMATS);
const RE_TEMPLATE_ID = /^[a-z0-9-]{1,40}$/;

const denied = (res, gate, snap) =>
  errorResponse(res, BUILDER[gate.code] || BUILDER.NOT_ALLOWED, 403, [
    {
      code: gate.code,
      requiredPlan: gate.requiredPlan,
      blockers: snap.analysis.blockers,
      score: snap.analysis.score,
    },
  ]);

exports.getSession = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(
    res,
    BUILDER.SESSION_FETCHED,
    await svc.getSession(req.user._id, req.user),
  );
});

exports.start = asyncHandler(async (req, res) =>
  successResponse(
    res,
    BUILDER.SESSION_STARTED,
    await svc.start(req.user._id, req.user, req.body?.mode),
    201,
  ),
);

exports.message = asyncHandler(async (req, res) =>
  successResponse(
    res,
    BUILDER.MESSAGE_PROCESSED,
    await svc.message(req.user._id, req.user, req.body),
  ),
);

exports.reset = asyncHandler(async (req, res) =>
  successResponse(
    res,
    BUILDER.SESSION_RESTARTED,
    await svc.start(req.user._id, req.user, "fresh"),
    201,
  ),
);

exports.review = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(
    res,
    BUILDER.REVIEW_FETCHED,
    await svc.review(req.user._id),
  );
});

exports.resumeData = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(
    res,
    BUILDER.RESUME_DATA_FETCHED,
    await svc.resumeData(req.user._id),
  );
});

exports.templates = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(
    res,
    BUILDER.TEMPLATES_FETCHED,
    await svc.templates(req.user._id),
  );
});

exports.setTemplate = asyncHandler(async (req, res) => {
  const { templateId } = req.body || {};
  if (typeof templateId !== "string" || !RE_TEMPLATE_ID.test(templateId))
    throw appError(BUILDER.INVALID_TEMPLATE, 400);
  const snap = await svc.snapshot(req.user._id);
  if (!snap.permissions.templates.allowed)
    return denied(res, snap.permissions.templates, snap);
  if (!canUse(snap.subscription.plan, templateId))
    throw appError(BUILDER.TEMPLATE_LOCKED, 403);
  await svc.saveTemplate(req.user._id, templateId);
  return successResponse(res, BUILDER.TEMPLATE_SAVED, { templateId });
});

exports.ensureReady = asyncHandler(async (req, res, next) => {
  const snap = await svc.snapshot(req.user._id);
  if (snap.analysis.level !== "ready") {
    return denied(
      res,
      {
        code:
          snap.analysis.level === "blocked"
            ? "PROFILE_EMPTY"
            : "PROFILE_INCOMPLETE",
      },
      snap,
    );
  }
  return next();
});

exports.exportResume = asyncHandler(async (req, res) => {
  const { format } = req.params;
  if (!FORMAT_SET.has(format)) throw appError(RESUME.INVALID_FORMAT, 400);
  const snap = await svc.snapshot(req.user._id);
  const gate = snap.permissions.download[format];
  if (!gate.allowed) return denied(res, gate, snap);

  const { buffer, mime, filename } = await exportResume(
    format,
    snap.full,
    snap.setting,
  );
  res.set({
    "Content-Type": mime,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Content-Length": buffer.length,
    "Cache-Control": "no-store",
  });
  return res.send(buffer);
});
