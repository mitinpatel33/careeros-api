const express = require("express");
const rateLimit = require("express-rate-limit");
// ADJUST if your auth middleware lives elsewhere (it must set req.user with _id)
const { protect } = require("../middlewares/auth.middleware");
const { requirePlan, requireTemplateAccess } = require("../middlewares/plan.middleware");
const { publishProfile } = require("../controllers/candidateProfile.controller");
const { POLICY } = require("../config/aiFlow");
const controller = require("../controllers/aiBuilder.controller");

const router = express.Router();
const limiter = (max) => rateLimit({ windowMs: 60_000, max, standardHeaders: true, legacyHeaders: false });

router.use(protect);

router.get("/session", controller.getSession); // open AI mode: welcome (new) or resume (existing)
router.post("/start", limiter(10), controller.start); // { mode: "fresh" | "continue" }
router.post("/message", limiter(60), controller.message); // one chat turn
router.post("/reset", limiter(10), controller.reset);
router.get("/review", controller.review); // score, tips, permissions
router.get("/resume-data", controller.resumeData); // live preview data
router.get("/templates", controller.templates);
router.put("/template", limiter(30), requireTemplateAccess, controller.setTemplate);
// publish = plan gate -> readiness gate -> your existing publish logic (same slug rules / unique index)
router.post("/publish", limiter(10), requirePlan(POLICY.publishMinPlan), controller.ensureReady, publishProfile);
router.get("/export/:format", limiter(10), controller.exportResume); // pdf | docx

module.exports = router;
