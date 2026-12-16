const {
  resolveDataSteps,
  stepWeight,
  EXTRA_STEPS,
} = require("../config/profileSteps");
const { PLANS } = require("../config/plans");
const {
  canUse,
  tierOf,
  resolveTemplate,
  DEFAULT_TEMPLATE,
  FREE,
  PREMIUM,
} = require("../config/templates");
const F = require("../config/aiFlow");

const { POLICY } = F;
const SOCIAL_FIELDS = [
  "linkedInUrl",
  "gitHubUrl",
  "portfolioUrl",
  "websiteUrl",
];
const MAIN_CORE_SET = new Set([
  "educations",
  "experiences",
  "skills",
  "projects",
]);
const NON_MAIN_SET = new Set([
  "personal",
  "summary",
  "contact",
  "social",
  "certificates",
  "achievements",
  "languages",
]);
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const RE_DIGIT = /\d/;

const hasFields = (o, names) => {
  if (!o || typeof o !== "object") return false;
  for (let i = 0; i < names.length; i++) {
    const v = o[names[i]];
    if (v !== undefined && v !== null && v !== "") return true;
  }
  return false;
};

const len = (a) => (Array.isArray(a) ? a.length : 0);

const fractionOf = (key, full = {}) => {
  switch (key) {
    case "personal":
      return (
        (full.personal?.firstName ? 0.5 : 0) +
        (full.personal?.jobTitle ? 0.5 : 0)
      );
    case "summary": {
      const n = (full.summary?.professionalSummary || "").length;
      return n >= 60 ? 1 : n > 0 ? 0.5 : 0;
    }
    case "contact":
      return (
        (full.contact?.mobile ? 0.6 : 0) +
        (full.contact?.city || full.contact?.country ? 0.4 : 0)
      );
    case "social":
      return hasFields(full.social, SOCIAL_FIELDS) ? 1 : 0;
    case "skills":
      return Math.min(1, len(full.skills) / 5);
    case "educations":
      return len(full.education) ? 1 : 0;
    case "experiences":
      return len(full.experience) ? 1 : 0;
    case "projects":
      return len(full.projects) ? 1 : 0;
    case "certificates":
      return len(full.certificates) ? 1 : 0;
    case "achievements":
      return len(full.achievements) ? 1 : 0;
    case "languages":
      return len(full.languages) ? 1 : 0;
    default: {
      const extra = full.extras?.[key];
      if (Array.isArray(extra)) return extra.length ? 1 : 0;
      const fields = EXTRA_STEPS[key]?.fields || [];
      const names = fields.map((f) => f.name);
      return hasFields(extra, names) ? 1 : 0;
    }
  }
};

const scoreLabel = (score) =>
  score < 30
    ? "Just started"
    : score < 50
      ? "Getting there"
      : score < 70
        ? "Good progress"
        : score < 85
          ? "Strong"
          : "Outstanding";

const buildTips = (full = {}, sections = []) => {
  const tips = [];
  const usedSteps = new Set();
  const addTip = (tip) => {
    tips.push(tip);
    if (tip.step) usedSteps.add(tip.step);
  };

  const summary = full.summary?.professionalSummary || "";
  if (!summary) {
    addTip({
      id: "summary",
      severity: "high",
      step: "summary",
      message:
        "Add a professional summary — I can draft one for you in a click.",
    });
  } else if (summary.length < 120) {
    addTip({
      id: "summary-short",
      severity: "low",
      step: "summary",
      message: "Your summary is short. Two or three sentences work best.",
    });
  }

  const skillCount = len(full.skills);
  if (skillCount > 0 && skillCount < 5) {
    addTip({
      id: "skills-few",
      severity: "medium",
      step: "skills",
      message: "Add at least 5 skills — recruiters search by skill keywords.",
    });
  }

  const exps = Array.isArray(full.experience) ? full.experience : [];
  let noMetrics = 0;
  let noDesc = 0;
  for (let i = 0; i < exps.length; i++) {
    const desc = exps[i]?.description;
    if (!desc) noDesc++;
    else if (!RE_DIGIT.test(desc)) noMetrics++;
  }
  if (noMetrics)
    addTip({
      id: "metrics",
      severity: "medium",
      step: "experiences",
      message:
        "Add numbers to your experience (%, users, time or money saved) to show impact.",
    });
  if (noDesc)
    addTip({
      id: "exp-desc",
      severity: "medium",
      step: "experiences",
      message:
        "Describe what you achieved in each job — one or two lines is enough.",
    });
  if (!full.social?.linkedInUrl) {
    addTip({
      id: "linkedin",
      severity: "low",
      step: "social",
      message: "Link your LinkedIn profile to build trust with recruiters.",
    });
  }

  const missingZero = sections
    .filter((s) => s.fraction === 0)
    .sort((a, b) => b.weight - a.weight);

  let addedMissing = 0;
  for (let i = 0; i < missingZero.length && addedMissing < 3; i++) {
    const m = missingZero[i];
    if (!usedSteps.has(m.key)) {
      addTip({
        id: `missing-${m.key}`,
        severity: m.weight >= 10 ? "high" : "medium",
        step: m.key,
        message: `Add your ${m.label.toLowerCase()} to strengthen your resume.`,
      });
      addedMissing++;
    }
  }

  tips.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  return tips.slice(0, 6);
};

