const { resolveDataSteps, EXTRA_STEPS } = require("../config/profileSteps");
const F = require("../config/aiFlow");
const { appError } = require("../utils/appError");
const { MESSAGES } = require("../constants/messages");

const MON = { month: "short", year: "numeric", timeZone: "UTC" };
const RE_SAFE_NAME = /[^\p{L}\p{N}._-]+/gu;

const fmt = (d) => {
  if (!d) return "";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-US", MON);
};
const range = (s, e, current) =>
  [fmt(s), current ? "Present" : fmt(e)].filter(Boolean).join(" – ");
const join = (...p) => p.filter(Boolean).join(", ");

const ORDER = [
  "summary",
  "experiences",
  "clinicalExperience",
  "articleship",
  "internships",
  "training",
  "educations",
  "skills",
  "projects",
  "certificates",
  "achievements",
  "languages",
];
const ORDER_SET = new Set(ORDER);

const CORE_SECTIONS = {
  summary: (f) =>
    f.summary?.professionalSummary
      ? [{ text: f.summary.professionalSummary }]
      : [],
  experiences: (f) =>
    (f.experience || []).map((e) => ({
      heading: e.designation,
      sub: join(e.companyName, e.location),
      meta: range(e.startDate, e.endDate, e.isCurrentCompany),
      text: e.description,
    })),
  educations: (f) =>
    (f.education || []).map((e) => ({
      heading: [e.degree, e.fieldOfStudy].filter(Boolean).join(" in "),
      sub: e.instituteName,
      meta: fmt(e.endDate),
      text: e.grade ? `Grade: ${e.grade}` : "",
    })),
  skills: (f) =>
    f.skills?.length
      ? [
          {
            text: f.skills
              .map((s) => (typeof s === "string" ? s : s.skillName))
              .filter(Boolean)
              .join(", "),
          },
        ]
      : [],
  projects: (f) =>
    (f.projects || []).map((p) => ({
      heading: p.projectName,
      sub: Array.isArray(p.technologies) ? p.technologies.join(", ") : "",
      meta: p.projectUrl || "",
      text: p.description,
    })),
  certificates: (f) =>
    (f.certificates || []).map((c) => ({
      heading: c.certificateName,
      sub: c.issuedBy,
      meta: fmt(c.issuedDate),
    })),
  achievements: (f) =>
    (f.achievements || []).map((a) => ({
      heading: a.title,
      meta: fmt(a.achievementDate),
      text: a.description,
    })),
  languages: (f) =>
    f.languages?.length
      ? [
          {
            text: f.languages
              .map((l) =>
                l.proficiencyLevel
                  ? `${l.languageName} (${l.proficiencyLevel})`
                  : l.languageName,
              )
              .filter(Boolean)
              .join(", "),
          },
        ]
      : [],
};

const valueText = (v) =>
  v instanceof Date
    ? fmt(v)
    : Array.isArray(v)
      ? v.join(", ")
      : typeof v === "boolean"
        ? v
          ? "Yes"
          : "No"
        : String(v);

const extraSection = (key, data) => {
  const fields = EXTRA_STEPS[key]?.fields || [];
  const lineFor = (row, skipSet) => {
    const parts = [];
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (skipSet.has(f.name)) continue;
      const val = row[f.name];
      if (val !== undefined && val !== null && val !== "") {
        parts.push(`${F.humanize(f.name)}: ${valueText(val)}`);
      }
    }
    return parts.join("  |  ");
  };

  if (EXTRA_STEPS[key].kind === "single") {
    if (!data || typeof data !== "object") return [];
    const text = lineFor(data, new Set());
    return text ? [{ text }] : [];
  }
  const [primary] = fields;
  const rows = Array.isArray(data) ? data : [];
  const skipPrimary = new Set(primary ? [primary.name] : []);
  return rows.map((row) => ({
    heading: primary ? valueText(row[primary.name] ?? "") : "",
    text: lineFor(row, skipPrimary),
  }));
};

const toBlocks = (full = {}, setting = null) => {
  const p = full.personal || {};
  const c = full.contact || {};
  const s = full.social || {};
  const steps = resolveDataSteps(setting);
  const stepSet = new Set(steps);
  const keys = [];

  for (let i = 0; i < ORDER.length; i++) {
    if (stepSet.has(ORDER[i])) keys.push(ORDER[i]);
  }
  for (let i = 0; i < steps.length; i++) {
    const k = steps[i];
    if (EXTRA_STEPS[k] && !ORDER_SET.has(k)) keys.push(k);
  }

  const sections = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const rawEntries = CORE_SECTIONS[key]
      ? CORE_SECTIONS[key](full)
      : extraSection(key, full.extras?.[key]);
    const entries = [];
    for (let j = 0; j < rawEntries.length; j++) {
      const e = rawEntries[j];
      if (e.heading || e.text || e.sub) entries.push(e);
    }
    if (entries.length) sections.push({ title: F.stepLabel(key), entries });
  }

  return {
    name: `${p.firstName || ""} ${p.lastName || ""}`.trim() || "Resume",
    title: p.jobTitle || "",
    contact: [c.email, c.mobile, join(c.city, c.state, c.country)].filter(
      Boolean,
    ),
    links: [s.linkedInUrl, s.gitHubUrl, s.portfolioUrl, s.websiteUrl].filter(
      Boolean,
    ),
    sections,
  };
};

const safeName = (name) => `${name.replace(RE_SAFE_NAME, "_")}_Resume`;

