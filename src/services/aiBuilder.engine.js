const {
  PROFESSIONS,
  sanitizeSelection,
  resolveDataSteps,
} = require("../config/profileSteps");
const F = require("../config/aiFlow");
const V = require("../utils/aiValidators");

const ACKS = ["Got it.", "Nice.", "Great.", "Thanks."];
const MSG = (text, type = "text") => ({ role: "ai", type, text });
const clone = (o) =>
  o == null
    ? o
    : typeof structuredClone === "function"
      ? structuredClone(o)
      : JSON.parse(JSON.stringify(o));

const HEAD = ["personal", "contact", "educations", "experiences"];
const TAIL = ["certificates", "achievements", "languages", "social", "summary"];
const HEAD_SET = new Set(HEAD);
const TAIL_SET = new Set(TAIL);
const RE_WEAK_VERB =
  /^(responsible for|worked on|helped|duties included|involved in|assisted)/i;
const RE_REGEX_ESCAPE = /[.*+?^${}()|[\]\\]/g;

const PROF_MATCHERS = Object.keys(PROFESSIONS).map((key) => {
  const meta = F.metaOf(key);
  const syns = (meta.synonyms || [])
    .map((s) => String(s).toLowerCase().trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((syn) => ({
      len: syn.length,
      re: new RegExp(
        `(^|[^a-z])${syn.replace(RE_REGEX_ESCAPE, "\\$&")}([^a-z]|$)`,
      ),
    }));
  return {
    key,
    labelLower: String(meta.label || "").toLowerCase(),
    syns,
  };
});

const ctxOf = (s) => ({
  profession: s.profession,
  jobTitle: s.jobTitle,
  firstName: s.user?.firstName,
});
const stepKey = (s) => s.queue[s.qi];
const defOf = (s) => F.getStepDef(stepKey(s));
const activeQs = (s, def) => {
  const ctx = ctxOf(s);
  return def.questions.filter((q) => !q.when || q.when(ctx));
};
const promptOf = (q, s) =>
  typeof q.prompt === "function" ? q.prompt(ctxOf(s)) : q.prompt;
const chipsOf = (q, s) => {
  const raw = typeof q.chips === "function" ? q.chips(ctxOf(s)) : q.chips;
  if (!Array.isArray(raw) || !raw.length) return [];
  return raw.map((c) => (typeof c === "string" ? { value: c, label: c } : c));
};

const prune = (o) => {
  if (!o || typeof o !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (
      v !== undefined &&
      v !== null &&
      v !== "" &&
      !(Array.isArray(v) && !v.length)
    ) {
      out[k] = v;
    }
  }
  return out;
};

const buildQueue = (profession, selectedSteps, existing = []) => {
  const steps = resolveDataSteps({ profession, selectedSteps });
  const existingSet = new Set(existing);
  const stepSet = new Set(steps);
  const mid = steps.filter((k) => !HEAD_SET.has(k) && !TAIL_SET.has(k));
  const ordered = [...HEAD, ...mid, ...TAIL];
  const out = [];
  for (let i = 0; i < ordered.length; i++) {
    const k = ordered[i];
    if (stepSet.has(k) && k !== "personal" && !existingSet.has(k)) out.push(k);
  }
  return out;
};

const matchProfession = (text) => {
  const t = V.clean(text).toLowerCase();
  if (!t) return null;
  if (PROFESSIONS[t]) return t;

  for (let i = 0; i < PROF_MATCHERS.length; i++) {
    if (PROF_MATCHERS[i].labelLower === t) return PROF_MATCHERS[i].key;
  }

  let best = null;
  let bestLen = 0;
  for (let i = 0; i < PROF_MATCHERS.length; i++) {
    const m = PROF_MATCHERS[i];
    for (let j = 0; j < m.syns.length; j++) {
      const s = m.syns[j];
      if (s.len > bestLen && s.re.test(t)) {
        best = m.key;
        bestLen = s.len;
      }
    }
  }
  return best;
};

const joinList = (arr) =>
  arr.length > 1
    ? `${arr.slice(0, -1).join(", ")} and ${arr[arr.length - 1]}`
    : arr[0] || "";

const totalYears = (exps = []) => {
  if (!Array.isArray(exps) || !exps.length) return 0;
  const now = Date.now();
  let months = 0;
  for (let i = 0; i < exps.length; i++) {
    const e = exps[i];
    if (!e?.startDate) continue;
    const startMs = new Date(e.startDate).getTime();
    if (Number.isNaN(startMs)) continue;
    const endMs =
      e.isCurrentCompany || !e.endDate ? now : new Date(e.endDate).getTime();
    if (!Number.isNaN(endMs) && endMs > startMs) {
      months += (endMs - startMs) / (30.44 * 864e5);
    }
  }
  return Math.floor(months / 12);
};

const buildSummaryDraft = (s, variant = 0) => {
  const f = s.facts || {};
  const exps = s.data?.experiences || [];
  const years = exps.length ? totalYears(exps) : Number(f.years) || 0;

  const rawSkills = [];
  if (Array.isArray(s.data?.skills)) {
    for (let i = 0; i < s.data.skills.length && rawSkills.length < 3; i++) {
      if (s.data.skills[i]?.skillName)
        rawSkills.push(s.data.skills[i].skillName);
    }
  }
  if (Array.isArray(f.skills)) {
    for (let i = 0; i < f.skills.length && rawSkills.length < 3; i++) {
      if (f.skills[i]) rawSkills.push(f.skills[i]);
    }
  }

  const company = exps[0]?.companyName || f.company;
  const edu = (s.data?.educations && s.data.educations[0]) || f.education || {};
  const title = s.jobTitle || "professional";
  const flavor = F.metaOf(s.profession).flavor;
  const sk = rawSkills.length ? joinList(rawSkills) : "";
  const yrs = years >= 1 ? `${years}+ years of` : "";
  const hasExp = exps.length > 0 || years > 0;

  const v = variant % 3;
  if (v === 0) {
    return hasExp
      ? `${title} with ${yrs || "hands-on"} experience${company ? ` at ${company}` : ""}${sk ? `, skilled in ${sk}` : ""}${flavor ? `, ${flavor}` : ""}. Known for delivering reliable, high-quality results.`
      : `Motivated ${edu.degree ? `${edu.degree} ` : ""}graduate${edu.instituteName ? ` from ${edu.instituteName}` : ""} aspiring to build a career as a ${title}${sk ? `, with a strong foundation in ${sk}` : ""}. Eager to learn, contribute and grow.`;
  }
  if (v === 1) {
    return `Detail-oriented ${title}${years >= 1 ? ` with ${years}+ years of experience` : ""}${flavor ? `, ${flavor}` : ""}. Combines ${sk ? `expertise in ${sk}` : "strong technical ability"} with clear communication and problem-solving to drive measurable impact.`;
  }
  return `Seeking a ${title} role where I can apply ${sk ? `my skills in ${sk}` : "my skills"}${years >= 1 ? ` and ${years}+ years of experience` : ""} to help the team succeed while continuing to learn and grow.`;
};

const coachBullets = (text) => {
  const tips = [];
  const weak = text.match(RE_WEAK_VERB);
  if (weak)
    tips.push(
      `Tip: open with a strong action verb ("Led", "Built", "Improved") instead of "${weak[1]}".`,
    );
  if (!/\d/.test(text))
    tips.push(
      "Tip: add a number (%, users, money or time saved) to make the impact measurable.",
    );
  return tips;
};

const initialState = (user, mode) => ({
  stage: "profession",
  mode,
  user: {
    firstName: user?.firstName || "",
    lastName: user?.lastName || "",
    email: user?.email || "",
  },
  profession: null,
  jobTitle: null,
  selectedSteps: null,
  keepSetting: false,
  queue: [],
  qi: 0,
  phase: null,
  q: 0,
  item: {},
  data: {},
  strikes: 0,
  stats: { asked: 0, valid: 0, invalid: 0, skipped: 0 },
  committed: [],
  draftVariant: 0,
  facts: {},
  existing: [],
  confirm: null,
  editing: false,
});

const baseOut = () => ({
  messages: [],
  commits: [],
  setting: null,
  personal: null,
  reset: false,
  warning: null,
});

const progressOf = (s) => {
  const total = s.queue.length;
  if (s.stage === "review" || s.editing)
    return { percent: 100, step: null, label: "Review", index: total, total };
  if (s.stage === "profession")
    return {
      percent: 4,
      step: "profession",
      label: "Profession",
      index: 0,
      total,
    };
  if (s.stage === "jobTitle")
    return {
      percent: 8,
      step: "jobTitle",
      label: "Job title",
      index: 0,
      total,
    };
  const key = stepKey(s);
  return {
    percent: total ? 10 + Math.round((90 * s.qi) / total) : 100,
    step: key,
    label: F.stepLabel(key),
    index: s.qi + 1,
    total,
  };
};

const inputSpec = (s) => {
  if (s.stage === "profession") {
    return {
      kind: "choice",
      field: "profession",
      chips: F.professionChips(),
      allowText: true,
      placeholder: "Or type your field, e.g. software developer",
      allowSkip: false,
    };
  }
  if (s.stage === "jobTitle") {
    const titles = F.metaOf(s.profession).titles.map((t) => ({
      value: t,
      label: t,
    }));
    return {
      kind: "text",
      field: "jobTitle",
      chips: titles,
      placeholder: "e.g. Frontend Developer",
      maxLength: 60,
      allowSkip: false,
    };
  }
  if (s.stage === "review") return { kind: "none" };

  const def = defOf(s);
  if (s.phase === "gate") {
    return {
      kind: "choice",
      chips: [
        { value: "yes", label: "Yes, add" },
        { value: "skip", label: "Skip for now" },
      ],
      allowText: false,
    };
  }
  if (s.phase === "more") {
    return {
      kind: "choice",
      chips: [
        { value: "yes", label: `Add another ${def.noun || "entry"}` },
        { value: "no", label: "Done with this section" },
      ],
      allowText: false,
    };
  }
  if (s.phase === "draft") {
    return {
      kind: "choice",
      draft: buildSummaryDraft(s, s.draftVariant),
      chips: [
        { value: "use", label: "Use this" },
        { value: "another", label: "Another version" },
        { value: "own", label: "I'll write my own" },
        { value: "skip", label: "Skip" },
      ],
      allowText: true,
      placeholder: "Or type your own summary",
    };
  }
  const q = activeQs(s, def)[s.q];
  if (!q) return { kind: "none" };
  const kindMap = {
    longtext: "textarea",
    bool: "choice",
    phone: "tel",
    url: "url",
    number: "number",
    year: "number",
  };
  const chips =
    q.kind === "bool"
      ? [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ]
      : chipsOf(q, s);
  return {
    kind: q.multi
      ? "multi"
      : kindMap[q.kind] === "choice"
        ? "choice"
        : kindMap[q.kind] === "textarea"
          ? "textarea"
          : "text",
    inputType:
      kindMap[q.kind] && !["choice", "textarea"].includes(kindMap[q.kind])
        ? kindMap[q.kind]
        : "text",
    field: q.field,
    chips,
    placeholder: q.example ? `e.g. ${q.example}` : "",
    example: q.example || null,
    required: Boolean(q.required),
    allowSkip: !q.required,
    allowBack: s.q > 0,
    maxLength: q.max || (q.kind === "longtext" ? 1000 : 120),
  };
};

const remainingOptional = (s) => {
  if (s.stage !== "ask") return false;
  for (let i = s.qi; i < s.queue.length; i++) {
    if (F.getStepDef(s.queue[i])?.optionalStep) return true;
  }
  return false;
};

const view = (s) => ({
  stage: s.stage,
  progress: progressOf(s),
  input: inputSpec(s),
  menu: [
    ...(remainingOptional(s)
      ? [{ id: "skip_rest", label: "Skip optional sections" }]
      : []),
    { id: "reset", label: "Start over" },
  ],
});

const promptMessages = (s) => {
  if (s.stage === "profession")
    return [MSG("Which field do you work in? Pick one below or type it.")];
  if (s.stage === "jobTitle")
    return [MSG("What's your job title, or the role you're aiming for?")];
  if (s.stage !== "ask") return [];
  const def = defOf(s);
  if (s.phase === "gate") return [MSG(def.gatePrompt)];
  if (s.phase === "more") return [MSG(`Add another ${def.noun || "entry"}?`)];
  if (s.phase === "draft")
    return [
      MSG(
        `Here's a draft summary:\n\n${buildSummaryDraft(s, s.draftVariant)}`,
        "draft",
      ),
    ];
  const q = activeQs(s, def)[s.q];
  return q ? [MSG(promptOf(q, s))] : [];
};

const intro = (user) => {
  const name = user?.firstName ? ` ${user.firstName}` : "";
  return [
    MSG(
      `Hi${name}! I'm Career-OS AI, your personal resume-building assistant.`,
      "intro",
    ),
    MSG(
      "Here's how it works: I ask a few short questions, one at a time, tailored to your profession and job title. I tidy up your answers, flag anything that looks off, and save everything straight to your profile. At the end you pick a template, publish a live link, and download your resume as PDF or Word.",
      "intro",
    ),
    MSG(
      "It takes about 5–8 minutes. You can skip optional questions, go back, or start over at any time.",
      "intro",
    ),
  ];
};

const seek = (s, out, ack) => {
  const def = defOf(s);
  const q = activeQs(s, def)[s.q];
  if (!q) return finalizeItem(s, out);
  out.messages.push(MSG(ack ? `${ack} ${promptOf(q, s)}` : promptOf(q, s)));
};

const toReview = (s) => {
  s.stage = "review";
  s.phase = null;
  s.editing = false;
};

const enterStep = (s, out, lead) => {
  const key = stepKey(s);
  const def = defOf(s);
  s.item = {};
  s.q = 0;
  s.strikes = 0;
  delete s.data[key];
  if (lead) out.messages.push(MSG(lead, "info"));
  if (def.kind === "summary") {
    s.phase = "draft";
    out.messages.push(
      MSG(
        `Last piece: your professional summary. Here's a draft based on your answers:\n\n${buildSummaryDraft(s, s.draftVariant)}`,
        "draft",
      ),
    );
  } else if (def.gate) {
    s.phase = "gate";
    out.messages.push(MSG(def.gatePrompt));
  } else {
    s.phase = "q";
    if (def.intro) out.messages.push(MSG(def.intro));
    seek(s, out);
  }
};

const advance = (s, out, lead) => {
  s.qi += 1;
  s.strikes = 0;
  if (s.qi >= s.queue.length) return toReview(s);
  enterStep(
    s,
    out,
    lead
      ? `${lead} Next: ${F.stepLabel(s.queue[s.qi])}.`
      : `Next: ${F.stepLabel(s.queue[s.qi])}.`,
  );
};

const finishStep = (s, out) => {
  const key = stepKey(s);
  const data = s.data[key];
  const has = Array.isArray(data)
    ? data.length > 0
    : Boolean(data && Object.keys(data).length);
  if (has) {
    out.commits.push({ step: key, data: clone(data) });
    if (!s.committed.includes(key)) s.committed.push(key);
  }
  advance(
    s,
    out,
    has ? `${F.stepLabel(key)} saved.` : `${F.stepLabel(key)} skipped.`,
  );
};

const skipStep = (s, out) => {
  const key = stepKey(s);
  const def = defOf(s);
  s.stats.skipped += 1;
  if (
    (def.kind === "single" || def.kind === "summary") &&
    Object.keys(prune(s.item)).length
  ) {
    s.data[key] = prune(s.item);
  }
  finishStep(s, out);
};

const finalizeItem = (s, out) => {
  const key = stepKey(s);
  const def = defOf(s);
  const item = prune(s.item);
  s.item = {};
  if (def.kind === "list") {
    const [q0, q1] = def.questions;
    if (item[q0.field] !== undefined) {
      s.data[key] = [...(s.data[key] || []), item];
      if (s.data[key].length >= (def.max || 5)) return finishStep(s, out);
      const label = `${item[q0.field]}${q1 && item[q1.field] && typeof item[q1.field] === "string" ? ` — ${item[q1.field]}` : ""}`;
      s.phase = "more";
      out.messages.push(
        MSG(`Added: ${label}. Add another ${def.noun || "entry"}?`),
      );
      return undefined;
    }
    if (s.data[key]?.length) {
      s.phase = "more";
      out.messages.push(MSG(`Add another ${def.noun || "entry"}?`));
      return undefined;
    }
    return finishStep(s, out);
  }
  if (Object.keys(item).length) s.data[key] = item;
  return finishStep(s, out);
};

const lowQuality = (s) => {
  const { invalid, valid } = s.stats;
  return invalid >= 4 && invalid / Math.max(1, invalid + valid) >= 0.6;
};

const invalid = (s, out, q, r) => {
  s.strikes += 1;
  s.stats.invalid += 1;
  const actions = [];
  let level = s.strikes >= 3 ? "high" : "warn";
  let code = r.code;
  let message = r.message;
  if (s.strikes >= 2 && q && !q.required)
    actions.push({ id: "skip", label: "Skip this question" });
  if (s.strikes >= 3 && s.stage === "ask")
    actions.push({ id: "skip_step", label: "Skip this section" });
  if (s.stage === "profession" && s.strikes >= 2)
    message += " Tip: tap one of the options below.";
  if (lowQuality(s)) {
    level = "high";
    code = "LOW_QUALITY";
    message =
      "Most of the answers so far couldn't be used, so I can't build a good resume from them yet. You can keep going with real details, or start over.";
    actions.push({ id: "reset", label: "Start over" });
  }
  out.warning = { code, level, message, strikes: s.strikes, actions };
  out.messages.push(MSG(message, "warning"));
};

const handleProfession = (s, out, input) => {
  const text = V.clean(input.text);
  s.stats.asked += 1;
  if (!text)
    return invalid(
      s,
      out,
      { required: true },
      {
        code: "BLANK",
        message: "Please pick your field from the options, or type it.",
      },
    );
  if (V.isJunk(text))
    return invalid(
      s,
      out,
      { required: true },
      {
        code: "JUNK",
        message:
          "That doesn't look like a profession. Pick one of the options below.",
      },
    );
  const key = matchProfession(text);
  if (!key) {
    return invalid(
      s,
      out,
      { required: true },
      {
        code: "UNKNOWN_PROFESSION",
        message: `I don't have a track for "${text}" yet. Pick the closest option below — you can fine-tune everything later.`,
      },
    );
  }
  s.stats.valid += 1;
  s.strikes = 0;
  s.profession = key;
  s.selectedSteps = sanitizeSelection(key);
  s.stage = "jobTitle";
  out.messages.push(
    MSG(
      `${F.metaOf(key).label} — great choice. What's your job title, or the role you're aiming for?`,
    ),
  );
};

const handleJobTitle = (s, out, input) => {
  const q = {
    required: true,
    kind: "text",
    min: 2,
    max: 60,
    titleCase: true,
    example: "Software Engineer",
  };
  s.stats.asked += 1;
  const r = V.validate(q, input.text);
  if (!r.ok) return invalid(s, out, q, r);
  s.stats.valid += 1;
  s.strikes = 0;
  s.jobTitle = r.value;
  out.personal = {
    firstName: s.user.firstName,
    lastName: s.user.lastName,
    jobTitle: s.jobTitle,
  };
  if (s.editing) {
    toReview(s);
    return;
  }
  if (!s.keepSetting)
    out.setting = { profession: s.profession, selectedSteps: s.selectedSteps };
  s.queue = buildQueue(s.profession, s.selectedSteps, s.existing);
  s.qi = 0;
  s.stage = "ask";
  if (!s.queue.length) return toReview(s);
  out.messages.push(
    MSG(
      `${s.jobTitle} — noted. I'll ask about ${s.queue.length} sections tailored to you. Optional ones can be skipped.`,
      "info",
    ),
  );
  enterStep(s, out, `Let's begin: ${F.stepLabel(s.queue[0])}.`);
  return undefined;
};

const handleGate = (s, out, input) => {
  const c = input.action === "skip" ? "no" : V.interpretChoice(input.text);
  if (c === "yes") {
    s.phase = "q";
    s.q = 0;
    s.item = {};
    return seek(s, out);
  }
  if (c === "no") return skipStep(s, out);
  out.messages.push(MSG('Please choose "Yes, add" or "Skip for now".', "hint"));
  return undefined;
};

const handleMore = (s, out, input) => {
  const c = V.interpretChoice(input.text);
  if (c === "yes") {
    s.phase = "q";
    s.q = 0;
    s.item = {};
    return seek(s, out);
  }
  if (c === "no") return finishStep(s, out);
  out.messages.push(
    MSG('Please choose "Add another" or "Done with this section".', "hint"),
  );
  return undefined;
};

const handleDraft = (s, out, input) => {
  const key = stepKey(s);
  const def = defOf(s);
  const text = V.cleanMulti(input.text);
  const c = text.toLowerCase();
  if (c === "use" || c === "use this") {
    s.data[key] = { professionalSummary: buildSummaryDraft(s, s.draftVariant) };
    s.stats.valid += 1;
    return finishStep(s, out);
  }
  if (c === "another" || c === "another version") {
    s.draftVariant = (s.draftVariant + 1) % 3;
    out.messages.push(
      MSG(`Another take:\n\n${buildSummaryDraft(s, s.draftVariant)}`, "draft"),
    );
    return undefined;
  }
  if (c === "skip" || input.action === "skip") return skipStep(s, out);
  if (c === "own" || c === "i'll write my own") {
    s.phase = "q";
    s.q = 0;
    s.item = {};
    return seek(s, out);
  }
  const q = def.questions[0];
  s.stats.asked += 1;
  const r = V.validate(q, text, s.item);
  if (!r.ok) return invalid(s, out, q, r);
  s.stats.valid += 1;
  s.strikes = 0;
  s.data[key] = { professionalSummary: r.value };
  return finishStep(s, out);
};

const handleQuestion = (s, out, input) => {
  const key = stepKey(s);
  const def = defOf(s);
  const qs = activeQs(s, def);
  const q = qs[s.q];

  if (input.action === "back") {
    if (s.q === 0) {
      out.messages.push(
        MSG(
          "That's the first question of this section. You can edit any section later from the review.",
          "hint",
        ),
      );
      return;
    }
    s.q -= 1;
    delete s.item[qs[s.q].field];
    s.strikes = 0;
    return seek(s, out);
  }
  if (input.action === "skip") {
    if (q.required) {
      out.messages.push(
        MSG("This one is required, so I can't skip it.", "hint"),
      );
      return;
    }
    s.stats.skipped += 1;
    s.strikes = 0;
    s.q += 1;
    return seek(s, out);
  }

  s.stats.asked += 1;
  const r = V.validate(q, input.text, s.item);
  if (!r.ok) return invalid(s, out, q, r);
  s.strikes = 0;
  if (r.skip) {
    s.stats.skipped += 1;
    s.q += 1;
    return seek(s, out);
  }
  s.stats.valid += 1;

  if (def.kind === "array") {
    s.data[key] = r.value;
    return finishStep(s, out);
  }
  if (r.present) s.item.isCurrentCompany = true;
  else s.item[q.field] = r.value;

  if (q.coach === "bullets" && typeof r.value === "string") {
    const tips = coachBullets(r.value);
    for (let i = 0; i < tips.length; i++)
      out.messages.push(MSG(tips[i], "tip"));
  }
  s.q += 1;
  return seek(s, out, ACKS[s.stats.valid % ACKS.length]);
};

const handleAsk = (s, out, input) => {
  if (input.action === "skip_step") return skipStep(s, out);
  if (s.phase === "gate") return handleGate(s, out, input);
  if (s.phase === "more") return handleMore(s, out, input);
  if (s.phase === "draft") return handleDraft(s, out, input);
  return handleQuestion(s, out, input);
};

const skipRest = (s, out) => {
  const current = stepKey(s);
  const head = s.queue.slice(0, s.qi);
  const tail = s.queue
    .slice(s.qi)
    .filter((k) => !F.getStepDef(k)?.optionalStep);
  s.queue = [...head, ...tail];
  if (s.qi >= s.queue.length) {
    out.messages.push(MSG("Okay, skipping the optional sections.", "info"));
    return toReview(s);
  }
  if (stepKey(s) !== current)
    enterStep(s, out, "Okay, skipping the optional sections.");
  else
    out.messages.push(
      MSG("Okay, I'll skip the optional sections that come later.", "info"),
      ...promptMessages(s),
    );
  return undefined;
};

const handleReview = (s, out, input) => {
  if (input.action === "jump") {
    const target = input.target;
    if (target === "jobTitle") {
      s.stage = "jobTitle";
      s.editing = true;
      out.messages.push(MSG("Sure — what's your job title?"));
      return;
    }
    if (target && target !== "personal" && F.getStepDef(target)) {
      s.stage = "ask";
      s.queue = [target];
      s.qi = 0;
      s.editing = true;
      enterStep(s, out, `Let's update ${F.stepLabel(target)}.`);
      if (s.phase === "gate") {
        s.phase = "q";
        s.q = 0;
        out.messages.pop();
        seek(s, out);
      }
      return;
    }
  }
  out.messages.push(
    MSG(
      "Your resume is ready for review. Pick an option below, or tell me which section to edit.",
      "hint",
    ),
  );
};

const finalize = (s, out) => {
  out.state = s;
  out.view = view(s);
  return out;
};

exports.welcome = (user, { hasProfile = false } = {}) => ({
  messages: intro(user),
  view: {
    stage: "welcome",
    progress: { percent: 0, step: null, label: "Welcome", index: 0, total: 0 },
    input: {
      kind: "choice",
      endpoint: "POST /start",
      chips: [
        { value: "fresh", label: "Let's build my resume" },
        ...(hasProfile
          ? [{ value: "continue", label: "Continue from my profile" }]
          : []),
      ],
    },
    menu: [],
  },
});

exports.start = (
  user,
  {
    mode = "fresh",
    setting = null,
    personal = null,
    existingSteps = [],
    facts = {},
  } = {},
) => {
  const s = initialState(user, mode);
  const out = baseOut();
  out.messages.push(...intro(user));
  const reuse =
    mode === "continue" &&
    setting?.profession &&
    PROFESSIONS[setting.profession];
  if (!reuse) {
    out.messages.push(MSG("To start — which field do you work in?"));
    return finalize(s, out);
  }
  s.mode = "continue";
  s.profession = setting.profession;
  s.selectedSteps = sanitizeSelection(
    setting.profession,
    setting.selectedSteps,
  );
  s.keepSetting = true;
  s.facts = facts;
  s.existing = existingSteps;
  if (!personal?.jobTitle) {
    s.stage = "jobTitle";
    out.messages.push(
      MSG(
        `I see you're in ${F.metaOf(s.profession).label}. What's your job title, or the role you're aiming for?`,
      ),
    );
    return finalize(s, out);
  }
  s.jobTitle = personal.jobTitle;
  s.queue = buildQueue(s.profession, s.selectedSteps, s.existing);
  s.stage = "ask";
  if (!s.queue.length) {
    toReview(s);
    out.messages.push(
      MSG(
        "Your profile already has every section filled in. Let me review it.",
        "info",
      ),
    );
  } else {
    out.messages.push(
      MSG(
        `I found your ${s.jobTitle} profile. I'll only ask about the ${s.queue.length} sections that are still empty.`,
        "info",
      ),
    );
    enterStep(s, out, `Let's begin: ${F.stepLabel(s.queue[0])}.`);
  }
  return finalize(s, out);
};

exports.resume = (state) => {
  const s = clone(state);
  const out = baseOut();
  const name = s.user?.firstName ? `, ${s.user.firstName}` : "";
  out.messages.push(
    MSG(`Welcome back${name}! Let's pick up where we left off.`, "info"),
    ...promptMessages(s),
  );
  return finalize(s, out);
};

exports.turn = (prev, input = {}) => {
  const s = clone(prev);
  const out = baseOut();
  const action = input.action || null;
  const norm = { text: input.text ?? "", action, target: input.target };

  if (s.confirm === "reset") {
    if (action === "confirm_reset") {
      out.reset = true;
      return finalize(s, out);
    }
    s.confirm = null;
    out.messages.push(
      MSG("No problem — let's keep going.", "info"),
      ...promptMessages(s),
    );
    return finalize(s, out);
  }
  if (action === "reset") {
    s.confirm = "reset";
    out.messages.push(
      MSG(
        "Start over? Your answers in this chat restart, but everything already saved to your profile stays safe.",
        "confirm",
      ),
    );
    out.confirm = {
      id: "reset",
      actions: [
        { id: "confirm_reset", label: "Yes, start over" },
        { id: "cancel", label: "Keep going" },
      ],
    };
    return finalize(s, out);
  }
  if (action === "skip_rest" && s.stage === "ask") {
    skipRest(s, out);
    return finalize(s, out);
  }

  switch (s.stage) {
    case "profession":
      handleProfession(s, out, norm);
      break;
    case "jobTitle":
      handleJobTitle(s, out, norm);
      break;
    case "ask":
      handleAsk(s, out, norm);
      break;
    case "review":
      handleReview(s, out, norm);
      break;
    default:
      out.messages.push(
        MSG("Something went off track. Please start over.", "warning"),
      );
  }
  return finalize(s, out);
};

exports._internals = {
  buildQueue,
  matchProfession,
  buildSummaryDraft,
  totalYears,
};