exports.analyze = (full = {}, setting = null) => {
  const steps = resolveDataSteps(setting);
  const sections = new Array(steps.length);
  let total = 0;
  let done = 0;
  let hasMainCandidate = false;
  let hasMainFilled = false;

  for (let i = 0; i < steps.length; i++) {
    const key = steps[i];
    const weight = stepWeight(key);
    const rawFrac = fractionOf(key, full);
    const fraction = Math.round(rawFrac * 100) / 100;
    sections[i] = { key, label: F.stepLabel(key), weight, fraction };
    total += weight;
    done += weight * fraction;

    if (MAIN_CORE_SET.has(key) || EXTRA_STEPS[key]?.kind === "list")
      hasMainCandidate = true;
    if (!NON_MAIN_SET.has(key) && rawFrac > 0) hasMainFilled = true;
  }

  const score = total ? Math.round((done / total) * 100) : 0;
  const essentials = {
    personal: fractionOf("personal", full) === 1,
    contact: Boolean(full.contact?.mobile),
    mainSection: hasMainCandidate && hasMainFilled,
  };
  const essentialsOk =
    essentials.personal && essentials.contact && essentials.mainSection;
  const level =
    score < POLICY.blockedScore
      ? "blocked"
      : score >= POLICY.readyScore && essentialsOk
        ? "ready"
        : "partial";

  const missing = [];
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    if (s.fraction < 1)
      missing.push({ key: s.key, label: s.label, weight: s.weight });
  }

  const blockers = [];
  if (!essentials.contact)
    blockers.push({
      step: "contact",
      message: "Add a mobile number so recruiters can reach you.",
    });
  if (!essentials.mainSection)
    blockers.push({
      step: "experiences",
      message:
        "Add at least one of: education, experience, skills or projects.",
    });
  if (score < POLICY.readyScore)
    blockers.push({
      step: null,
      message: `Reach ${POLICY.readyScore}% completion (you're at ${score}%).`,
    });

  return {
    score,
    label: scoreLabel(score),
    level,
    essentials,
    sections,
    missing,
    blockers,
    tips: buildTips(full, sections),
  };
};

const planOk = (plan, min) =>
  (PLANS[plan]?.rank ?? 0) >= (PLANS[min]?.rank ?? 0);
const gate = (allowed, code, extra = {}) =>
  allowed ? { allowed: true } : { allowed: false, code, ...extra };

exports.permissions = (analysisData, plan) => {
  const { level } = analysisData;
  const lock = level === "blocked" ? "PROFILE_EMPTY" : "PROFILE_INCOMPLETE";

  const publish =
    level !== "ready"
      ? gate(false, lock)
      : gate(planOk(plan, POLICY.publishMinPlan), "PLAN_REQUIRED", {
          requiredPlan: POLICY.publishMinPlan,
        });

  const dl = (fmt) =>
    level === "blocked"
      ? gate(false, lock)
      : gate(planOk(plan, POLICY.downloadMinPlan[fmt]), "PLAN_REQUIRED", {
          requiredPlan: POLICY.downloadMinPlan[fmt],
        });

  return {
    level,
    plan,
    templates: gate(level !== "blocked", lock),
    publish,
    download: { pdf: dl("pdf"), docx: dl("docx") },
  };
};