const renderPdf = (b) =>
  new Promise((resolve, reject) => {
    const PDFDocument = require("pdfkit");
    const doc = new PDFDocument({
      size: "A4",
      margin: 48,
      info: { Title: `${b.name} - Resume`, Author: b.name },
    });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    let regular = "Helvetica";
    let bold = "Helvetica-Bold";
    if (process.env.RESUME_PDF_FONT) {
      doc.registerFont("r", process.env.RESUME_PDF_FONT);
      doc.registerFont(
        "b",
        process.env.RESUME_PDF_FONT_BOLD || process.env.RESUME_PDF_FONT,
      );
      [regular, bold] = ["r", "b"];
    }
    const W = doc.page.width - 96;

    doc.font(bold).fontSize(22).fillColor("#111").text(b.name);
    if (b.title) doc.font(regular).fontSize(12).fillColor("#444").text(b.title);
    doc.moveDown(0.3).font(regular).fontSize(9).fillColor("#555");
    if (b.contact.length) doc.text(b.contact.join("  •  "));
    if (b.links.length) doc.text(b.links.join("  •  "));

    for (let i = 0; i < b.sections.length; i++) {
      const sec = b.sections[i];
      doc
        .moveDown(0.9)
        .font(bold)
        .fontSize(11)
        .fillColor("#111")
        .text(sec.title.toUpperCase());
      const y = doc.y + 1;
      doc
        .moveTo(48, y)
        .lineTo(48 + W, y)
        .lineWidth(0.7)
        .strokeColor("#999")
        .stroke();
      doc.moveDown(0.4);
      for (let j = 0; j < sec.entries.length; j++) {
        const e = sec.entries[j];
        if (e.heading) {
          const top = doc.y;
          doc
            .font(bold)
            .fontSize(10.5)
            .fillColor("#111")
            .text(e.heading, 48, top, { width: e.meta ? W * 0.68 : W });
          const after = doc.y;
          if (e.meta)
            doc
              .font(regular)
              .fontSize(9)
              .fillColor("#555")
              .text(e.meta, 48 + W * 0.68, top, {
                width: W * 0.32,
                align: "right",
              });
          doc.y = after;
        }
        if (e.sub)
          doc
            .font(regular)
            .fontSize(9.5)
            .fillColor("#444")
            .text(e.sub, 48, doc.y, { width: W });
        if (e.text)
          doc
            .font(regular)
            .fontSize(10)
            .fillColor("#222")
            .text(e.text, 48, doc.y, { width: W });
        doc.moveDown(0.5);
      }
    }
    doc.end();
  });

const renderDocx = async (b) => {
  const {
    Document,
    Packer,
    Paragraph,
    TextRun,
    AlignmentType,
    BorderStyle,
    TabStopType,
  } = require("docx");
  const children = [
    new Paragraph({
      children: [new TextRun({ text: b.name, bold: true, size: 44 })],
    }),
  ];
  if (b.title)
    children.push(
      new Paragraph({
        children: [new TextRun({ text: b.title, size: 24, color: "444444" })],
      }),
    );
  if (b.contact.length)
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: b.contact.join("  •  "),
            size: 18,
            color: "555555",
          }),
        ],
      }),
    );
  if (b.links.length)
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: b.links.join("  •  "),
            size: 18,
            color: "555555",
          }),
        ],
      }),
    );

  for (let i = 0; i < b.sections.length; i++) {
    const sec = b.sections[i];
    children.push(
      new Paragraph({
        spacing: { before: 240, after: 80 },
        border: {
          bottom: {
            style: BorderStyle.SINGLE,
            size: 6,
            color: "999999",
            space: 1,
          },
        },
        children: [
          new TextRun({ text: sec.title.toUpperCase(), bold: true, size: 22 }),
        ],
      }),
    );
    for (let j = 0; j < sec.entries.length; j++) {
      const e = sec.entries[j];
      if (e.heading) {
        children.push(
          new Paragraph({
            tabStops: [{ type: TabStopType.RIGHT, position: 9600 }],
            spacing: { before: 80 },
            children: [
              new TextRun({ text: e.heading, bold: true, size: 21 }),
              ...(e.meta
                ? [
                    new TextRun({
                      text: `\t${e.meta}`,
                      size: 18,
                      color: "555555",
                    }),
                  ]
                : []),
            ],
          }),
        );
      }
      if (e.sub)
        children.push(
          new Paragraph({
            children: [new TextRun({ text: e.sub, size: 19, color: "444444" })],
          }),
        );
      if (e.text)
        children.push(
          new Paragraph({
            alignment: AlignmentType.LEFT,
            spacing: { after: 60 },
            children: [new TextRun({ text: e.text, size: 20 })],
          }),
        );
    }
  }

  const doc = new Document({
    creator: b.name,
    title: `${b.name} - Resume`,
    sections: [
      {
        properties: {
          page: { margin: { top: 720, bottom: 720, left: 720, right: 720 } },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
};

const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

exports.FORMATS = Object.keys(MIME);

exports.exportResume = async (format, full, setting) => {
  let blocks;
  let buffer;
  try {
    blocks = toBlocks(full, setting);
    buffer =
      format === "pdf" ? await renderPdf(blocks) : await renderDocx(blocks);
  } catch (error) {
    console.error(`[exportResume:${format}]`, error);
    throw appError(MESSAGES.RESUME.EXPORT_FAILED(format), 500);
  }
  return {
    buffer,
    mime: MIME[format],
    filename: `${safeName(blocks.name)}.${format}`,
  };
};

exports._toBlocks = toBlocks;