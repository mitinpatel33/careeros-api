const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
const MONTH_IDX = new Map(MONTHS.map((m, i) => [m, i]));

const JUNK_WORDS = new Set([
  "test",
  "testing",
  "abc",
  "abcd",
  "abcde",
  "xyz",
  "xxx",
  "asdf",
  "asdfgh",
  "qwerty",
  "blah",
  "lorem",
  "ipsum",
  "dummy",
  "sample",
  "demo",
  "aaa",
  "idk",
  "dunno",
  "hello",
  "hi",
  "ok",
  "okay",
  "foo",
  "bar",
  "null",
  "undefined",
]);

const RE_CTRL_SINGLE = /[\u0000-\u001f\u007f]+/g;
const RE_CTRL_MULTI = /[\u0000-\u0009\u000b-\u001f\u007f]+/g;
const RE_H_SPACE = /[^\S\n]+/g;
const RE_NEWLINES = /\n{3,}/g;
const RE_SPACE = /\s+/g;
const RE_LETTER = /\p{L}/u;
const RE_REPEAT_4 = /(.)\1{3,}/;
const RE_NON_LATIN = /[^a-z]/g;
const RE_KEYBOARD = /(qwer|asdf|zxcv|hjkl|sdfg|dfgh|fghj|ghjk)/;
const RE_CONS_6 = /[bcdfghjklmnpqrstvwxz]{6,}/;
const RE_WORD_SPLIT = /[\s,/&.\-]+/;
const RE_NO_VOWEL_WORD = /^[a-z]{5,}$/;
const RE_VOWEL = /[aeiouy]/;
const RE_LIST_SPLIT = /[,;|•·\n]+/;

const NONE_RE =
  /^(none|n\/?a|nil|nothing|no|not applicable|not available|skip|-+|—|\.+)$/i;
const YES_RE =
  /^(y|yes|yeah|yep|sure|ok(ay)?|add|add now|add_another|add another|another|more|let'?s go|start|continue|go|true)$/i;
const NO_RE =
  /^(n|no|nope|nah|done|skip|next|later|none|finish|finished|no more|not now|that'?s all|false)$/i;
const PRESENT_RE =
  /^(present|current|currently|ongoing|now|till date|till now|to date)$/i;

const RE_YEAR = /^(\d{4})$/;
const RE_MY_1 = /^(\d{1,2})[/\-.](\d{4})$/;
const RE_MY_2 = /^(\d{4})[/\-.](\d{1,2})$/;
const RE_DMY = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/;
const RE_MON_YEAR = /^([a-z]{3,9})\.?,?\s+(\d{4})$/;
const RE_FIND_YEAR = /\b(19[5-9]\d|20\d{2})\b/;
const RE_NUM = /\d+(\.\d+)?/;
const RE_DIGITS = /\D/g;
const RE_ALL_SAME = /^(\d)\1+$/;
const RE_SEQ_10 = /(0123456789|1234567890)$/;
const RE_HTTP = /^https?:\/\//i;
const RE_SKILL_LVL =
  /^(.*?)\s*[(:-]\s*(beginner|intermediate|advanced|expert)\)?$/i;
const RE_LANG_PARSE = /^([\p{L} ]+?)\s*(?:[(:\-–]\s*([\p{L} ]+)\)?)?$/u;

const SKILL_LEVELS = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
  expert: "Expert",
};
const LANG_LEVELS = [
  [/native|mother/, "Native"],
  [/fluent|proficient|professional|full/, "Fluent"],
  [/advanced/, "Advanced"],
  [/intermediate|conversational|working/, "Intermediate"],
  [/basic|beginner|elementary|limited/, "Beginner"],
];

const clean = (v) =>
  v == null
    ? ""
    : String(v).replace(RE_CTRL_SINGLE, " ").replace(RE_SPACE, " ").trim();

const cleanMulti = (v) =>
  v == null
    ? ""
    : String(v)
        .replace(RE_CTRL_MULTI, " ")
        .replace(RE_H_SPACE, " ")
        .replace(RE_NEWLINES, "\n\n")
        .trim();

const isJunk = (raw) => {
  const s = clean(raw);
  if (!s || !RE_LETTER.test(s)) return true;
  const t = s.toLowerCase();
  if (JUNK_WORDS.has(t) || RE_REPEAT_4.test(t)) return true;

  const letters = t.replace(RE_NON_LATIN, "");
  if (RE_KEYBOARD.test(letters) || RE_CONS_6.test(letters)) return true;
  if (letters.length >= 6 && new Set(letters).size <= 2) return true;

  const words = t.split(RE_WORD_SPLIT);
  let wordCount = 0;
  let badCount = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    wordCount++;
    if (RE_NO_VOWEL_WORD.test(w) && !RE_VOWEL.test(w)) badCount++;
  }
  return badCount > 0 && badCount >= wordCount / 2;
};