exports.upgradeInfo = (perms) => {
  const needed = [perms.publish, perms.download.pdf, perms.download.docx]
    .filter((p) => p.code === "PLAN_REQUIRED")
    .map((p) => p.requiredPlan);
  if (!needed.length) return null;
  needed.sort((a, b) => (PLANS[b]?.rank ?? 0) - (PLANS[a]?.rank ?? 0));
  const requiredPlan = needed[0];
  return {
    requiredPlan,
    name: PLANS[requiredPlan].name,
    prices: PLANS[requiredPlan].prices,
    quoteEndpoint: "POST /api/payments/quote",
  };
};

exports.templateInfo = (profession, plan, currentId) => {
  const recommended = F.metaOf(profession).template;
  return {
    current: currentId || null,
    effective: resolveTemplate(currentId, plan),
    recommended: canUse(plan, recommended) ? recommended : DEFAULT_TEMPLATE,
    recommendedLocked: !canUse(plan, recommended)
      ? { id: recommended, requiredPlan: tierOf(recommended) }
      : null,
  };
};

exports.templateCatalog = (plan) => {
  const mk = (id) => ({
    id,
    tier: tierOf(id),
    locked: !canUse(plan, id),
    requiredPlan: tierOf(id),
  });
  return {
    free: FREE.map(mk),
    premium: PREMIUM.map(mk),
    note: "Pro-tier template ids come from the UI catalogue; any id outside free/premium is treated as 'pro'.",
  };
};

exports.composeReview = (analysisData, perms, state, template) => {
  const { score, label, level, blockers, tips } = analysisData;
  const name = state?.user?.firstName ? `, ${state.user.firstName}` : "";
  const m = (text, type = "text") => ({ role: "ai", type, text });
  const messages = [];
  let actions = [];

  if (level === "blocked") {
    messages.push(
      m(
        `I couldn't collect enough usable information to build your resume yet (${score}% complete).`,
        "warning",
      ),
    );
    messages.push(
      m(
        "Templates, publishing and downloads unlock once the basics are in. Start over, or open a section below and add real details.",
        "warning",
      ),
    );
    actions = [
      { id: "reset", label: "Start over" },
      ...blockers
        .filter((b) => b.step)
        .map((b) => ({
          id: "jump",
          target: b.step,
          label: `Fix: ${F.stepLabel(b.step)}`,
        })),
    ];
  } else if (level === "partial") {
    messages.push(
      m(
        `Nice progress${name}! Your resume is ${score}% complete — ${label.toLowerCase()}.`,
        "success",
      ),
    );
    messages.push(
      m(
        `To publish it, you still need: ${blockers.map((b) => b.message.replace(/\.$/, "")).join("; ")}.`,
        "info",
      ),
    );
    messages.push(
      m("You can already pick a template to preview how it looks.", "info"),
    );
    actions = [
      { id: "choose_template", label: "Choose a template" },
      ...blockers
        .filter((b) => b.step)
        .map((b) => ({
          id: "jump",
          target: b.step,
          label: `Complete: ${F.stepLabel(b.step)}`,
        })),
    ];
  } else {
    messages.push(
      m(
        `Your resume is complete${name}! Score: ${score}% — ${label}.`,
        "success",
      ),
    );
    messages.push(
      m(
        `I'd suggest the "${template.recommended}" template for a ${F.metaOf(state?.profession).label} profile. Then you can publish a live link and download PDF or Word.`,
        "success",
      ),
    );
    actions = [
      { id: "choose_template", label: "Choose a template" },
      { id: "publish", label: "Publish my resume" },
      { id: "download", label: "Download PDF / Word" },
    ];
  }
  if (tips.length) {
    messages.push(
      m(
        `Ideas to make it stronger:\n${tips
          .slice(0, 3)
          .map((t) => `• ${t.message}`)
          .join("\n")}`,
        "tip",
      ),
    );
  }
  return { messages, actions };
};
