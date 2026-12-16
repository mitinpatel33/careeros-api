const mongoose = require("mongoose");
const { AiSession } = require("../models/AiSession");
const Profile = require("../models/candidate-profile.model.js");
const { User } = require("../models/user.model.js");
const Subscription = require("../models/Subscription");
const {
  fetchFullProfileByUserId,
} = require("../controllers/candidateProfile.controller.js");
const {
  resolveDataSteps,
  sanitizeSelection,
} = require("../config/profileSteps");
const { DEFAULT_TEMPLATE } = require("../config/templates");
const { appError } = require("../utils/appError");
const F = require("../config/aiFlow");
const engine = require("./aiBuilder.engine");
const analysis = require("./aiBuilder.analysis");

const { ProfileSetting, ProfilePersonalInfo } = Profile;
const SINGLE = {
  personal: ProfilePersonalInfo,
  summary: Profile.ProfileSummary,
  contact: Profile.ProfileContactInfo,
  social: Profile.ProfileSocialInfo,
  ...Profile.EXTRA_SINGLE_MODELS,
};
const LIST = {
  skills: Profile.ProfileSkill,
  educations: Profile.ProfileEducation,
  experiences: Profile.ProfileExperience,
  projects: Profile.ProfileProject,
  certificates: Profile.ProfileCertificate,
  achievements: Profile.ProfileAchievement,
  languages: Profile.ProfileLanguage,
  ...Profile.EXTRA_LIST_MODELS,
};
const MODELS = { ...SINGLE, ...LIST };
const LIST_SORT = { displayOrder: 1, createdAt: -1 };
const PROBE = {
  contact: { mobile: { $nin: [null, ""] } },
  summary: { professionalSummary: { $nin: [null, ""] } },
};

const ACTIONS = new Set([
  "skip",
  "back",
  "reset",
  "confirm_reset",
  "cancel",
  "skip_step",
  "skip_rest",
  "jump",
  "yes",
  "no",
]);
const QUESTION_KEYS_SET = new Set(F.QUESTION_STEP_KEYS);
const UPSERT = { upsert: true, runValidators: true, setDefaultsOnInsert: true };

const HOW_TO_OPEN = Object.freeze({
  recommended: "segmented-switch",
  options: [
    {
      id: "mode-switch",
      label: "Manual | AI switch in the resume builder header (primary)",
    },
    {
      id: "launcher",
      label:
        "Floating 'Build with Career-OS AI' button on dashboard / empty profile",
    },
    {
      id: "nudge",
      label:
        "Smart banner when profile completion is below 60% or an unfinished AI session exists",
    },
    { id: "shortcut", label: "Ctrl/Cmd + K command: 'Open AI mode'" },
  ],
});

const toStr = (val, maxLen = 2000) => {
  if (val == null) return "";
  if (typeof val === "object") {
    if ("value" in val && val.value != null)
      return String(val.value).slice(0, maxLen);
    if ("label" in val && val.label != null)
      return String(val.label).slice(0, maxLen);
    return "";
  }
  return String(val).slice(0, maxLen);
};

const toStrArr = (val, maxItems = 50, maxLen = 200) => {
  const out = [];
  const walk = (item) => {
    if (out.length >= maxItems || item == null) return;
    if (Array.isArray(item)) {
      for (let i = 0; i < item.length && out.length < maxItems; i++)
        walk(item[i]);
      return;
    }
    if (typeof item === "object") {
      if ("value" in item && item.value != null) walk(item.value);
      return;
    }
    const s = String(item).trim().slice(0, maxLen);
    if (s) out.push(s);
  };
  walk(val);
  return out;
};

const sanitizeSetting = (setting) => {
  if (!setting || typeof setting !== "object") return null;
  const payload = {};
  if (setting.profession !== undefined)
    payload.profession = toStr(setting.profession, 80);
  if (setting.selectedSteps !== undefined)
    payload.selectedSteps = toStrArr(setting.selectedSteps, 100, 80);
  if (setting.templateId !== undefined)
    payload.templateId = toStr(setting.templateId, 80);
  return Object.keys(payload).length ? payload : null;
};