const smartTitle = (s) => {
  const parts = s.split(" ");
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (w.length > 2 && w === w.toLowerCase()) {
      parts[i] = w[0].toUpperCase() + w.slice(1);
    }
  }
  return parts.join(" ");
};

const bad = (code, message) => ({ ok: false, code, message });
const isoMonth = (y, m) => new Date(Date.UTC(y, m, 1, 12)).toISOString();

const parseDate = (text) => {
  const s = clean(text).toLowerCase();
  if (!s) return null;
  if (PRESENT_RE.test(s)) return { present: true };
  let m;
  if ((m = s.match(RE_YEAR))) return { y: +m[1], m: 5 };
  if ((m = s.match(RE_MY_1))) return { y: +m[2], m: +m[1] - 1 };
  if ((m = s.match(RE_MY_2))) return { y: +m[1], m: +m[2] - 1 };
  if ((m = s.match(RE_DMY))) return { y: +m[3], m: +m[2] - 1 };
  if ((m = s.match(RE_MON_YEAR))) {
    const idx = MONTH_IDX.get(m[1].slice(0, 3));
    if (idx !== undefined) return { y: +m[2], m: idx };
  }
  return null;
};

const splitList = (text) => {
  const raw = clean(text).split(RE_LIST_SPLIT);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i].trim();
    if (t) out.push(t);
  }
  return out;
};

const dedupe = (arr, keyFn) => {
  const seen = new Set();
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    const k = String(keyFn ? keyFn(item) : item).toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
  }
  return out;
};

const parseSkills = (text) => {
  const parts = splitList(text);
  const items = [];
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    const m = raw.match(RE_SKILL_LVL);
    const name = clean(m ? m[1] : raw);
    if (name.length >= 1 && name.length <= 50 && !isJunk(name)) {
      items.push({
        skillName: name,
        proficiency: m ? SKILL_LEVELS[m[2].toLowerCase()] : "Intermediate",
      });
    }
  }
  return dedupe(items, (x) => x.skillName).slice(0, 20);
};

const parseLanguages = (text) => {
  const parts = splitList(text);
  const items = [];
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    const m = raw.match(RE_LANG_PARSE);
    const name = clean(m ? m[1] : raw);
    if (name.length >= 2 && name.length <= 30 && !isJunk(name)) {
      const lvlText = (m && m[2] ? m[2] : "").toLowerCase();
      let level = "Intermediate";
      for (let j = 0; j < LANG_LEVELS.length; j++) {
        if (LANG_LEVELS[j][0].test(lvlText)) {
          level = LANG_LEVELS[j][1];
          break;
        }
      }
      items.push({ languageName: smartTitle(name), proficiencyLevel: level });
    }
  }
  return dedupe(items, (x) => x.languageName).slice(0, 10);
};

const parseTags = (text) => {
  const parts = splitList(text);
  const filtered = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (t.length <= 40 && !isJunk(t)) filtered.push(t);
  }
  return dedupe(filtered).slice(0, 15);
};

const eg = (q) => (q.example ? ` For example: ${q.example}.` : "");

