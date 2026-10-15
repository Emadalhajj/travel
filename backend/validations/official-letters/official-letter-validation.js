import Joi from "joi";

import {
  OFFICIAL_LETTER_ALIGNMENTS,
  OFFICIAL_LETTER_LANGUAGES,
  OFFICIAL_LETTER_LIMITS,
  OFFICIAL_LETTER_STATUS_VALUES,
} from "../../constants/official-letters/official-letter-constants.js";
import { OFFICIAL_LETTER_COLOR_PATTERN } from "../../services/official-letters/official-letter-rich-text.js";

const plainText = (schema) =>
  schema.custom(
    (value, helpers) =>
      /<\/?[a-z][^>]*>/i.test(value) ? helpers.error("string.html") : value,
    "plain text only",
  );

const boundedText = (max, required = false) => {
  let schema = plainText(Joi.string().trim().max(max));
  schema = required ? schema.min(1).required() : schema.allow("").default("");
  return schema;
};

const alignment = Joi.string()
  .valid(...OFFICIAL_LETTER_ALIGNMENTS)
  .default("start");
const blockBase = { alignment };

const richTextRun = Joi.object({
  text: plainText(Joi.string()).required(),
  bold: Joi.boolean(),
  italic: Joi.boolean(),
  underline: Joi.boolean(),
  fontSize: Joi.number()
    .integer()
    .min(OFFICIAL_LETTER_LIMITS.FONT_SIZE_MIN)
    .max(OFFICIAL_LETTER_LIMITS.FONT_SIZE_MAX),
  color: Joi.string().pattern(OFFICIAL_LETTER_COLOR_PATTERN),
}).unknown(false);

const richTextRuns = (max, required = false) => Joi.array()
  .items(richTextRun)
  .min(1)
  .max(OFFICIAL_LETTER_LIMITS.RUNS_PER_TEXT)
  .custom((runs, helpers) => {
      const text = runs.map((run) => run.text).join("");
      if (text.length > max) return helpers.error("string.max");
      if (required && !text.trim()) return helpers.error("string.empty");
      return runs;
    });

const richText = (max, required = false) => Joi.object({
  runs: richTextRuns(max, required).required(),
}).unknown(false);

const richTextOrLegacy = (max, required = false) =>
  Joi.alternatives().try(boundedText(max, required), richText(max, required));

const paragraphBlock = Joi.object({
  type: Joi.string().valid("paragraph").required(),
  text: plainText(Joi.string().trim().min(1).max(OFFICIAL_LETTER_LIMITS.PARAGRAPH_TEXT)),
  runs: richTextRuns(OFFICIAL_LETTER_LIMITS.PARAGRAPH_TEXT, true),
  ...blockBase,
})
  .xor("text", "runs")
  .unknown(false);

const headingBlock = Joi.object({
  type: Joi.string().valid("heading").required(),
  text: plainText(Joi.string().trim().min(1).max(OFFICIAL_LETTER_LIMITS.HEADING_TEXT)),
  runs: richTextRuns(OFFICIAL_LETTER_LIMITS.HEADING_TEXT, true),
  alignment,
  level: Joi.number().integer().min(1).max(3).default(1),
})
  .xor("text", "runs")
  .unknown(false);

const listBlock = Joi.object({
  type: Joi.string().valid("list").required(),
  items: Joi.array()
    .items(richTextOrLegacy(OFFICIAL_LETTER_LIMITS.CELL_TEXT, true))
    .min(1)
    .max(OFFICIAL_LETTER_LIMITS.LIST_ITEMS)
    .required(),
  ordered: Joi.boolean().default(false),
  alignment,
}).unknown(false);

const tableColumn = Joi.object({
  key: Joi.string()
    .trim()
    .pattern(/^[A-Za-z0-9_-]+$/)
    .min(1)
    .max(80)
    .required(),
  title: boundedText(OFFICIAL_LETTER_LIMITS.CELL_TEXT, true),
  alignment,
  width: Joi.number().positive().max(100),
}).unknown(false);

const tableBlock = Joi.object({
  type: Joi.string().valid("table").required(),
  columns: Joi.array()
    .items(tableColumn)
    .min(1)
    .max(OFFICIAL_LETTER_LIMITS.TABLE_COLUMNS)
    .unique("key")
    .required(),
  rows: Joi.array()
    .items(
      Joi.array()
        .items(richTextOrLegacy(OFFICIAL_LETTER_LIMITS.CELL_TEXT))
        .max(OFFICIAL_LETTER_LIMITS.TABLE_COLUMNS),
    )
    .max(OFFICIAL_LETTER_LIMITS.TABLE_ROWS)
    .required(),
})
  .unknown(false)
  .custom((value, helpers) => {
    if (value.rows.some((row) => row.length !== value.columns.length)) {
      return helpers.error("table.rowLength");
    }
    return value;
  });

const spacerBlock = Joi.object({
  type: Joi.string().valid("spacer").required(),
  size: Joi.string().valid("small", "medium", "large").default("medium"),
}).unknown(false);

export const contentBlockSchema = Joi.alternatives()
  .match("one")
  .try(paragraphBlock, headingBlock, listBlock, tableBlock, spacerBlock);

