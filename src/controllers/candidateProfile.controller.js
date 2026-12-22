// controllers/candidate-profile.controller.js
const mongoose = require("mongoose");
const {
  ProfileAchievement,
  ProfileCertificate,
  ProfileContactInfo,
  ProfileEducation,
  ProfileExperience,
  ProfileLanguage,
  ProfilePersonalInfo,
  ProfileProject,
  ProfileSkill,
  ProfileSocialInfo,
  ProfileSummary,
  ProfileSetting,
  EXTRA_SINGLE_MODELS,
  EXTRA_LIST_MODELS,
} = require("../models/candidate-profile.model.js");
const { User } = require("../models/user.model.js");
const {
  extractTextFromBuffer,
  parseResumeData,
} = require("../services/resumeParser.service.js");
const { successResponse } = require("../utils/apiResponse.js");
const { asyncHandler } = require("../utils/asyncHandler");
const { appError } = require("../utils/appError");
const {
  stepWeight,
  resolveDataSteps,
  sanitizeSelection,
  DATE_FIELD_NAMES,
  PROFESSIONS,
} = require("../config/profileSteps.js");

const singleSectionModels = {
  personal: ProfilePersonalInfo,
  summary: ProfileSummary,
  contact: ProfileContactInfo,
  social: ProfileSocialInfo,
  settings: ProfileSetting,
  ...EXTRA_SINGLE_MODELS, // medicalRegistration, barCouncil, caMembership, cmaMembership
};

const collectionSectionModels = {
  skills: ProfileSkill,
  educations: ProfileEducation,
  experiences: ProfileExperience,
  projects: ProfileProject,
  certificates: ProfileCertificate,
  achievements: ProfileAchievement,
  languages: ProfileLanguage,
  ...EXTRA_LIST_MODELS, // specializations, research, articleship, ...
};

const ALL_MODELS = { ...singleSectionModels, ...collectionSectionModels };
const LIST_SORT = { displayOrder: 1, createdAt: -1 }; // matches the compound index

// exported so the router can register one route set per section from these keys
exports.SINGLE_SECTIONS = Object.keys(singleSectionModels);
exports.COLLECTION_SECTIONS = Object.keys(collectionSectionModels);

/* ------------------------------ helpers ------------------------------ */
// never let the client overwrite ownership / system fields
const clean = ({ _id, userId, createdAt, updatedAt, __v, ...rest } = {}) =>
  rest;

// "settings" is a whitelist: profession goes through PUT /profession and publish state
// through /publish and /unpublish, so only the template can be written here
const sanitizeBody = (section, body) => {
  const data = clean(body);
  if (section !== "settings") return data;
  return data.templateId ? { templateId: data.templateId } : {};
};

const assertId = (id, section) => {
  if (!mongoose.isValidObjectId(id))
    throw appError(`${section} record not found.`, 404);
};

const readSection = (key, userId) =>
  singleSectionModels[key]
    ? singleSectionModels[key].findOne({ userId }).lean()
    : collectionSectionModels[key].find({ userId }).sort(LIST_SORT).lean();

// one indexed read (userId unique index)
const getUserSetting = (userId) =>
  ProfileSetting.findOne({ userId })
    .select("profession selectedSteps templateId isPublished")
    .lean();

/**
 * Replacing a list = build -> validate -> write.
 * Validation is in memory and happens BEFORE the delete, so one bad record can never
 * wipe the data that is already saved.
 */
const buildDocs = async (Model, userId, items) => {
  const now = new Date();
  const docs = items.map(
    (item, i) =>
      new Model({
        ...clean(item),
        _id: new mongoose.Types.ObjectId(),
        userId,
        displayOrder: i, // keep the order the user submitted
        createdAt: now,
        updatedAt: now,
      }),
  );
  await Promise.all(docs.map((doc) => doc.validate()));
  return docs.map((doc) => doc.toObject());
};

// one round trip (ordered bulkWrite: deleteMany, then inserts)
const writeDocs = async (Model, userId, docs) => {
  if (!docs.length) {
    await Model.deleteMany({ userId });
    return [];
  }
  await Model.bulkWrite([
    { deleteMany: { filter: { userId } } },
    ...docs.map((document) => ({ insertOne: { document } })),
  ]);
  return docs;
};

const replaceCollection = async (Model, userId, items) =>
  writeDocs(Model, userId, await buildDocs(Model, userId, items));

