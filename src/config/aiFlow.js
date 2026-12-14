const { PROFESSIONS, EXTRA_STEPS } = require("./profileSteps");
const { PLANS } = require("./plans");

const planOr = (v, d) => (v && PLANS[v] ? v : d);

const POLICY = Object.freeze({
  readyScore: 70,
  blockedScore: 30,
  publishMinPlan: planOr(process.env.AI_PUBLISH_MIN_PLAN, "pro"),
  downloadMinPlan: Object.freeze({
    pdf: planOr(process.env.AI_PDF_MIN_PLAN, "free"),
    docx: planOr(process.env.AI_DOCX_MIN_PLAN, "free"),
  }),
  maxTranscript: 40,
});

const PROFESSION_META = {
  doctor: {
    label: "Doctor / Healthcare",
    titles: [
      "General Physician",
      "Surgeon",
      "Dentist",
      "Pediatrician",
      "Medical Officer",
      "Resident Doctor",
    ],
    skills: [
      "Patient Care",
      "Diagnosis",
      "Emergency Medicine",
      "EMR Systems",
      "Clinical Research",
    ],
    degrees: ["MBBS", "MD", "MS", "BDS", "BAMS"],
    template: "teal-banner",
    flavor: "committed to patient-centred care",
    synonyms: [
      "doctor",
      "physician",
      "surgeon",
      "dentist",
      "nurse",
      "medical",
      "healthcare",
      "mbbs",
    ],
  },
  engineering: {
    label: "Engineering",
    titles: [
      "Mechanical Engineer",
      "Civil Engineer",
      "Electrical Engineer",
      "Design Engineer",
      "Site Engineer",
      "Production Engineer",
    ],
    skills: [
      "AutoCAD",
      "SolidWorks",
      "Project Planning",
      "Quality Control",
      "MATLAB",
    ],
    degrees: ["B.E.", "B.Tech", "M.Tech", "Diploma"],
    template: "midnight-sidebar",
    flavor: "with a strong eye for quality and safety",
    synonyms: [
      "engineer",
      "mechanical",
      "civil",
      "electrical",
      "electronics",
      "manufacturing",
    ],
  },
  law: {
    label: "Law / Legal",
    titles: [
      "Advocate",
      "Legal Associate",
      "Corporate Counsel",
      "Legal Advisor",
      "Paralegal",
    ],
    skills: [
      "Legal Research",
      "Drafting",
      "Litigation",
      "Contract Review",
      "Compliance",
    ],
    degrees: ["LLB", "BA LLB", "LLM"],
    template: "navy-classic",
    flavor: "with a strong grounding in legal research and drafting",
    synonyms: [
      "law",
      "lawyer",
      "advocate",
      "legal",
      "attorney",
      "counsel",
      "llb",
    ],
  },
  ca: {
    label: "Chartered Accountant (CA)",
    titles: [
      "Chartered Accountant",
      "Audit Associate",
      "Tax Consultant",
      "Finance Manager",
      "Statutory Auditor",
    ],
    skills: ["Taxation", "Audit", "GST", "Tally", "Financial Reporting"],
    degrees: ["CA", "B.Com", "M.Com"],
    template: "classic-blue",
    flavor: "with a sharp focus on accuracy and compliance",
    synonyms: [
      "ca",
      "chartered accountant",
      "icai",
      "auditor",
      "audit",
      "accountant",
    ],
  },
  cma: {
    label: "Cost & Management Accountant (CMA)",
    titles: [
      "Cost Accountant",
      "Cost Analyst",
      "Management Accountant",
      "Finance Executive",
    ],
    skills: ["Costing", "Budgeting", "Variance Analysis", "SAP", "Excel"],
    degrees: ["CMA", "B.Com", "M.Com"],
    template: "blue-sidebar",
    flavor: "with a strong command of costing and budgeting",
    synonyms: [
      "cma",
      "icmai",
      "cost accountant",
      "cost and management",
      "management accountant",
    ],
  },
  it: {
    label: "IT / Software",
    titles: [
      "Software Engineer",
      "Frontend Developer",
      "Backend Developer",
      "Full Stack Developer",
      "Data Analyst",
      "DevOps Engineer",
      "QA Engineer",
    ],
    skills: ["JavaScript", "React", "Node.js", "Python", "SQL", "Git"],
    degrees: ["B.Tech", "BCA", "MCA", "B.Sc IT"],
    template: "charcoal-terminal",
    flavor: "passionate about building clean, scalable software",
    synonyms: [
      "it",
      "software",
      "developer",
      "programmer",
      "coder",
      "web",
      "data",
      "devops",
      "tech",
    ],
  },
  teacher: {
    label: "Teacher / Education",
    titles: [
      "School Teacher",
      "Lecturer",
      "Assistant Professor",
      "Tutor",
      "Academic Coordinator",
    ],
    skills: [
      "Lesson Planning",
      "Classroom Management",
      "Curriculum Design",
      "Communication",
      "EdTech",
    ],
    degrees: ["B.Ed", "M.Ed", "MA", "M.Sc"],
    template: "coral-header",
    flavor: "dedicated to helping students learn and grow",
    synonyms: [
      "teacher",
      "professor",
      "lecturer",
      "tutor",
      "education",
      "faculty",
    ],
  },
  business: {
    label: "Business / Management",
    titles: [
      "Business Analyst",
      "Marketing Executive",
      "Sales Manager",
      "HR Executive",
      "Operations Manager",
      "Product Manager",
    ],
    skills: ["Communication", "Leadership", "Excel", "Negotiation", "CRM"],
    degrees: ["MBA", "BBA", "B.Com", "BA"],
    template: "crimson-header",
    flavor: "with strong communication and leadership skills",
    synonyms: [
      "business",
      "manager",
      "management",
      "marketing",
      "sales",
      "hr",
      "operations",
      "product",
      "commerce",
    ],
  },
};

