import mongoose from "mongoose";

import {
  OFFICIAL_LETTER_ALIGNMENTS,
  OFFICIAL_LETTER_BLOCK_TYPES,
  OFFICIAL_LETTER_LANGUAGES,
  OFFICIAL_LETTER_LIMITS,
  OFFICIAL_LETTER_STATUSES,
  OFFICIAL_LETTER_STATUS_VALUES,
} from "../../constants/official-letters/official-letter-constants.js";
import {
  getOfficialLetterPlainText,
  isValidOfficialLetterRichText,
} from "../../services/official-letters/official-letter-rich-text.js";

const recipientSchema = new mongoose.Schema({
  organization: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  name: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  title: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  position: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  organizationSuffix: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  personSuffix: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  attentionTo: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
}, { _id: false, strict: "throw" });

const recipientFieldFormattingSchema = new mongoose.Schema({
  alignment: { type: String, enum: OFFICIAL_LETTER_ALIGNMENTS, default: undefined },
  bold: { type: Boolean, default: undefined },
  italic: { type: Boolean, default: undefined },
  underline: { type: Boolean, default: undefined },
  fontSize: { type: Number, min: OFFICIAL_LETTER_LIMITS.FONT_SIZE_MIN, max: OFFICIAL_LETTER_LIMITS.FONT_SIZE_MAX, default: undefined },
  color: { type: String, match: /^#[0-9A-F]{6}$/i, default: undefined },
}, { _id: false, strict: "throw" });

const recipientFormattingSchema = new mongoose.Schema({
  organization: { type: recipientFieldFormattingSchema, default: undefined },
  organizationSuffix: { type: recipientFieldFormattingSchema, default: undefined },
  personIdentity: { type: recipientFieldFormattingSchema, default: undefined },
  // Legacy per-field formatting remains readable for existing drafts.
  title: { type: recipientFieldFormattingSchema, default: undefined },
  name: { type: recipientFieldFormattingSchema, default: undefined },
  position: { type: recipientFieldFormattingSchema, default: undefined },
  personSuffix: { type: recipientFieldFormattingSchema, default: undefined },
}, { _id: false, strict: "throw" });

const tableColumnSchema = new mongoose.Schema({
  key: { type: String, trim: true, maxlength: 80, required: true },
  title: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.CELL_TEXT, required: true },
  alignment: { type: String, enum: OFFICIAL_LETTER_ALIGNMENTS, default: "start" },
  width: { type: Number, min: 1, max: 100, default: undefined },
}, { _id: false, strict: "throw" });