const RESERVED_SLUGS = new Set([
  "admin",
  "api",
  "www",
  "support",
  "blog",
  "help",
  "login",
  "signup",
]);

const normalizeSlug = (slug) =>
  String(slug ?? "")
    .trim()
    .toLowerCase();

const slugError = (slug) => {
  if (!slug || slug.length < 3 || slug.length > 30)
    return "Slug must be 3-30 characters.";
  if (!/^[a-z0-9-]+$/.test(slug))
    return "Only lowercase letters, numbers, and hyphens.";
  if (RESERVED_SLUGS.has(slug)) return "This URL is reserved.";
  return null;
};

/* ------------------------------ profession ------------------------------ */
// GET /candidate/profile/profession
exports.getProfessionSetup = asyncHandler(async (req, res) => {
  const setting = await getUserSetting(req.user._id);
  const profession = setting?.profession ?? null;
  return successResponse(res, "Profession fetched successfully.", {
    profession,
    selectedSteps: profession
      ? sanitizeSelection(profession, setting.selectedSteps)
      : null,
  });
});

// PUT /candidate/profile/profession  { profession, selectedSteps? }
// Deselecting a step only hides it - the saved data is kept, so re-selecting restores it.
exports.saveProfessionSetup = asyncHandler(async (req, res) => {
  const { profession, selectedSteps } = req.body ?? {};
  if (!PROFESSIONS[profession]) throw appError("Invalid profession.", 400);

  const steps = sanitizeSelection(profession, selectedSteps);
  await ProfileSetting.updateOne(
    { userId: req.user._id },
    { $set: { profession, selectedSteps: steps } },
    { upsert: true, runValidators: true, setDefaultsOnInsert: true },
  );

  return successResponse(res, "Profession saved successfully.", {
    profession,
    selectedSteps: steps,
  });
});

/* --------------------------- single sections --------------------------- */
exports.getSingleSection = (section) =>
  asyncHandler(async (req, res) => {
    const data = await singleSectionModels[section]
      .findOne({ userId: req.user._id })
      .lean();
    return successResponse(res, `${section} fetched successfully.`, data);
  });

exports.saveSingleSection = (section) =>
  asyncHandler(async (req, res) => {
    const data = await singleSectionModels[section]
      .findOneAndUpdate(
        { userId: req.user._id },
        { $set: { ...sanitizeBody(section, req.body), userId: req.user._id } },
        {
          returnDocument: "after",
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        },
      )
      .lean();
    return successResponse(res, `${section} saved successfully.`, data);
  });

exports.deleteSingleSection = (section) =>
  asyncHandler(async (req, res) => {
    await singleSectionModels[section].deleteOne({ userId: req.user._id });
    return successResponse(res, `${section} deleted successfully.`, null);
  });

/* ------------------------------ collections ------------------------------ */
exports.getCollection = (section) =>
  asyncHandler(async (req, res) => {
    const data = await collectionSectionModels[section]
      .find({ userId: req.user._id })
      .sort(LIST_SORT)
      .lean();
    return successResponse(res, `${section} fetched successfully.`, data);
  });

exports.getCollectionById = (section) =>
  asyncHandler(async (req, res) => {
    assertId(req.params.id, section);
    const data = await collectionSectionModels[section]
      .findOne({ _id: req.params.id, userId: req.user._id })
      .lean();
    if (!data) throw appError(`${section} record not found.`, 404);
    return successResponse(res, `${section} fetched successfully.`, data);
  });

exports.saveCollection = (section) =>
  asyncHandler(async (req, res) => {
    const Model = collectionSectionModels[section];
    const userId = req.user._id;

    // update one record
    if (req.params.id) {
      assertId(req.params.id, section);
      const data = await Model.findOneAndUpdate(
        { _id: req.params.id, userId },
        { $set: clean(req.body) },
        { returnDocument: "after", runValidators: true },
      ).lean();
      if (!data) throw appError(`${section} record not found.`, 404);
      return successResponse(res, `${section} saved successfully.`, data);
    }

    // replace the whole list
    if (!Array.isArray(req.body))
      throw appError("An array of records is required.", 400);
    const data = await replaceCollection(Model, userId, req.body);
    return successResponse(res, `${section} saved successfully.`, data);
  });