const FALLBACK_META = Object.freeze({
  titles: [],
  skills: [],
  degrees: ["Bachelor's", "Master's"],
  template: "crimson-header",
  flavor: "",
  synonyms: [],
});

const metaOf = (profession) =>
  PROFESSION_META[profession] || { label: profession || "", ...FALLBACK_META };

const PROF_KEYS = Object.keys(PROFESSIONS);
const professionChips = () =>
  PROF_KEYS.map((key) => ({ value: key, label: metaOf(key).label }));

const RE_CAMEL = /([A-Z])/g;
const RE_FIRST_CHAR = /^./;
const humanize = (n) =>
  String(n || "")
    .replace(RE_CAMEL, " $1")
    .replace(RE_FIRST_CHAR, (c) => c.toUpperCase())
    .trim();
const Q = (field, prompt, o = {}) => ({ field, prompt, kind: "text", ...o });

const CORE = {
  contact: {
    label: "Contact details",
    kind: "single",
    intro: "Let's start with how recruiters can reach you.",
    questions: [
      Q("mobile", "What's the best mobile number for recruiters?", {
        kind: "phone",
        required: true,
        example: "+91 98765 43210",
      }),
      Q("city", "Which city are you based in?", { example: "Pune", max: 60 }),
      Q("country", "And the country?", {
        example: "India",
        max: 60,
        chips: ["India"],
      }),
    ],
  },
  educations: {
    label: "Education",
    kind: "list",
    gate: true,
    noun: "qualification",
    max: 4,
    gatePrompt: "Next, your education. Want to add a qualification now?",
    questions: [
      Q("degree", "What's your highest degree or qualification?", {
        required: true,
        example: "B.Tech",
        max: 80,
        chips: (c) => metaOf(c.profession).degrees,
      }),
      Q("instituteName", "Which college or university?", {
        required: true,
        example: "Savitribai Phule Pune University",
        max: 120,
      }),
      Q("fieldOfStudy", "What was your field of study? (optional)", {
        example: "Computer Science",
        max: 80,
      }),
      Q("endDate", "Which year did you graduate (or will you)?", {
        kind: "date",
        maxFutureYears: 6,
        example: "2024",
      }),
      Q("grade", "Your grade or percentage? (optional)", {
        example: "8.4 CGPA",
        max: 30,
        allowNumeric: true,
      }),
    ],
  },
  experiences: {
    label: "Work experience",
    kind: "list",
    gate: true,
    noun: "job",
    max: 5,
    gatePrompt:
      "Now your work experience. Do you have a job to add? (Freshers can skip.)",
    questions: [
      Q("designation", "What was your job title there?", {
        required: true,
        example: "Frontend Developer",
        titleCase: true,
        max: 80,
      }),
      Q("companyName", "Which company?", {
        required: true,
        example: "Infosys",
        max: 100,
      }),
      Q("startDate", "When did you start? (month and year)", {
        kind: "date",
        required: true,
        example: "Jun 2021",
      }),
      Q(
        "endDate",
        'When did you leave? Type "Present" if you still work there.',
        {
          kind: "date",
          required: true,
          allowPresent: true,
          example: "Present",
          check: (v, item) =>
            item.startDate && v < item.startDate
              ? "The end date can't be before the start date."
              : null,
        },
      ),
      Q(
        "description",
        "What did you do and achieve there? One or two lines — numbers help (optional)",
        {
          kind: "longtext",
          min: 15,
          max: 600,
          example: "Built dashboards that cut report time by 40%",
          coach: "bullets",
        },
      ),
    ],
  },
  skills: {
    label: "Skills",
    kind: "array",
    questions: [
      Q(
        "skills",
        (c) =>
          `What are your top skills as a ${c.jobTitle}? Pick suggestions or type your own, separated by commas.`,
        {
          kind: "skills",
          multi: true,
          example: "React, Node.js, SQL",
          chips: (c) => metaOf(c.profession).skills,
        },
      ),
    ],
  },
  projects: {
    label: "Projects",
    kind: "list",
    gate: true,
    noun: "project",
    max: 4,
    gatePrompt: "Projects show what you can build. Want to add one?",
    questions: [
      Q("projectName", "What's the project called?", {
        required: true,
        max: 100,
        example: "Expense Tracker App",
      }),
      Q("description", "What does it do, and what was your part? (optional)", {
        kind: "longtext",
        min: 15,
        max: 600,
      }),
      Q(
        "technologies",
        "Which tools or technologies did you use? (comma separated, optional)",
        { kind: "tags", example: "React, MongoDB" },
      ),
      Q("projectUrl", "Link to the project? (optional)", {
        kind: "url",
        example: "github.com/you/project",
      }),
    ],
  },
  certificates: {
    label: "Certificates",
    kind: "list",
    gate: true,
    noun: "certificate",
    max: 5,
    gatePrompt: "Do you have any certificates or licences worth showing?",
    questions: [
      Q("certificateName", "What's the certificate called?", {
        required: true,
        max: 120,
        example: "AWS Cloud Practitioner",
      }),
      Q("issuedBy", "Who issued it? (optional)", {
        max: 100,
        example: "Amazon Web Services",
      }),
      Q("issuedDate", "When did you get it? (optional)", {
        kind: "date",
        example: "Mar 2023",
      }),
    ],
  },
  achievements: {
    label: "Achievements",
    kind: "list",
    gate: true,
    noun: "achievement",
    max: 4,
    gatePrompt: "Any awards or achievements you're proud of?",
    questions: [
      Q("title", "What was the achievement?", {
        required: true,
        max: 120,
        example: "Employee of the Year 2023",
      }),
      Q("description", "A line of detail? (optional)", {
        kind: "longtext",
        min: 10,
        max: 400,
      }),
    ],
  },
  languages: {
    label: "Languages",
    kind: "array",
    gate: true,
    gatePrompt: "Which languages do you speak? Want to add them?",
    questions: [
      Q("languages", "List your languages, with a level if you like.", {
        kind: "languages",
        multi: true,
        example: "English - Fluent, Hindi - Native",
        chips: ["English", "Hindi", "Marathi"],
      }),
    ],
  },
  social: {
    label: "Online profiles",
    kind: "single",
    gate: true,
    gatePrompt: "Want to link your LinkedIn or portfolio?",
    questions: [
      Q("linkedInUrl", "Your LinkedIn profile link? (optional)", {
        kind: "url",
        host: "linkedin.com",
        example: "linkedin.com/in/yourname",
      }),
      Q("gitHubUrl", "Your GitHub link? (optional)", {
        kind: "url",
        host: "github.com",
        example: "github.com/yourname",
        when: (c) => c.profession === "it" || c.profession === "engineering",
      }),
      Q("portfolioUrl", "Portfolio or personal website? (optional)", {
        kind: "url",
        example: "yourname.dev",
      }),
    ],
  },
  summary: {
    label: "Professional summary",
    kind: "summary",
    questions: [
      Q("professionalSummary", "Write your summary in 2–3 sentences.", {
        kind: "longtext",
        required: true,
        min: 40,
        max: 600,
      }),
    ],
  },
};