const sanitizeCommitData = (step, data) => {
  if (Array.isArray(data)) {
    return data.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      if (!Array.isArray(entry.technologies)) return entry;
      return { ...entry, technologies: toStrArr(entry.technologies, 20, 60) };
    });
  }
  if (
    data &&
    typeof data === "object" &&
    step === "summary" &&
    data.professionalSummary !== undefined
  ) {
    return {
      ...data,
      professionalSummary: toStr(data.professionalSummary, 1000),
    };
  }
  return data;
};

const loadUser = async (reqUser) => {
  if (reqUser?.firstName) {
    return {
      firstName: toStr(reqUser.firstName, 120),
      lastName: toStr(reqUser.lastName || "", 120),
      email: toStr(reqUser.email || "", 200),
    };
  }
  const u = await User.findById(reqUser._id)
    .select("firstName lastName email")
    .lean();
  return {
    firstName: toStr(u?.firstName || "", 120),
    lastName: toStr(u?.lastName || "", 120),
    email: toStr(u?.email || "", 200),
  };
};

const sanitizeInput = (body = {}) => {
  const action = body.action ? String(body.action) : null;
  if (action && !ACTIONS.has(action)) throw appError("Unknown action.", 400);
  const raw = body.text ?? body.value ?? "";
  const text = toStr(raw, 2000);
  let target;
  if (action === "jump") {
    target = body.target ? String(body.target) : undefined;
    if (!(target === "jobTitle" || QUESTION_KEYS_SET.has(target))) {
      throw appError("Unknown section.", 400);
    }
  }
  return { text, action, target };
};

const buildDocs = async (Model, userId, items) => {
  const now = new Date();
  const docs = new Array(items.length);
  const validations = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const doc = new Model({
      ...items[i],
      _id: new mongoose.Types.ObjectId(),
      userId,
      displayOrder: i,
      createdAt: now,
      updatedAt: now,
    });
    docs[i] = doc;
    validations[i] = doc.validate();
  }
  await Promise.all(validations);
  return docs.map((d) => d.toObject());
};

const writeStep = async (userId, step, data, state) => {
  const cleanData = sanitizeCommitData(step, data);
  if (SINGLE[step]) {
    const payload =
      step === "contact" && state.user?.email
        ? { email: state.user.email, ...cleanData }
        : cleanData;
    return SINGLE[step].updateOne(
      { userId },
      { $set: { ...payload, userId } },
      UPSERT,
    );
  }
  const Model = LIST[step];
  const docs = await buildDocs(Model, userId, cleanData);
  const ops = [{ deleteMany: { filter: { userId } } }];
  for (let i = 0; i < docs.length; i++)
    ops.push({ insertOne: { document: docs[i] } });
  return Model.bulkWrite(ops);
};

const persistCommits = async (userId, result) => {
  const jobs = [];
  const settingPayload = sanitizeSetting(result.setting);
  if (settingPayload)
    jobs.push(
      ProfileSetting.updateOne({ userId }, { $set: settingPayload }, UPSERT),
    );
  if (result.personal)
    jobs.push(
      ProfilePersonalInfo.updateOne(
        { userId },
        { $set: { ...result.personal, userId } },
        UPSERT,
      ),
    );
  for (let i = 0; i < result.commits.length; i++) {
    const c = result.commits[i];
    jobs.push(writeStep(userId, c.step, c.data, result.state));
  }
  if (!jobs.length) return;
  try {
    await Promise.all(jobs);
  } catch (e) {
    if (e.name === "ValidationError") {
      throw appError(
        "Some details couldn't be saved. Please re-check your last answer.",
        422,
      );
    }
    if (e.name === "CastError") {
      console.error("[aiBuilder.persistCommits CastError]", {
        path: e.path,
        value: e.value,
        message: e.message,
      });
      throw appError(`Invalid format for ${e.path || "field"}.`, 400);
    }
    throw e;
  }
};

