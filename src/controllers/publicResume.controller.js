const crypto = require("crypto");
const { User } = require("../models/user.model");
const { fetchFullProfileByUserId } = require("./candidateProfile.controller");
const { asyncHandler } = require("../utils/asyncHandler");
const { MESSAGES } = require("../constants/messages");

const { PROFILE } = MESSAGES;

// theme colour of each resume template (same values as `accent` in registry.tsx)
const TEMPLATE_ACCENTS = {
  "crimson-header": "#d92d3a",
  "midnight-sidebar": "#1f2328",
  "violet-cards": "#7c3aed",
  "emerald-timeline": "#0f9d6b",
  "rose-banner": "#e0408c",
  "ocean-split": "#2563eb",
  "sunset-boxes": "#f06a1a",
  "teal-pills": "#0d9488",
  "navy-classic": "#1e3a8a",
  "gold-block": "#c98a00",
  "maroon-labels": "#9b1c31",
  "cocoa-minimal": "#7c4a2d",
  "classic-blue": "#1e40af",
  "sidebar-network": "#1e3a6e",
  "photo-top-classic": "#1e40af",
  "teal-banner": "#0f766e",
  "pink-sidebar": "#7a2e2e",
  "dark-header": "#374151",
  "teal-dotted": "#0d9488",
  "blue-sidebar": "#3457c7",
  "coral-header": "#e2604f",
  "indigo-ribbon": "#4f46e5",
  "cyan-tabs": "#0891b2",
  "slate-split": "#334155",
  "coral-wave": "#f2634f",
  "olive-journal": "#4d6b2f",
  "magenta-duo": "#d61f7c",
  "sky-triple": "#0284c7",
  "charcoal-terminal": "#111827",
  "amber-stats": "#d97706",
  "mint-ledger": "#059669",
  "plum-overlap": "#86198f",
  "steel-compact": "#475569",
  "ruby-monogram": "#be123c",
  "azure-stepper": "#0369a1",
  "forest-frame": "#166534",
};
const DEFAULT_ACCENT = "#4f46e5"; // your original page colour

// set a flag to true if you want that detail visible to anyone who has the link
const SHOW = {
  dateOfBirth: false,
  gender: false,
  maritalStatus: false,
  address: false,
};

/* ---------------------------- formatting helpers ---------------------------- */
// dates are stored as UTC midnight, so format in UTC to avoid showing the previous day
const formatDate = (value, options = { year: "numeric", month: "short" }) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString("en-US", { ...options, timeZone: "UTC" })
    : "";
};

const period = (start, end, isCurrent) =>
  [formatDate(start), isCurrent ? "Present" : formatDate(end)]
    .filter(Boolean)
    .join(" – ");

// only real web links: blocks javascript: and data: URLs typed by a user
const safeUrl = (value) => {
  const url = String(value ?? "").trim();
  if (!url || url === "#" || /\s/.test(url)) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return "";
  return url.includes(".") ? `https://${url}` : ""; // "linkedin.com/in/x"
};

const safeImage = (value) => {
  const url = String(value ?? "").trim();
  return /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpe?g|webp);base64,)/i.test(
    url,
  )
    ? url
    : "";
};

const join = (...parts) => parts.filter(Boolean).join(" · ");
const years = (n) => (n ? `${n} yr` : "");

/* -------------------------- profession sections -------------------------- */
// one document per user -> label / value rows
const DETAIL_SECTIONS = {
  medicalRegistration: {
    title: "Medical Registration",
    icon: "🩺",
    rows: (x) => [
      ["Council", x.registrationCouncil],
      ["Registration No.", x.registrationNumber],
      ["Registration Year", x.registrationYear],
      ["License Valid Till", formatDate(x.licenseValidTill)],
    ],
  },
  barCouncil: {
    title: "Bar Council Enrolment",
    icon: "⚖️",
    rows: (x) => [
      ["Bar Council", x.barCouncilName],
      ["Enrolment No.", x.enrollmentNumber],
      ["Enrolment Year", x.enrollmentYear],
      ["Court of Practice", x.courtOfPractice],
    ],
  },
  caMembership: {
    title: "ICAI Membership",
    icon: "📒",
    rows: (x) => [
      ["Membership No.", x.membershipNumber],
      ["Status", x.membershipStatus],
      ["Level", x.caLevel],
      ["Registration Year", x.registrationYear],
    ],
  },
  cmaMembership: {
    title: "ICMAI Membership",
    icon: "📒",
    rows: (x) => [
      ["Membership No.", x.membershipNumber],
      ["Status", x.membershipStatus],
      ["Level", x.cmaLevel],
      ["Registration Year", x.registrationYear],
    ],
  },
};