const richTextRunSchema = new mongoose.Schema({
  text: { type: String, required: true },
  bold: { type: Boolean, default: undefined },
  italic: { type: Boolean, default: undefined },
  underline: { type: Boolean, default: undefined },
  fontSize: {
    type: Number,
    min: OFFICIAL_LETTER_LIMITS.FONT_SIZE_MIN,
    max: OFFICIAL_LETTER_LIMITS.FONT_SIZE_MAX,
    default: undefined,
  },
  color: { type: String, match: /^#[0-9A-F]{6}$/i, default: undefined },
}, { _id: false, strict: "throw" });

const contentBlockSchema = new mongoose.Schema({
  type: { type: String, enum: OFFICIAL_LETTER_BLOCK_TYPES, required: true },
  text: { type: String, default: undefined },
  runs: { type: [richTextRunSchema], default: undefined },
  alignment: { type: String, enum: OFFICIAL_LETTER_ALIGNMENTS, default: undefined },
  level: { type: Number, min: 1, max: 3, default: undefined },
  items: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  ordered: { type: Boolean, default: undefined },
  columns: { type: [tableColumnSchema], default: undefined },
  rows: { type: [[mongoose.Schema.Types.Mixed]], default: undefined },
  size: { type: String, enum: ["small", "medium", "large"], default: undefined },
}, { _id: false, strict: "throw" });

const issuanceClaimSchema = new mongoose.Schema({
  token: { type: String, required: true },
  claimedAt: { type: Date, required: true },
  claimedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  reservedLetterNumber: { type: String, default: undefined },
  sequenceYear: { type: Number, default: undefined },
  processingToken: { type: String, default: undefined },
  processingAt: { type: Date, default: undefined },
}, { _id: false, strict: "throw" });

const issuerSnapshotSchema = new mongoose.Schema({
  companyNameAr: { type: String, trim: true, maxlength: 120, default: "" },
  companyNameEn: { type: String, trim: true, maxlength: 120, default: "" },
  addressAr: { type: String, trim: true, maxlength: 300, default: "" },
  addressEn: { type: String, trim: true, maxlength: 300, default: "" },
  phone: { type: String, trim: true, maxlength: 40, default: "" },
  whatsapp: { type: String, trim: true, maxlength: 40, default: "" },
  email: { type: String, trim: true, maxlength: 160, default: "" },
  website: { type: String, trim: true, maxlength: 300, default: "" },
  commercialRegistrationNumber: { type: String, trim: true, maxlength: 80, default: "" },
  taxNumber: { type: String, trim: true, maxlength: 80, default: "" },
  hadLogo: { type: Boolean, default: false },
  hadStamp: { type: Boolean, default: false },
  hadSignature: { type: Boolean, default: false },
  hadQr: { type: Boolean, default: false },
}, { _id: false, strict: "throw" });

const finalDocumentSchema = new mongoose.Schema({
  storageName: { type: String, trim: true, required: true, select: false },
  originalName: { type: String, trim: true, maxlength: 180, required: true },
  mimeType: { type: String, enum: ["application/pdf"], required: true },
  size: { type: Number, min: 1, required: true },
  checksum: { type: String, match: /^[a-f\d]{64}$/i, required: true },
  generatedAt: { type: Date, required: true },
}, { _id: false, strict: "throw" });

const containsHtml = (value) => /<\/?[a-z][^>]*>/i.test(String(value || ""));
const validBoundedText = (value, max, { required = false } = {}) => {
  if (typeof value !== "string" || value.length > max || containsHtml(value)) return false;
  return !required || value.trim().length > 0;
};

const validContentBlocks = (blocks) => {
  if (!Array.isArray(blocks) || blocks.length > OFFICIAL_LETTER_LIMITS.BLOCKS) {
    return false;
  }

  let tableCount = 0;
  let aggregateTextLength = 0;
  for (const block of blocks) {
    if (block.type === "paragraph") {
      const value = block.runs?.length ? block.runs : block.text;
      if (!isValidOfficialLetterRichText(value, OFFICIAL_LETTER_LIMITS.PARAGRAPH_TEXT, { required: true })) return false;
      aggregateTextLength += getOfficialLetterPlainText(value).length;
    } else if (block.type === "heading") {
      const value = block.runs?.length ? block.runs : block.text;
      if (!isValidOfficialLetterRichText(value, OFFICIAL_LETTER_LIMITS.HEADING_TEXT, { required: true })) return false;
      aggregateTextLength += getOfficialLetterPlainText(value).length;
    } else if (block.type === "list") {
      if (!Array.isArray(block.items) || !block.items.length || block.items.length > OFFICIAL_LETTER_LIMITS.LIST_ITEMS) return false;
      if (block.items.some((item) => !isValidOfficialLetterRichText(item, OFFICIAL_LETTER_LIMITS.CELL_TEXT, { required: true }))) return false;
      aggregateTextLength += block.items.reduce((sum, item) => sum + getOfficialLetterPlainText(item).length, 0);
    } else if (block.type === "table") {
      tableCount += 1;
      if (tableCount > OFFICIAL_LETTER_LIMITS.TABLES) return false;
      if (!Array.isArray(block.columns) || !block.columns.length || block.columns.length > OFFICIAL_LETTER_LIMITS.TABLE_COLUMNS) return false;
      const keys = new Set();
      for (const column of block.columns) {
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(String(column.key || "")) || keys.has(column.key)) return false;
        if (!validBoundedText(column.title, OFFICIAL_LETTER_LIMITS.CELL_TEXT, { required: true })) return false;
        keys.add(column.key);
        aggregateTextLength += column.title.length;
      }
      if (!Array.isArray(block.rows) || block.rows.length > OFFICIAL_LETTER_LIMITS.TABLE_ROWS) return false;
      for (const row of block.rows) {
        if (!Array.isArray(row) || row.length !== block.columns.length) return false;
        if (row.some((cell) => !isValidOfficialLetterRichText(cell, OFFICIAL_LETTER_LIMITS.CELL_TEXT))) return false;
        aggregateTextLength += row.reduce((sum, cell) => sum + getOfficialLetterPlainText(cell).length, 0);
      }
    }
    if (aggregateTextLength > OFFICIAL_LETTER_LIMITS.AGGREGATE_TEXT) return false;
  }
  return true;
};

