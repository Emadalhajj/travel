export const OFFICIAL_LETTER_STATUSES = Object.freeze({
  DRAFT: "DRAFT",
  ISSUED: "ISSUED",
  VOID: "VOID",
});

export const OFFICIAL_LETTER_STATUS_VALUES = Object.freeze(
  Object.values(OFFICIAL_LETTER_STATUSES),
);

export const OFFICIAL_LETTER_LANGUAGES = Object.freeze(["ar", "en"]);
export const OFFICIAL_LETTER_BLOCK_TYPES = Object.freeze([
  "paragraph",
  "heading",
  "list",
  "table",
  "spacer",
]);
export const OFFICIAL_LETTER_ALIGNMENTS = Object.freeze([
  "start",
  "center",
  "end",
  "justify",
]);

export const OFFICIAL_LETTER_LIMITS = Object.freeze({
  SUBJECT: 300,
  RECIPIENT_FIELD: 200,
  NOTES: 5000,
  BLOCKS: 100,
  TABLES: 20,
  TABLE_COLUMNS: 12,
  TABLE_ROWS: 200,
  CELL_TEXT: 2000,
  PARAGRAPH_TEXT: 10000,
  HEADING_TEXT: 500,
  LIST_ITEMS: 100,
  AGGREGATE_TEXT: 100000,
  RUNS_PER_TEXT: 200,
  FONT_SIZE_MIN: 8,
  FONT_SIZE_MAX: 48,
  VOID_REASON: 1000,
});

export const OFFICIAL_LETTER_NUMBER_PREFIX = "MR";
export const OFFICIAL_LETTER_BUSINESS_TIMEZONE = "Asia/Riyadh";