const aggregateTextLength = (blocks = []) =>
  blocks.reduce((total, block) => {
    const textLength = (value) =>
      typeof value === "string"
        ? value.length
        : (value?.runs || value || []).reduce(
            (sum, run) => sum + run.text.length,
            0,
          );
    if (block.type === "paragraph" || block.type === "heading")
      return total + textLength(block.runs || block.text);
    if (block.type === "list")
      return (
        total + block.items.reduce((sum, item) => sum + textLength(item), 0)
      );
    if (block.type === "table") {
      const headers = block.columns.reduce(
        (sum, column) => sum + column.title.length,
        0,
      );
      const cells = block.rows.reduce(
        (sum, row) =>
          sum + row.reduce((rowSum, cell) => rowSum + textLength(cell), 0),
        0,
      );
      return total + headers + cells;
    }
    return total;
  }, 0);

const contentBlocks = Joi.array()
  .items(contentBlockSchema)
  .max(OFFICIAL_LETTER_LIMITS.BLOCKS)
  .custom((blocks, helpers) => {
    if (
      blocks.filter((block) => block.type === "table").length >
      OFFICIAL_LETTER_LIMITS.TABLES
    ) {
      return helpers.error("array.maxTables");
    }
    if (aggregateTextLength(blocks) > OFFICIAL_LETTER_LIMITS.AGGREGATE_TEXT) {
      return helpers.error("string.aggregateMax");
    }
    return blocks;
  });

const recipient = Joi.object({
  organization: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  name: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  title: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  position: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  organizationSuffix: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  personSuffix: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  attentionTo: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
}).unknown(false);

const recipientFieldFormatting = Joi.object({
  alignment,
  bold: Joi.boolean(),
  italic: Joi.boolean(),
  underline: Joi.boolean(),
  fontSize: Joi.number().integer().min(OFFICIAL_LETTER_LIMITS.FONT_SIZE_MIN).max(OFFICIAL_LETTER_LIMITS.FONT_SIZE_MAX),
  color: Joi.string().pattern(OFFICIAL_LETTER_COLOR_PATTERN),
}).unknown(false);

const recipientFormatting = Joi.object({
  organization: recipientFieldFormatting,
  organizationSuffix: recipientFieldFormatting,
  personIdentity: recipientFieldFormatting,
  title: recipientFieldFormatting,
  name: recipientFieldFormatting,
  position: recipientFieldFormatting,
  personSuffix: recipientFieldFormatting,
}).unknown(false).default({});

const businessFields = {
  language: Joi.string().valid(...OFFICIAL_LETTER_LANGUAGES),
  letterDate: Joi.date().iso(),
  recipient,
  recipientFormatting,
  subject: boundedText(OFFICIAL_LETTER_LIMITS.SUBJECT),
  subjectFormatting: recipientFieldFormatting,
  signatoryName: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  signatoryNameFormatting: recipientFieldFormatting,
  signatoryTitle: boundedText(OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD),
  signatoryTitleFormatting: recipientFieldFormatting,
  contentBlocks,
  notes: boundedText(OFFICIAL_LETTER_LIMITS.NOTES),
  includeStamp: Joi.boolean(),
  includeSignature: Joi.boolean(),
};

export const createOfficialLetterSchema = Joi.object({
  ...businessFields,
  language: businessFields.language.default("ar"),
  letterDate: businessFields.letterDate.default(() => new Date()),
  recipient: businessFields.recipient.default({}),
  subject: boundedText(OFFICIAL_LETTER_LIMITS.SUBJECT, true),
  contentBlocks: businessFields.contentBlocks.default([]),
  includeStamp: Joi.boolean().default(true),
  includeSignature: Joi.boolean().default(true),
}).unknown(false);

export const updateOfficialLetterSchema = Joi.object(businessFields)
  .custom((value, helpers) =>
    Object.keys(helpers.original || {}).length
      ? value
      : helpers.error("object.min"),
  )
  .unknown(false);

export const voidOfficialLetterSchema = Joi.object({
  voidReason: boundedText(OFFICIAL_LETTER_LIMITS.VOID_REASON, true),
}).unknown(false);

export const officialLetterIdSchema = Joi.object({
  id: Joi.string().hex().length(24).required(),
}).unknown(false);

export const officialLetterListQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
  search: Joi.string().trim().max(200).allow("").default(""),
  status: Joi.string().valid(...OFFICIAL_LETTER_STATUS_VALUES),
  language: Joi.string().valid(...OFFICIAL_LETTER_LANGUAGES),
  archived: Joi.boolean(),
  dateFrom: Joi.date().iso(),
  dateTo: Joi.date().iso(),
  sort: Joi.string()
    .valid(
      "createdAt",
      "-createdAt",
      "letterDate",
      "-letterDate",
      "letterNumber",
      "-letterNumber",
    )
    .default("-createdAt"),
})
  .custom((value, helpers) => {
    if (value.dateFrom && value.dateTo && value.dateFrom > value.dateTo) {
      return helpers.error("date.range");
    }
    return value;
  })
  .unknown(false);

export const validateOfficialLetterRequest =
  (schema, source = "body") =>
  (req, res, next) => {
    const { value, error } = schema.validate(req[source], {
      abortEarly: false,
      stripUnknown: false,
      convert: true,
    });
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.details[0].message,
        errors: error.details.reduce((result, detail) => {
          result[detail.path.join(".") || source] = detail.message;
          return result;
        }, {}),
      });
    }
    if (source === "query") req.validatedQuery = value;
    else req[source] = value;
    return next();
  };