const officialLetterSchema = new mongoose.Schema({
  language: { type: String, enum: OFFICIAL_LETTER_LANGUAGES, required: true },
  letterDate: { type: Date, default: Date.now, index: true },
  recipient: {
    type: recipientSchema,
    default: () => ({}),
  },
  recipientFormatting: { type: recipientFormattingSchema, default: () => ({}) },
  subject: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.SUBJECT, required: true },
  subjectFormatting: { type: recipientFieldFormattingSchema, default: () => ({}) },
  signatoryName: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  signatoryNameFormatting: { type: recipientFieldFormattingSchema, default: () => ({}) },
  signatoryTitle: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.RECIPIENT_FIELD, default: "" },
  signatoryTitleFormatting: { type: recipientFieldFormattingSchema, default: () => ({}) },
  contentBlocks: {
    type: [contentBlockSchema],
    default: () => [],
    validate: {
      validator: validContentBlocks,
      message: "Official letter content blocks are invalid",
    },
  },
  notes: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.NOTES, default: "" },
  includeStamp: { type: Boolean, default: true },
  includeSignature: { type: Boolean, default: true },

  status: { type: String, enum: OFFICIAL_LETTER_STATUS_VALUES, default: OFFICIAL_LETTER_STATUSES.DRAFT, index: true },
  letterNumber: {
    type: String,
    default: undefined,
    required() { return this.status !== OFFICIAL_LETTER_STATUSES.DRAFT; },
  },
  issuedAt: {
    type: Date,
    default: null,
    required() { return this.status !== OFFICIAL_LETTER_STATUSES.DRAFT; },
  },
  issuedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
    required() { return this.status !== OFFICIAL_LETTER_STATUSES.DRAFT; },
  },
  issuerSnapshot: {
    type: issuerSnapshotSchema,
    default: undefined,
    required() { return this.status !== OFFICIAL_LETTER_STATUSES.DRAFT; },
  },
  finalDocument: {
    type: finalDocumentSchema,
    default: undefined,
    required() { return this.status !== OFFICIAL_LETTER_STATUSES.DRAFT; },
  },
  voidedAt: { type: Date, default: null },
  voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  voidReason: { type: String, trim: true, maxlength: OFFICIAL_LETTER_LIMITS.VOID_REASON, default: "" },
  archivedAt: { type: Date, default: null, index: true },
  archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  issuanceClaim: { type: issuanceClaimSchema, select: false, default: undefined },
}, { timestamps: true, strict: "throw" });

officialLetterSchema.index(
  { letterNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { letterNumber: { $type: "string" } },
  },
);
officialLetterSchema.index({ status: 1, archivedAt: 1, createdAt: -1 });

export default mongoose.model("OfficialLetter", officialLetterSchema);