exports.deleteCollection = (section) =>
  asyncHandler(async (req, res) => {
    assertId(req.params.id, section);
    const { deletedCount } = await collectionSectionModels[section].deleteOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!deletedCount) throw appError(`${section} record not found.`, 404);
    return successResponse(res, `${section} deleted successfully.`, null);
  });

/* ------------------------------ completion ------------------------------ */
exports.getCompletion = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const steps = resolveDataSteps(await getUserSetting(userId));

  // exists() is index-only (userId prefix); all checks run in parallel
  const found = await Promise.all(
    steps.map((key) => ALL_MODELS[key].exists({ userId })),
  );

  const completedSteps = [];
  let total = 0;
  let done = 0;
  steps.forEach((key, i) => {
    const weight = stepWeight(key);
    total += weight;
    if (found[i]) {
      done += weight;
      completedSteps.push(key);
    }
  });

  return successResponse(res, "Completion fetched successfully.", {
    completionPercentage: total ? Math.round((done / total) * 100) : 0,
    completedSteps,
  });
});

/* ---------------------- full profile (used by public page) ---------------------- */
exports.fetchFullProfileByUserId = async (userId) => {
  const setting = await getUserSetting(userId);
  const steps = resolveDataSteps(setting);

  const entries = await Promise.all(
    steps.map(async (key) => [key, await readSection(key, userId)]),
  );
  const byKey = Object.fromEntries(entries);

  // profession-specific sections, keyed by step key
  const extras = {};
  for (const key of steps) {
    if (EXTRA_SINGLE_MODELS[key] || EXTRA_LIST_MODELS[key])
      extras[key] = byKey[key];
  }

  return {
    profession: setting?.profession ?? null,
    templateId: setting?.templateId ?? null,
    personal: byKey.personal ?? null,
    summary: byKey.summary ?? null,
    education: byKey.educations ?? [],
    experience: byKey.experiences ?? [],
    skills: byKey.skills ?? [],
    projects: byKey.projects ?? [],
    certificates: byKey.certificates ?? [],
    achievements: byKey.achievements ?? [],
    languages: byKey.languages ?? [],
    social: byKey.social ?? null,
    contact: byKey.contact ?? null,
    extras,
  };
};

/* ----------------------------- publish helpers ----------------------------- */
// RESUME_DOMAIN may be "localhost:5000", "careeros.com" or a full "https://careeros.com"
const publicUrl = (req, slug) => {
  const base = process.env.RESUME_DOMAIN || req.headers.host;
  const origin = /^https?:\/\//i.test(base)
    ? base
    : `${req.protocol}://${base}`;
  return `${origin.replace(/\/$/, "")}/resume/${slug}`;
};

// keep the settings section in step with the user record
const syncSetting = (userId, isPublished) =>
  ProfileSetting.updateOne(
    { userId },
    { $set: { isPublished } },
    { upsert: true, setDefaultsOnInsert: true },
  );

/* --------------------------------- slug --------------------------------- */
exports.checkSlug = asyncHandler(async (req, res) => {
  const slug = normalizeSlug(req.query.slug);
  const error = slugError(slug);
  if (error) return res.status(400).json({ success: false, message: error });

  // the user's own current slug still counts as available
  const taken = await User.exists({
    profileSlug: slug,
    _id: { $ne: req.user._id },
  });
  res.json({ available: !taken });
});

exports.publishProfile = asyncHandler(async (req, res) => {
  const slug = normalizeSlug(req.body?.slug);
  const userId = req.user._id;

  const error = slugError(slug);
  if (error) return res.status(400).json({ success: false, message: error });

  // never publish an empty page
  if (!(await ProfilePersonalInfo.exists({ userId }))) {
    throw appError("Complete the Personal step before publishing.", 400);
  }

  const fullUrl = publicUrl(req, slug);
  const publishedAt = new Date();

  try {
    // the unique index on profileSlug is the "already taken" check (no race, one query less)
    await User.updateOne(
      { _id: userId },
      {
        $set: {
          profileSlug: slug,
          publishedUrl: fullUrl,
          isPublished: true,
          publishedAt,
        },
      },
    );
  } catch (e) {
    if (e.code === 11000) {
      return res
        .status(400)
        .json({ success: false, message: "This URL is already taken." });
    }
    throw e;
  }
  await syncSetting(userId, true); // only after the user record succeeded

  res.json({
    success: true,
    message: "Resume published!",
    url: fullUrl,
    data: {
      profileSlug: slug,
      publishedUrl: fullUrl,
      isPublished: true,
      publishedAt,
    },
  });
});