const EXTRA_LABELS = {
  medicalRegistration: "Medical registration",
  specializations: "Specializations",
  clinicalExperience: "Clinical experience",
  research: "Research & publications",
  barCouncil: "Bar Council details",
  practiceAreas: "Practice areas",
  moots: "Moot courts",
  legalPublications: "Legal publications",
  caMembership: "ICAI membership",
  articleship: "Articleship",
  domainExpertise: "Domain expertise",
  cmaMembership: "ICMAI membership",
  training: "Training",
  internships: "Internships",
  subjects: "Subjects taught",
};

const RE_YEAR_SUFFIX = /year$/i;
const RE_URL_SUFFIX = /url$/i;

const fieldQuestion = (f, isPrimary, isList) => {
  const label = humanize(f.name).toLowerCase();
  const base = { required: Boolean(f.required) || (isList && isPrimary) };
  if (f.name === "yearsOfExperience") {
    return Q(
      f.name,
      "How many years of experience do you have in this? (optional)",
      { ...base, kind: "number", max: 60, example: "3" },
    );
  }
  if (f.type === "number" && RE_YEAR_SUFFIX.test(f.name)) {
    return Q(f.name, `What's the ${label}? (optional)`, {
      ...base,
      kind: "year",
      example: String(new Date().getUTCFullYear() - 3),
    });
  }
  if (f.type === "number")
    return Q(f.name, `What's the ${label}? (a number, optional)`, {
      ...base,
      kind: "number",
      max: 100000,
    });
  if (f.type === "date")
    return Q(f.name, `${humanize(f.name)}? Month and year (optional)`, {
      ...base,
      kind: "date",
      maxFutureYears: 30,
      example: "Jun 2021",
    });
  if (f.type === "boolean")
    return Q(f.name, `${humanize(f.name)}? (yes / no)`, {
      ...base,
      kind: "bool",
    });
  if (f.name === "description")
    return Q(f.name, "Anything you'd like to add? (optional)", {
      ...base,
      kind: "longtext",
      min: 10,
      max: 600,
    });
  if (RE_URL_SUFFIX.test(f.name))
    return Q(f.name, `Link — ${label}? (optional)`, { ...base, kind: "url" });
  return Q(
    f.name,
    `What's the ${label}?${base.required ? "" : " (optional)"}`,
    { ...base, max: 120 },
  );
};

