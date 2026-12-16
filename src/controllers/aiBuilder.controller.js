const svc = require("../services/aiBuilder.service");
const { exportResume, FORMATS } = require("../services/resumeExport.service");
const { successResponse, errorResponse } = require("../utils/apiResponse");
const { asyncHandler } = require("../utils/asyncHandler");
const { appError } = require("../utils/appError");

const MESSAGES = {
  PROFILE_EMPTY:
    "Add your basic details first. I couldn't find enough usable information yet.",
  PROFILE_INCOMPLETE: "Complete the missing sections first.",
  PLAN_REQUIRED: "This needs a higher plan.",
};
const FORMAT_SET = new Set(FORMATS);
const RE_TEMPLATE_ID = /^[a-z0-9-]{1,40}$/;

const denied = (res, gate, snap) =>
  errorResponse(res, MESSAGES[gate.code] || "Not allowed", 403, [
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
    "AI session",
    await svc.getSession(req.user._id, req.user),
  );
});

exports.start = asyncHandler(async (req, res) =>
  successResponse(
    res,
    "AI session started",
    await svc.start(req.user._id, req.user, req.body?.mode),
    201,
  ),
);

exports.message = asyncHandler(async (req, res) =>
  successResponse(
    res,
    "OK",
    await svc.message(req.user._id, req.user, req.body),
  ),
);

exports.reset = asyncHandler(async (req, res) =>
  successResponse(
    res,
    "AI session restarted",
    await svc.start(req.user._id, req.user, "fresh"),
    201,
  ),
);

exports.review = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(res, "Review", await svc.review(req.user._id));
});

exports.resumeData = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(
    res,
    "Resume data",
    await svc.resumeData(req.user._id),
  );
});

exports.templates = asyncHandler(async (req, res) => {
  res.set("Cache-Control", "no-store");
  return successResponse(res, "Templates", await svc.templates(req.user._id));
});

exports.setTemplate = asyncHandler(async (req, res) => {
  const { templateId } = req.body || {};
  if (typeof templateId !== "string" || !RE_TEMPLATE_ID.test(templateId))
    throw appError("Invalid template.", 400);
  const snap = await svc.snapshot(req.user._id);
  if (!snap.permissions.templates.allowed)
    return denied(res, snap.permissions.templates, snap);
  await svc.saveTemplate(req.user._id, templateId);
  return successResponse(res, "Template saved", { templateId });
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
  if (!FORMAT_SET.has(format))
    throw appError("Format must be pdf or docx.", 400);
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