// POST /candidate/profile/unpublish  (keeps the slug, so republishing restores the same link)
exports.unpublishProfile = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  await Promise.all([
    User.updateOne({ _id: userId }, { $set: { isPublished: false } }),
    syncSetting(userId, false),
  ]);
  return successResponse(res, "Resume unpublished.", null);
});

/* ------------------------------ publish status ------------------------------ */
// GET /candidate/profile/published-url  (one indexed read by _id, 3 fields)
exports.getPublishStatus = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id)
    .select("profileSlug isPublished publishedAt")
    .lean();

  const slug = user?.profileSlug || null;
  const isPublished = Boolean(user?.isPublished && slug);

  return successResponse(res, "Publish status fetched successfully.", {
    profileSlug: slug,
    isPublished,
    // built from the CURRENT domain, so changing RESUME_DOMAIN never leaves stale links
    publishedUrl: isPublished ? publicUrl(req, slug) : null,
    publishedAt: user?.publishedAt ?? null,
  });
});

/* ------------------------------ all sections ------------------------------ */
// No `include` -> only the sections this user has (common + chosen + settings).
exports.getProfileSections = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const { include } = req.query;

  let requested;
  let setting; // already loaded when there is no `include`, so don't read it twice

  if (include) {
    requested = [
      ...new Set(
        String(include)
          .split(",")
          .map((s) => s.trim()),
      ),
    ].filter((k) => ALL_MODELS[k]);
  } else {
    setting = (await getUserSetting(userId)) ?? null;
    requested = [...resolveDataSteps(setting), "settings"];
  }

  const entries = await Promise.all(
    requested.map(async (key) => [
      key,
      key === "settings" && setting !== undefined
        ? setting
        : await readSection(key, userId),
    ]),
  );

  return successResponse(
    res,
    "Sections fetched successfully.",
    Object.fromEntries(entries),
  );
});

/* ------------------------------ resume import ------------------------------ */
exports.importResume = asyncHandler(async (req, res) => {
  if (!req.file)
    return res
      .status(400)
      .json({ success: false, message: "No file uploaded." });

  const rawText = await extractTextFromBuffer(
    req.file.buffer,
    req.file.mimetype,
  );
  const parsedData = await parseResumeData(rawText);

  res.status(200).json({
    success: true,
    message: "Resume parsed successfully",
    data: parsedData,
  });
});

function safeParseDate(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  const parsed = new Date(String(val).replace(/(\d+)(st|nd|rd|th)/i, "$1"));
  return isNaN(parsed.getTime()) ? null : parsed;
}

function normalizePayloadDates(data) {
  if (!data || typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map(normalizePayloadDates);

  const result = { ...data };
  for (const key of Object.keys(result)) {
    if (DATE_FIELD_NAMES.has(key)) result[key] = safeParseDate(result[key]);
    else if (result[key] && typeof result[key] === "object")
      result[key] = normalizePayloadDates(result[key]);
  }
  return result;
}

exports.bulkSaveProfile = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const payload = normalizePayloadDates(req.body) || {};

  // 1) Validate every list in memory before touching the DB.
  //    Empty lists are skipped: a resume without "projects" must not delete saved projects.
  const lists = await Promise.all(
    Object.entries(collectionSectionModels)
      .filter(([key]) => Array.isArray(payload[key]) && payload[key].length > 0)
      .map(async ([key, Model]) => [
        Model,
        await buildDocs(Model, userId, payload[key]),
      ]),
  );

  // 2) Prepare and validate every single section in memory before touching the DB.
  const singles = Object.entries(singleSectionModels)
    .map(([key, Model]) => [
      Model,
      payload[key] ? sanitizeBody(key, payload[key]) : {},
    ])
    .filter(([, data]) => Object.keys(data).length > 0);

  await Promise.all(
    singles.map(([Model, data]) => new Model({ ...data, userId }).validate()),
  );

  // 3) Write only after all single and list sections pass validation.
  await Promise.all([
    ...singles.map(([Model, data]) =>
      Model.updateOne(
        { userId },
        { $set: { ...data, userId } },
        { upsert: true, runValidators: true, setDefaultsOnInsert: true },
      ),
    ),
    ...lists.map(([Model, docs]) => writeDocs(Model, userId, docs)),
  ]);

  return successResponse(
    res,
    "Full profile imported and saved successfully.",
    null,
  );
});