const validate = (q, raw, item = {}) => {
  const kind = q.kind || "text";
  const text = kind === "longtext" ? cleanMulti(raw) : clean(raw);

  if (!text) {
    return bad(
      "BLANK",
      q.required
        ? `I didn't catch an answer. This one is needed.${eg(q)}`
        : `I didn't catch an answer. You can type it or press Skip.${eg(q)}`,
    );
  }

  if (kind === "bool") {
    if (YES_RE.test(text)) return { ok: true, value: true };
    if (NO_RE.test(text)) return { ok: true, value: false };
    return bad("INVALID", "Please answer Yes or No.");
  }

  if (NONE_RE.test(text)) {
    return q.required
      ? bad(
          "NOT_APPLICABLE",
          `This one is required, so "${text}" won't work.${eg(q)}`,
        )
      : { ok: true, skip: true };
  }

  let value;
  switch (kind) {
    case "text":
    case "longtext": {
      const min = q.min ?? (kind === "longtext" ? 15 : 2);
      const max = q.max ?? (kind === "longtext" ? 1000 : 120);
      if (!(q.allowNumeric && /\d/.test(text)) && isJunk(text)) {
        return bad("JUNK", `That doesn't look like a real answer.${eg(q)}`);
      }
      if (text.length < min)
        return bad(
          "TOO_SHORT",
          `That's a bit short — please add more detail.${eg(q)}`,
        );
      if (text.length > max)
        return bad(
          "TOO_LONG",
          `That's too long — please keep it under ${max} characters.`,
        );
      if (kind === "longtext" && text.trim().split(/\s+/).length < 3) {
        return bad("TOO_SHORT", "Please write at least a short sentence.");
      }
      value =
        q.titleCase && text === text.toLowerCase() ? smartTitle(text) : text;
      break;
    }
    case "phone": {
      const digits = text.replace(RE_DIGITS, "");
      const plus = text[0] === "+" ? "+" : "";
      if (
        digits.length < 10 ||
        digits.length > 15 ||
        RE_ALL_SAME.test(digits) ||
        RE_SEQ_10.test(digits)
      ) {
        return bad(
          "INVALID_PHONE",
          `Please enter a valid mobile number (10–15 digits).${eg(q)}`,
        );
      }
      value = plus + digits;
      break;
    }
    case "url": {
      let u;
      try {
        u = new URL(RE_HTTP.test(text) ? text : `https://${text}`);
      } catch {
        return bad(
          "INVALID_URL",
          `That doesn't look like a valid link.${eg(q)}`,
        );
      }
      const host = u.hostname.toLowerCase();
      if (!host.includes(".") || /\s/.test(text)) {
        return bad(
          "INVALID_URL",
          `That doesn't look like a valid link.${eg(q)}`,
        );
      }
      if (q.host && !host.endsWith(q.host)) {
        return bad(
          "INVALID_URL",
          `That doesn't look like a ${q.host} link.${eg(q)}`,
        );
      }
      value = u.toString().replace(/\/$/, "");
      break;
    }
    case "date": {
      const d = parseDate(text);
      if (!d) {
        return bad(
          "INVALID_DATE",
          `I couldn't read that date. Try a format like "Jun 2021", "06/2021" or "2021".`,
        );
      }
      if (d.present) {
        if (!q.allowPresent)
          return bad("INVALID_DATE", "Please enter an actual date.");
        return { ok: true, value: null, present: true };
      }
      const nowY = new Date().getUTCFullYear();
      if (
        d.y < 1950 ||
        d.y > nowY + (q.maxFutureYears ?? 1) ||
        d.m < 0 ||
        d.m > 11
      ) {
        return bad("INVALID_DATE", `That date looks out of range.${eg(q)}`);
      }
      value = isoMonth(d.y, d.m);
      break;
    }
    case "year": {
      const m = text.match(RE_FIND_YEAR);
      const y = m ? +m[1] : NaN;
      if (
        !(
          y >= 1950 &&
          y <= new Date().getUTCFullYear() + (q.maxFutureYears ?? 1)
        )
      ) {
        return bad("INVALID_YEAR", `Please enter a valid year.${eg(q)}`);
      }
      value = y;
      break;
    }
    case "number": {
      const m = text.match(RE_NUM);
      const n = m ? parseFloat(m[0]) : NaN;
      if (!Number.isFinite(n) || n < 0 || n > (q.max ?? 60)) {
        return bad("INVALID_NUMBER", `Please enter a number.${eg(q)}`);
      }
      value = n;
      break;
    }
    case "skills": {
      value = parseSkills(text);
      if (!value.length)
        return bad(
          "JUNK",
          `I couldn't find any valid skills. Separate them with commas.${eg(q)}`,
        );
      break;
    }
    case "languages": {
      value = parseLanguages(text);
      if (!value.length)
        return bad("JUNK", `I couldn't find any valid languages.${eg(q)}`);
      break;
    }
    case "tags": {
      value = parseTags(text);
      if (!value.length)
        return bad(
          "JUNK",
          `I couldn't find any valid entries. Separate them with commas.${eg(q)}`,
        );
      break;
    }
    default:
      value = text;
  }

  const err = q.check ? q.check(value, item) : null;
  return err ? bad("INVALID", err) : { ok: true, value };
};

const interpretChoice = (text) => {
  const t = clean(text);
  if (YES_RE.test(t)) return "yes";
  if (NO_RE.test(t)) return "no";
  return null;
};

module.exports = {
  validate,
  isJunk,
  clean,
  cleanMulti,
  smartTitle,
  parseDate,
  interpretChoice,
  parseSkills,
  parseLanguages,
};