const snapshot = async (userId) => {
  const [full, setting, sub] = await Promise.all([
    fetchFullProfileByUserId(userId),
    ProfileSetting.findOne({ userId })
      .select("profession selectedSteps templateId")
      .lean(),
    Subscription.effective(userId),
  ]);
  const a = analysis.analyze(full, setting);
  const permissions = analysis.permissions(a, sub.plan);
  return { full, setting, subscription: sub, analysis: a, permissions };
};

const buildReview = async (userId, state) => {
  const snap = await snapshot(userId);
  const profession = snap.setting?.profession || state?.profession;
  const template = analysis.templateInfo(
    profession,
    snap.subscription.plan,
    snap.setting?.templateId,
  );
  const closing = analysis.composeReview(
    snap.analysis,
    snap.permissions,
    { ...state, profession },
    template,
  );
  return {
    analysis: snap.analysis,
    permissions: snap.permissions,
    upgrade: analysis.upgradeInfo(snap.permissions),
    template,
    actions: closing.actions,
    messages: closing.messages,
  };
};

const toPayload = (result, extra = {}) => ({
  stage: result.view.stage,
  progress: result.view.progress,
  messages: result.messages,
  input: result.view.input,
  menu: result.view.menu,
  warning: result.warning || null,
  confirm: result.confirm || null,
  review: null,
  ...extra,
});

const trim = (m) => ({
  role: m.role,
  type: m.type || "text",
  text: toStr(m.text, 800),
});

exports.getSession = async (userId, reqUser) => {
  const [doc, user] = await Promise.all([
    AiSession.findOne({ userId }).lean(),
    loadUser(reqUser),
  ]);
  if (!doc) {
    const prof = await ProfileSetting.findOne({ userId })
      .select("profession")
      .lean();
    const w = engine.welcome(user, { hasProfile: Boolean(prof?.profession) });
    return {
      exists: false,
      ...toPayload(w),
      transcript: [],
      user,
      howToOpen: HOW_TO_OPEN,
    };
  }
  const r = engine.resume(doc.state);
  const payload = toPayload(r, {
    exists: true,
    rev: doc.rev,
    user,
    transcript: (doc.transcript || []).slice(-F.POLICY.maxTranscript),
  });
  if (doc.state?.stage === "review") {
    const review = await buildReview(userId, doc.state);
    payload.review = review;
    payload.messages = review.messages;
  }
  return payload;
};

