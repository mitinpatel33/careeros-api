/**
 * SINGLE SOURCE OF TRUTH (backend) for profession-wise profile steps.
 *
 *  - COMMON steps are always part of a profile.
 *  - Each profession offers OPTIONAL steps; the user picks which ones to keep
 *    (checkboxes). `defaults` are pre-checked.
 *  - EXTRA_STEPS describe the profession-specific sections. A Mongoose model is
 *    generated for each one (see candidate-profile.model.js), so the controller
 *    needs no per-section code.
 *
 * The frontend mirrors keys + field names in ProfessionConfig.ts (labels / input types).
 */

const field = (name, type = "string", extra = {}) => ({ name, type, ...extra });
const years = () => field("yearsOfExperience", "number");

/* ------------------------- built-in (existing) steps ------------------------- */
// completion weights (identical to the old COMPLETION_STEPS)
const CORE_WEIGHTS = {
  personal: 10,
  summary: 10,
  contact: 10,
  social: 10,
  skills: 15,
  educations: 15,
  experiences: 15, // keys must match the step keys exactly
  projects: 10,
  certificates: 5,
  achievements: 2.5,
  languages: 2.5,
};

const DEFAULT_WEIGHT = 8;

const COMMON_STEPS = [
  "personal",
  "summary",
  "contact",
  "social",
  "educations",
  "experiences",
  "certificates",
  "achievements",
  "languages",
];

// users who never picked a profession keep the original 11 steps
const LEGACY_STEPS = [
  "personal",
  "summary",
  "contact",
  "social",
  "skills",
  "educations",
  "experiences",
  "projects",
  "certificates",
  "achievements",
  "languages",
];

/* ---------------------- profession-specific steps ---------------------- */
// kind "single": one document per user | kind "list": many documents per user
// For lists the first field is the required "primary" field.
const EXTRA_STEPS = {
  medicalRegistration: {
    kind: "single",
    fields: [
      field("registrationCouncil"),
      field("registrationNumber"),
      field("registrationYear", "number"),
      field("licenseValidTill", "date"),
    ],
  },
  specializations: {
    kind: "list",
    fields: [
      field("specializationName", "string", { required: true }),
      field("level"),
      years(),
      field("description"),
    ],
  },
  clinicalExperience: {
    kind: "list",
    fields: [
      field("hospitalName", "string", { required: true }),
      field("department"),
      field("role"),
      field("startDate", "date"),
      field("endDate", "date"),
      field("description"),
    ],
  },
  research: {
    kind: "list",
    fields: [
      field("title", "string", { required: true }),
      field("publisher"),
      field("publicationDate", "date"),
      field("url"),
      field("description"),
    ],
  },
  barCouncil: {
    kind: "single",
    fields: [
      field("barCouncilName"),
      field("enrollmentNumber"),
      field("enrollmentYear", "number"),
      field("courtOfPractice"),
    ],
  },
  practiceAreas: {
    kind: "list",
    fields: [
      field("areaName", "string", { required: true }),
      years(),
      field("description"),
    ],
  },
  moots: {
    kind: "list",
    fields: [
      field("eventName", "string", { required: true }),
      field("role"),
      field("organization"),
      field("eventDate", "date"),
      field("description"),
    ],
  },
  legalPublications: {
    kind: "list",
    fields: [
      field("title", "string", { required: true }),
      field("publisher"),
      field("publicationDate", "date"),
      field("url"),
    ],
  },
  caMembership: {
    kind: "single",
    fields: [
      field("membershipNumber"),
      field("membershipStatus"),
      field("caLevel"),
      field("registrationYear", "number"),
    ],
  },
  articleship: {
    kind: "list",
    fields: [
      field("firmName", "string", { required: true }),
      field("location"),
      field("startDate", "date"),
      field("endDate", "date"),
      field("isCurrent", "boolean"),
      field("description"),
    ],
  },
  domainExpertise: {
    kind: "list",
    fields: [
      field("domain", "string", { required: true }),
      years(),
      field("description"),
    ],
  },
  cmaMembership: {
    kind: "single",
    fields: [
      field("membershipNumber"),
      field("membershipStatus"),
      field("cmaLevel"),
      field("registrationYear", "number"),
    ],
  },
  training: {
    kind: "list",
    fields: [
      field("organization", "string", { required: true }),
      field("role"),
      field("startDate", "date"),
      field("endDate", "date"),
      field("description"),
    ],
  },
  internships: {
    kind: "list",
    fields: [
      field("companyName", "string", { required: true }),
      field("role"),
      field("startDate", "date"),
      field("endDate", "date"),
      field("description"),
    ],
  },
  subjects: {
    kind: "list",
    fields: [
      field("subjectName", "string", { required: true }),
      field("level"),
      field("institution"),
      years(),
    ],
  },
};

/* ------------------------------ professions ------------------------------ */
const PROFESSIONS = {
  doctor: {
    optional: [
      "medicalRegistration",
      "specializations",
      "clinicalExperience",
      "research",
      "skills",
      "projects",
    ],
    defaults: [
      "medicalRegistration",
      "specializations",
      "clinicalExperience",
      "research",
    ],
  },
  engineering: {
    optional: ["skills", "projects", "internships"],
    defaults: ["skills", "projects", "internships"],
  },
  law: {
    optional: [
      "barCouncil",
      "practiceAreas",
      "moots",
      "legalPublications",
      "skills",
    ],
    defaults: ["barCouncil", "practiceAreas", "moots", "legalPublications"],
  },
  ca: {
    optional: [
      "caMembership",
      "articleship",
      "skills",
      "domainExpertise",
      "projects",
    ],
    defaults: ["caMembership", "articleship", "skills", "domainExpertise"],
  },
  cma: {
    optional: ["cmaMembership", "training", "skills", "projects"],
    defaults: ["cmaMembership", "training", "skills"],
  },
  it: {
    optional: ["skills", "projects", "internships"],
    defaults: ["skills", "projects"],
  },
  teacher: {
    optional: ["subjects", "research", "skills"],
    defaults: ["subjects", "research"],
  },
  business: {
    optional: ["skills", "projects", "internships"],
    defaults: ["skills", "projects"],
  },
};

/* -------------------------------- helpers -------------------------------- */
/** Keep only allowed optional steps, de-duplicated, in canonical order. */
const sanitizeSelection = (profession, selected) => {
  const cfg = PROFESSIONS[profession];
  if (!cfg) return [];
  const source = Array.isArray(selected) ? selected : cfg.defaults;
  return cfg.optional.filter((key) => source.includes(key));
};

/** Data-bearing step keys for a user's saved setting ({ profession, selectedSteps }). */
const resolveDataSteps = (setting) =>
  setting?.profession && PROFESSIONS[setting.profession]
    ? [
        ...COMMON_STEPS,
        ...sanitizeSelection(setting.profession, setting.selectedSteps),
      ]
    : LEGACY_STEPS;

const stepWeight = (key) => CORE_WEIGHTS[key] ?? DEFAULT_WEIGHT;

// every date field name, so imported / client payload dates can be normalised generically
const DATE_FIELD_NAMES = new Set([
  "dateOfBirth",
  "startDate",
  "endDate",
  "issuedDate",
  "achievementDate",
  ...Object.values(EXTRA_STEPS).flatMap((s) =>
    s.fields.filter((f) => f.type === "date").map((f) => f.name),
  ),
]);

module.exports = {
  EXTRA_STEPS,
  PROFESSIONS,
  COMMON_STEPS,
  LEGACY_STEPS,
  DATE_FIELD_NAMES,
  sanitizeSelection,
  resolveDataSteps,
  stepWeight,
};