const OPTIONAL_STEPS = new Set([
  "social",
  "certificates",
  "achievements",
  "languages",
  "projects",
  "research",
  "moots",
  "legalPublications",
  "internships",
  "domainExpertise",
]);

const EXTRA_DEFS = Object.fromEntries(
  Object.entries(EXTRA_STEPS).map(([key, { kind, fields }]) => {
    const isList = kind === "list";
    const label = EXTRA_LABELS[key] || humanize(key);
    return [
      key,
      {
        label,
        kind: isList ? "list" : "single",
        gate: true,
        noun: label.toLowerCase(),
        max: 5,
        gatePrompt: `Let's add your ${label.toLowerCase()}. Want to fill that in now?`,
        questions: fields.map((f, i) => fieldQuestion(f, i === 0, isList)),
      },
    ];
  }),
);

const ALL_DEFS = { ...EXTRA_DEFS, ...CORE };
for (const [key, d] of Object.entries(ALL_DEFS)) {
  d.key = key;
  d.optionalStep = OPTIONAL_STEPS.has(key);
}

const getStepDef = (key) => ALL_DEFS[key] || null;
const stepLabel = (key) =>
  key === "personal"
    ? "Personal details"
    : ALL_DEFS[key]?.label || humanize(key);

module.exports = {
  POLICY,
  PROFESSION_META,
  metaOf,
  professionChips,
  getStepDef,
  stepLabel,
  humanize,
  EXTRA_LABELS,
  QUESTION_STEP_KEYS: Object.keys(ALL_DEFS),
};
