import { OFFICIAL_LETTER_LIMITS } from "../../constants/official-letters/official-letter-constants.js";

const HTML_PATTERN = /<\/?[a-z][^>]*>/i;
const COLOR_PATTERN = /^#[0-9A-F]{6}$/i;
const RUN_KEYS = new Set(["text", "bold", "italic", "underline", "fontSize", "color"]);

export const isValidOfficialLetterRun = (run) => {
  if (!run || typeof run !== "object" || Array.isArray(run)) return false;
  const value = typeof run.toObject === "function" ? run.toObject() : run;
  if (Object.keys(value).some((key) => !RUN_KEYS.has(key))) return false;
  if (typeof value.text !== "string" || HTML_PATTERN.test(value.text)) return false;
  if (["bold", "italic", "underline"].some((key) => key in value && typeof value[key] !== "boolean")) return false;
  if ("fontSize" in value && (!Number.isInteger(value.fontSize)
    || value.fontSize < OFFICIAL_LETTER_LIMITS.FONT_SIZE_MIN
    || value.fontSize > OFFICIAL_LETTER_LIMITS.FONT_SIZE_MAX)) return false;
  if ("color" in value && !COLOR_PATTERN.test(value.color)) return false;
  return true;
};

export const getOfficialLetterRuns = (value) => {
  if (typeof value === "string") return [{ text: value }];
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.runs)) return value.runs;
  return [];
};

export const getOfficialLetterPlainText = (value) => getOfficialLetterRuns(value)
  .map((run) => run?.text || "")
  .join("");

export const isValidOfficialLetterRichText = (value, max, { required = false } = {}) => {
  const runs = getOfficialLetterRuns(value);
  if (!runs.length || runs.length > OFFICIAL_LETTER_LIMITS.RUNS_PER_TEXT) return false;
  if (runs.some((run) => !isValidOfficialLetterRun(run))) return false;
  const text = getOfficialLetterPlainText(runs);
  if (text.length > max) return false;
  return !required || text.trim().length > 0;
};

export const OFFICIAL_LETTER_COLOR_PATTERN = COLOR_PATTERN;