exports.start = async (userId, reqUser, mode = "fresh") => {
  const user = await loadUser(reqUser);
  const opts = { mode: mode === "continue" ? "continue" : "fresh" };

  if (opts.mode === "continue") {
    const [setting, personal] = await Promise.all([
      ProfileSetting.findOne({ userId })
        .select("profession selectedSteps")
        .lean(),
      ProfilePersonalInfo.findOne({ userId }).select("jobTitle").lean(),
    ]);
    if (setting?.profession) {
      const normalizedSteps = toStrArr(setting.selectedSteps, 100, 80);
      const steps = resolveDataSteps({
        profession: setting.profession,
        selectedSteps: sanitizeSelection(setting.profession, normalizedSteps),
      }).filter((k) => k !== "personal");

      const flags = await Promise.all(
        steps.map((k) => MODELS[k].exists({ userId, ...(PROBE[k] || {}) })),
      );
      const existingSteps = steps.filter((_, i) => Boolean(flags[i]));
      const existingSet = new Set(existingSteps);

      const [skills, exps, edu] = await Promise.all([
        existingSet.has("skills")
          ? Profile.ProfileSkill.find({ userId })
              .sort(LIST_SORT)
              .limit(5)
              .select("skillName")
              .lean()
          : [],
        existingSet.has("experiences")
          ? Profile.ProfileExperience.find({ userId })
              .sort(LIST_SORT)
              .limit(5)
              .select("companyName startDate endDate isCurrentCompany")
              .lean()
          : [],
        existingSet.has("educations")
          ? Profile.ProfileEducation.find({ userId })
              .sort(LIST_SORT)
              .limit(1)
              .select("degree instituteName")
              .lean()
          : [],
      ]);

      Object.assign(opts, {
        setting: { ...setting, selectedSteps: normalizedSteps },
        personal,
        existingSteps,
        facts: {
          skills: skills.map((s) => s.skillName),
          company: exps[0]?.companyName,
          years: engine._internals.totalYears(exps),
          education: edu[0]
            ? { degree: edu[0].degree, instituteName: edu[0].instituteName }
            : undefined,
        },
      });
    }
  }

  const result = engine.start(user, opts);
  const transcript = result.messages.map(trim);

  try {
    const doc = await AiSession.findOneAndUpdate(
      { userId },
      { $set: { state: result.state, transcript }, $inc: { rev: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();

    const payload = toPayload(result, { exists: true, rev: doc.rev, user });
    if (result.state.stage === "review") {
      const review = await buildReview(userId, result.state);
      payload.review = review;
      payload.messages = [...result.messages, ...review.messages];
    }
    return payload;
  } catch (e) {
    if (e.name === "CastError") {
      console.error("[aiBuilder.start CastError]", {
        path: e.path,
        value: e.value,
        message: e.message,
      });
      throw appError(`Invalid value for ${e.path || "session field"}.`, 400);
    }
    throw e;
  }
};

exports.message = async (userId, reqUser, body) => {
  const input = sanitizeInput(body);
  const doc = await AiSession.findOne({ userId }).lean();
  if (!doc) throw appError("No active AI session. Start one first.", 404);

  const result = engine.turn(doc.state, input);
  if (result.reset) return exports.start(userId, reqUser, "fresh");

  await persistCommits(userId, result);
  const payload = toPayload(result);
  const log = [];
  if (input.text)
    log.push({ role: "user", type: "text", text: toStr(input.text, 800) });
  for (let i = 0; i < result.messages.length; i++)
    log.push(trim(result.messages[i]));

  if (result.state.stage === "review") {
    const review = await buildReview(userId, result.state);
    payload.review = review;
    payload.messages = [...result.messages, ...review.messages];
    for (let i = 0; i < review.messages.length; i++)
      log.push(trim(review.messages[i]));
  }

  const upd = await AiSession.updateOne(
    { userId, rev: doc.rev },
    {
      $set: { state: result.state },
      $inc: { rev: 1 },
      $push: { transcript: { $each: log, $slice: -F.POLICY.maxTranscript } },
    },
  );
  if (!upd.matchedCount)
    throw appError(
      "Your previous message is still being processed. Please try again.",
      409,
    );
  return { ...payload, rev: doc.rev + 1 };
};

exports.review = async (userId) => {
  const doc = await AiSession.findOne({ userId })
    .select("state.profession state.user")
    .lean();
  const review = await buildReview(userId, doc?.state);
  return { stage: "review", review, messages: review.messages };
};

exports.templates = async (userId) => {
  const [setting, sub] = await Promise.all([
    ProfileSetting.findOne({ userId }).select("profession templateId").lean(),
    Subscription.effective(userId),
  ]);
  return {
    plan: sub.plan,
    catalog: analysis.templateCatalog(sub.plan),
    template: analysis.templateInfo(
      setting?.profession,
      sub.plan,
      setting?.templateId,
    ),
    defaultTemplate: DEFAULT_TEMPLATE,
  };
};

exports.saveTemplate = (userId, templateId) =>
  ProfileSetting.updateOne(
    { userId },
    { $set: { templateId: toStr(templateId, 80) } },
    UPSERT,
  );

exports.snapshot = snapshot;
exports.resumeData = (userId) => fetchFullProfileByUserId(userId);