// many documents per user -> cards. A new list step only needs a line here.
const work = (title, icon, nameKey) => ({
  title,
  icon,
  card: (x) => ({
    title: x[nameKey],
    subtitle: join(x.role, x.department, x.location),
    badge: period(x.startDate, x.endDate, x.isCurrent),
    description: x.description,
  }),
});

const area = (title, icon, nameKey) => ({
  title,
  icon,
  card: (x) => ({
    title: x[nameKey],
    subtitle: join(x.level, x.institution),
    badge: years(x.yearsOfExperience),
    description: x.description,
  }),
});

const publication = (title, icon) => ({
  title,
  icon,
  card: (x) => ({
    title: x.title,
    subtitle: x.publisher,
    badge: formatDate(x.publicationDate),
    description: x.description,
    url: safeUrl(x.url),
  }),
});

const CARD_SECTIONS = {
  specializations: area("Specializations", "🔬", "specializationName"),
  clinicalExperience: work("Clinical Experience", "🏥", "hospitalName"),
  research: publication("Research & Publications", "📚"),
  practiceAreas: area("Practice Areas", "🏛️", "areaName"),
  moots: {
    title: "Moots & Competitions",
    icon: "🎤",
    card: (x) => ({
      title: x.eventName,
      subtitle: join(x.role, x.organization),
      badge: formatDate(x.eventDate),
      description: x.description,
    }),
  },
  legalPublications: publication("Legal Publications", "📰"),
  articleship: work("Articleship", "📋", "firmName"),
  domainExpertise: area("Domain Expertise", "📊", "domain"),
  training: work("Practical Training", "🧾", "organization"),
  internships: work("Internships", "🧑‍💼", "companyName"),
  subjects: area("Subjects Taught", "📖", "subjectName"),
};

/* ------------------------------- view model ------------------------------- */
const buildView = (profile) => {
  const personal = profile.personal ?? {};
  const contact = profile.contact ?? {};
  const social = profile.social ?? {};
  const extras = profile.extras ?? {};
  const fullName =
    [personal.firstName, personal.lastName].filter(Boolean).join(" ") ||
    "Resume";
  const filled = (rows) => rows.filter(([, value]) => value);

  return {
    fullName,
    initials:
      `${personal.firstName?.[0] ?? ""}${personal.lastName?.[0] ?? ""}`.toUpperCase() ||
      "CV",
    jobTitle: personal.jobTitle ?? "",
    photoUrl: safeImage(personal.photoUrl),
    email: contact.email ?? "",
    accent: TEMPLATE_ACCENTS[profile.templateId] ?? DEFAULT_ACCENT,

    personalRows: filled([
      ["Gender", SHOW.gender && personal.gender],
      ["Marital Status", SHOW.maritalStatus && personal.maritalStatus],
      ["Nationality", personal.nationality],
      [
        "Date of Birth",
        SHOW.dateOfBirth &&
          formatDate(personal.dateOfBirth, {
            year: "numeric",
            month: "long",
            day: "numeric",
          }),
      ],
    ]),
    contactRows: filled([
      ["Email", contact.email],
      ["Mobile", contact.mobile],
      ["Address", SHOW.address && contact.address],
      [
        "Location",
        [
          contact.city,
          contact.state,
          contact.country,
          SHOW.address && contact.pincode,
        ]
          .filter(Boolean)
          .join(", "),
      ],
    ]),

    summary: profile.summary?.professionalSummary ?? "",
    objective: profile.summary?.careerObjective ?? "",

    experience: (profile.experience ?? []).map((x) => ({
      title: x.designation || "Position",
      subtitle: x.companyName,
      location: x.location,
      type: x.employmentType,
      badge: period(x.startDate, x.endDate, x.isCurrentCompany),
      description: x.description,
    })),
    education: (profile.education ?? []).map((x) => ({
      title: x.degree || "Education",
      subtitle: x.instituteName,
      field: x.fieldOfStudy,
      percentage: x.percentage,
      grade: x.grade,
      badge: period(x.startDate, x.endDate),
      description: x.description,
    })),
    skills: profile.skills ?? [],
    projects: (profile.projects ?? []).map((x) => ({
      title: x.projectName || "Project",
      role: x.role,
      description: x.description,
      technologies: (x.technologies ?? []).filter(Boolean).join(", "),
      url: safeUrl(x.projectUrl),
    })),
    certificates: (profile.certificates ?? []).map((x) => ({
      title: x.certificateName || "Certificate",
      issuedBy: x.issuedBy,
      issued: formatDate(x.issuedDate),
      credentialId: x.credentialId,
      url: safeUrl(x.credentialUrl),
    })),
    achievements: (profile.achievements ?? []).map((x) => ({
      title: x.title || "Achievement",
      description: x.description,
      year: formatDate(x.achievementDate, { year: "numeric" }),
    })),
    languages: profile.languages ?? [],

    // `extras` only contains the sections this user selected
    detailSections: Object.entries(DETAIL_SECTIONS)
      .filter(([key]) => extras[key])
      .map(([key, s]) => ({
        title: s.title,
        icon: s.icon,
        rows: filled(s.rows(extras[key])),
      }))
      .filter((s) => s.rows.length),
    cardSections: Object.entries(CARD_SECTIONS)
      .filter(([key]) => extras[key]?.length)
      .map(([key, s]) => ({
        title: s.title,
        icon: s.icon,
        items: extras[key].map(s.card),
      })),

    socialLinks: [
      ["🔗 LinkedIn", safeUrl(social.linkedInUrl)],
      ["💻 GitHub", safeUrl(social.gitHubUrl)],
      ["🌍 Portfolio", safeUrl(social.portfolioUrl)],
      ["🌐 Website", safeUrl(social.websiteUrl)],
    ].filter(([, url]) => url),
  };
};

// this route serves a web page, so errors are sent as HTML, not JSON
const htmlError = (res, status, title, message) =>
  res
    .status(status)
    .type("html")
    .send(
      `<!doctype html><meta charset="utf-8"><title>${title}</title><p>${message}</p>`,
    );
const notFound = (res) =>
  htmlError(res, 404, "Not found", PROFILE.PUBLIC_NOT_FOUND);

// GET /resume/:slug  (no login). Always reads current data, so the page is "live".
const showResume = async (req, res) => {
  const slug = String(req.params.slug).trim().toLowerCase();

  const user = await User.findOne({
    profileSlug: slug,
    isPublished: true,
    isActive: true,
  })
    .select("_id")
    .lean();
  if (!user) return notFound(res);

  const resume = buildView(await fetchFullProfileByUserId(user._id));
  const nonce = crypto.randomBytes(16).toString("base64");

  res.set({
    "Cache-Control": "no-store", // unpublish and edits take effect immediately
    // allows exactly what this page uses (also works when helmet is enabled)
    "Content-Security-Policy": [
      "default-src 'self'",
      `script-src 'nonce-${nonce}'`,
      "style-src 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data: https: http:",
    ].join("; "),
  });
  res.render("resume", { resume, nonce }, (error, html) => {
    if (error) {
      console.error("[renderPublicResume]", error);
      return htmlError(res, 500, "Error", PROFILE.PUBLIC_ERROR);
    }
    return res.send(html);
  });
};

exports.renderPublicResume = asyncHandler(async (req, res) => {
  try {
    await showResume(req, res);
  } catch (error) {
    console.error("[renderPublicResume]", error);
    htmlError(res, 500, "Error", PROFILE.PUBLIC_ERROR);
  }
});

exports.buildView = buildView;
