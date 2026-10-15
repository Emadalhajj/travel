import crypto from "node:crypto";
import mongoose from "mongoose";

import { Counter } from "../../models/counterModel.js";
import OfficialLetter from "../../models/official-letters/official-letter-model.js";
import AppError from "../../utils/AppError.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import {
  OFFICIAL_LETTER_BUSINESS_TIMEZONE,
  OFFICIAL_LETTER_NUMBER_PREFIX,
  OFFICIAL_LETTER_STATUSES,
} from "../../constants/official-letters/official-letter-constants.js";

export const OFFICIAL_LETTER_MUTABLE_FIELDS = Object.freeze([
  "language",
  "letterDate",
  "recipient",
  "recipientFormatting",
  "subject",
  "subjectFormatting",
  "signatoryName",
  "signatoryNameFormatting",
  "signatoryTitle",
  "signatoryTitleFormatting",
  "contentBlocks",
  "notes",
  "includeStamp",
  "includeSignature",
]);

const pickMutableFields = (data = {}) => Object.fromEntries(
  OFFICIAL_LETTER_MUTABLE_FIELDS
    .filter((field) => data[field] !== undefined)
    .map((field) => [field, data[field]]),
);

const toPlain = (value) => (
  typeof value?.toObject === "function"
    ? value.toObject({ virtuals: false, getters: false })
    : value || {}
);

export const serializeOfficialLetter = (letter) => {
  const source = toPlain(letter);
  return {
    id: source._id,
    language: source.language,
    letterDate: source.letterDate,
    recipient: source.recipient,
    recipientFormatting: source.recipientFormatting || {},
    subject: source.subject,
    subjectFormatting: source.subjectFormatting || {},
    signatoryName: source.signatoryName || "",
    signatoryNameFormatting: source.signatoryNameFormatting || {},
    signatoryTitle: source.signatoryTitle || "",
    signatoryTitleFormatting: source.signatoryTitleFormatting || {},
    contentBlocks: source.contentBlocks || [],
    notes: source.notes || "",
    includeStamp: source.includeStamp !== false,
    includeSignature: source.includeSignature !== false,
    status: source.status,
    letterNumber: source.letterNumber || null,
    issuedAt: source.issuedAt || null,
    issuedBy: source.issuedBy || null,
    issuerSnapshot: source.issuerSnapshot || null,
    finalDocument: source.finalDocument ? {
      originalName: source.finalDocument.originalName,
      mimeType: source.finalDocument.mimeType,
      size: source.finalDocument.size,
      checksum: source.finalDocument.checksum,
      generatedAt: source.finalDocument.generatedAt,
    } : null,
    voidedAt: source.voidedAt || null,
    voidedBy: source.voidedBy || null,
    voidReason: source.voidReason || "",
    archivedAt: source.archivedAt || null,
    archivedBy: source.archivedBy || null,
    createdBy: source.createdBy,
    updatedBy: source.updatedBy,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  };
};

const recipientSummary = (recipient = {}) => ({
  organization: String(recipient.organization || "").slice(0, 200),
  name: String(recipient.name || "").slice(0, 200),
  title: String(recipient.title || "").slice(0, 200),
  position: String(recipient.position || "").slice(0, 200),
  organizationSuffix: String(recipient.organizationSuffix || "").slice(0, 200),
  personSuffix: String(recipient.personSuffix || "").slice(0, 200),
  attentionTo: String(recipient.attentionTo || "").slice(0, 200),
});

export const buildOfficialLetterAuditSnapshot = (letter) => {
  const source = toPlain(letter);
  const blocks = source.contentBlocks || [];
  const contentFingerprint = crypto.createHash("sha256")
    .update(JSON.stringify(blocks))
    .digest("hex");
  return {
    letterNumber: source.letterNumber || null,
    status: source.status,
    language: source.language,
    letterDate: source.letterDate || null,
    recipient: recipientSummary(source.recipient),
    subject: String(source.subject || "").slice(0, 300),
    signatoryName: String(source.signatoryName || "").slice(0, 200),
    signatoryTitle: String(source.signatoryTitle || "").slice(0, 200),
    contentBlockCount: blocks.length,
    tableCount: blocks.filter((block) => block.type === "table").length,
    contentFingerprint,
    includeStamp: source.includeStamp !== false,
    includeSignature: source.includeSignature !== false,
    archivedAt: source.archivedAt || null,
    voidedAt: source.voidedAt || null,
    voidReason: String(source.voidReason || "").slice(0, 1000),
    issuedAt: source.issuedAt || null,
    issuedBy: source.issuedBy || null,
    issuer: source.issuerSnapshot ? {
      companyNameAr: source.issuerSnapshot.companyNameAr || "",
      companyNameEn: source.issuerSnapshot.companyNameEn || "",
      commercialRegistrationNumber: source.issuerSnapshot.commercialRegistrationNumber || "",
      taxNumber: source.issuerSnapshot.taxNumber || "",
    } : null,
    document: source.finalDocument ? {
      checksum: source.finalDocument.checksum,
      size: source.finalDocument.size,
      generatedAt: source.finalDocument.generatedAt,
    } : null,
  };
};

const auditLetter = ({ req, action, letter, before = null, createAudit }) => createAudit({
  req,
  action,
  entity: AUDIT_ENTITIES.OFFICIAL_LETTER,
  entityId: letter._id,
  before: before ? buildOfficialLetterAuditSnapshot(before) : null,
  after: buildOfficialLetterAuditSnapshot(letter),
  metadata: { module: "official_letters" },
});

const notFound = () => new AppError("OFFICIAL_LETTER_NOT_FOUND", 404, "id");
const immutable = () => new AppError("OFFICIAL_LETTER_IMMUTABLE", 409, "status");
const claimLocked = () => new AppError("OFFICIAL_LETTER_ISSUANCE_IN_PROGRESS", 409, "status");
const ensureMediaOverrideAllowed = ({ data = {}, role }) => {
  if (
    role !== USER_ROLES.SUPER_ADMIN &&
    (data.includeStamp === false || data.includeSignature === false)
  ) {
    throw new AppError("FORBIDDEN", 403);
  }
};

export const getOfficialLetterSequenceYear = (date = new Date()) => Number(
  new Intl.DateTimeFormat("en-US", {
    timeZone: OFFICIAL_LETTER_BUSINESS_TIMEZONE,
    year: "numeric",
  }).format(date),
);

export const formatOfficialLetterNumber = ({ year, sequence }) => {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new AppError("OFFICIAL_LETTER_SEQUENCE_YEAR_INVALID", 500);
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new AppError("OFFICIAL_LETTER_SEQUENCE_INVALID", 500);
  }
  return `${OFFICIAL_LETTER_NUMBER_PREFIX}-${year}-${String(sequence).padStart(6, "0")}`;
};

const ensureMutableDraft = (letter) => {
  if (!letter) throw notFound();
  if (letter.status !== OFFICIAL_LETTER_STATUSES.DRAFT) throw immutable();
  if (letter.issuanceClaim) throw claimLocked();
};

export const createOfficialLetterDraft = async ({
  data,
  userId,
  role,
  req = null,
  dependencies = {},
}) => {
  ensureMediaOverrideAllowed({ data, role });
  const persist = dependencies.createLetter || ((payload) => OfficialLetter.create(payload));
  const createAudit = dependencies.createAudit || createAuditLog;
  const letter = await persist({
    ...pickMutableFields(data),
    status: OFFICIAL_LETTER_STATUSES.DRAFT,
    createdBy: userId,
    updatedBy: userId,
  });
  await auditLetter({ req, action: AUDIT_ACTIONS.OFFICIAL_LETTER_DRAFT_CREATED, letter, createAudit });
  return serializeOfficialLetter(letter);
};

export const updateOfficialLetterDraft = async ({
  id,
  data,
  userId,
  role,
  req = null,
  dependencies = {},
}) => {
  ensureMediaOverrideAllowed({ data, role });
  const findLetter = dependencies.findLetter || ((filter) => OfficialLetter.findOne(filter).select("+issuanceClaim").lean());
  const persist = dependencies.updateLetter || ((filter, update, options) => OfficialLetter.findOneAndUpdate(filter, update, options));
  const createAudit = dependencies.createAudit || createAuditLog;
  const before = await findLetter({ _id: id });
  ensureMutableDraft(before);
  const letter = await persist(
    { _id: id, status: OFFICIAL_LETTER_STATUSES.DRAFT, issuanceClaim: { $exists: false } },
    { $set: { ...pickMutableFields(data), updatedBy: userId } },
    { new: true, runValidators: true },
  );
  if (!letter) throw claimLocked();
  await auditLetter({ req, action: AUDIT_ACTIONS.OFFICIAL_LETTER_DRAFT_UPDATED, letter, before, createAudit });
  return serializeOfficialLetter(letter);
};

export const deleteOfficialLetterDraft = async ({
  id,
  req = null,
  dependencies = {},
}) => {
  const findLetter = dependencies.findLetter || ((filter) => OfficialLetter.findOne(filter).select("+issuanceClaim").lean());
  const persist = dependencies.deleteLetter || ((filter) => OfficialLetter.findOneAndDelete(filter));
  const createAudit = dependencies.createAudit || createAuditLog;
  const before = await findLetter({ _id: id });
  ensureMutableDraft(before);
  const deleted = await persist({ _id: id, status: OFFICIAL_LETTER_STATUSES.DRAFT, issuanceClaim: { $exists: false } });
  if (!deleted) throw claimLocked();
  await auditLetter({ req, action: AUDIT_ACTIONS.OFFICIAL_LETTER_DRAFT_DELETED, letter: deleted, before, createAudit });
  return { id: deleted._id, deleted: true };
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const listOfficialLetters = async ({ query = {}, dependencies = {} }) => {
  const LetterModel = dependencies.LetterModel || OfficialLetter;
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 20);
  const filter = {};
  if (query.status) filter.status = query.status;
  if (query.language) filter.language = query.language;
  if (query.archived !== undefined) filter.archivedAt = query.archived ? { $ne: null } : null;
  if (query.dateFrom || query.dateTo) {
    filter.letterDate = {
      ...(query.dateFrom ? { $gte: new Date(query.dateFrom) } : {}),
      ...(query.dateTo ? { $lte: new Date(query.dateTo) } : {}),
    };
  }
  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search), "i");
    filter.$or = [
      { letterNumber: regex },
      { subject: regex },
      { "recipient.organization": regex },
      { "recipient.name": regex },
    ];
  }
  const sortField = String(query.sort || "-createdAt");
  const sort = { [sortField.replace(/^-/, "")]: sortField.startsWith("-") ? -1 : 1 };
  const [rows, total] = await Promise.all([
    LetterModel.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    LetterModel.countDocuments(filter),
  ]);
  return {
    items: rows.map(serializeOfficialLetter),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
};

export const getOfficialLetter = async ({ id, dependencies = {} }) => {
  const findLetter = dependencies.findLetter || ((filter) => OfficialLetter.findOne(filter).lean());
  const letter = await findLetter({ _id: id });
  if (!letter) throw notFound();
  return serializeOfficialLetter(letter);
};

const setArchiveState = async ({ id, userId, role, archived, req, dependencies = {} }) => {
  if (role !== USER_ROLES.SUPER_ADMIN) throw new AppError("FORBIDDEN", 403);
  const findLetter = dependencies.findLetter || ((filter) => OfficialLetter.findOne(filter).lean());
  const persist = dependencies.updateLetter || ((filter, update, options) => OfficialLetter.findOneAndUpdate(filter, update, options));
  const createAudit = dependencies.createAudit || createAuditLog;
  const before = await findLetter({ _id: id });
  if (!before) throw notFound();
  if (![OFFICIAL_LETTER_STATUSES.ISSUED, OFFICIAL_LETTER_STATUSES.VOID].includes(before.status)) {
    throw new AppError("OFFICIAL_LETTER_ARCHIVE_NOT_ALLOWED", 409, "status");
  }
  const letter = await persist(
    { _id: id, status: { $in: [OFFICIAL_LETTER_STATUSES.ISSUED, OFFICIAL_LETTER_STATUSES.VOID] } },
    { $set: { archivedAt: archived ? new Date() : null, archivedBy: archived ? userId : null, updatedBy: userId } },
    { new: true, runValidators: true },
  );
  if (!letter) throw notFound();
  await auditLetter({
    req,
    action: archived ? AUDIT_ACTIONS.OFFICIAL_LETTER_ARCHIVED : AUDIT_ACTIONS.OFFICIAL_LETTER_UNARCHIVED,
    letter,
    before,
    createAudit,
  });
  return serializeOfficialLetter(letter);
};

export const archiveOfficialLetter = (args) => setArchiveState({ ...args, archived: true });
export const unarchiveOfficialLetter = (args) => setArchiveState({ ...args, archived: false });

export const voidOfficialLetter = async ({
  id,
  voidReason,
  userId,
  role,
  req = null,
  dependencies = {},
}) => {
  if (role !== USER_ROLES.SUPER_ADMIN) throw new AppError("FORBIDDEN", 403);
  const findLetter = dependencies.findLetter || ((filter) => OfficialLetter.findOne(filter).lean());
  const persist = dependencies.updateLetter || ((filter, update, options) => OfficialLetter.findOneAndUpdate(filter, update, options));
  const createAudit = dependencies.createAudit || createAuditLog;
  const before = await findLetter({ _id: id });
  if (!before) throw notFound();
  if (before.status !== OFFICIAL_LETTER_STATUSES.ISSUED) {
    throw new AppError("OFFICIAL_LETTER_VOID_NOT_ALLOWED", 409, "status");
  }
  const letter = await persist(
    { _id: id, status: OFFICIAL_LETTER_STATUSES.ISSUED },
    { $set: {
      status: OFFICIAL_LETTER_STATUSES.VOID,
      voidedAt: new Date(),
      voidedBy: userId,
      voidReason,
      updatedBy: userId,
    } },
    { new: true, runValidators: true },
  );
  if (!letter) throw new AppError("OFFICIAL_LETTER_VOID_NOT_ALLOWED", 409, "status");
  await auditLetter({ req, action: AUDIT_ACTIONS.OFFICIAL_LETTER_VOIDED, letter, before, createAudit });
  return serializeOfficialLetter(letter);
};

const defaultWithTransaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
};

const internalClaimResult = (letter) => ({
  letter: serializeOfficialLetter(letter),
  issuance: {
    token: letter.issuanceClaim.token,
    claimedAt: letter.issuanceClaim.claimedAt,
    claimedBy: letter.issuanceClaim.claimedBy,
    reservedLetterNumber: letter.issuanceClaim.reservedLetterNumber,
    sequenceYear: letter.issuanceClaim.sequenceYear,
  },
});

export const claimOfficialLetterIssuance = async ({
  id,
  userId,
  role,
  now = new Date(),
  dependencies = {},
}) => {
  if (role !== USER_ROLES.SUPER_ADMIN) throw new AppError("FORBIDDEN", 403);
  const withTransaction = dependencies.withTransaction || defaultWithTransaction;
  const findLetter = dependencies.findLetter || (async ({ id: letterId, session }) => (
    OfficialLetter.findById(letterId).select("+issuanceClaim").session(session)
  ));
  const claimDraft = dependencies.claimDraft || (({ id: letterId, token, claimedAt, actorId, session }) => (
    OfficialLetter.findOneAndUpdate(
      { _id: letterId, status: OFFICIAL_LETTER_STATUSES.DRAFT, issuanceClaim: { $exists: false } },
      { $set: { issuanceClaim: { token, claimedAt, claimedBy: actorId }, updatedBy: actorId } },
      { new: true, session, runValidators: true },
    ).select("+issuanceClaim")
  ));
  const allocateSequence = dependencies.allocateSequence || (({ namespace, session }) => (
    Counter.findOneAndUpdate(
      { name: namespace },
      { $inc: { seq: 1 } },
      { new: true, upsert: true, session, setDefaultsOnInsert: true },
    )
  ));
  const reserveNumber = dependencies.reserveNumber || (({ id: letterId, token, letterNumber, year, actorId, session }) => (
    OfficialLetter.findOneAndUpdate(
      { _id: letterId, "issuanceClaim.token": token, "issuanceClaim.reservedLetterNumber": { $exists: false } },
      { $set: {
        "issuanceClaim.reservedLetterNumber": letterNumber,
        "issuanceClaim.sequenceYear": year,
        updatedBy: actorId,
      } },
      { new: true, session, runValidators: true },
    ).select("+issuanceClaim")
  ));

  return withTransaction(async (session) => {
    let letter = await findLetter({ id, session });
    if (!letter) throw notFound();
    if (letter.status === OFFICIAL_LETTER_STATUSES.ISSUED && letter.letterNumber) {
      return { letter: serializeOfficialLetter(letter), issuance: null, alreadyIssued: true };
    }
    if (letter.status !== OFFICIAL_LETTER_STATUSES.DRAFT) throw immutable();
    if (letter.issuanceClaim?.reservedLetterNumber) return internalClaimResult(letter);

    const token = letter.issuanceClaim?.token || crypto.randomUUID();
    if (!letter.issuanceClaim) {
      letter = await claimDraft({ id, token, claimedAt: now, actorId: userId, session });
      if (!letter) {
        letter = await findLetter({ id, session });
        if (letter?.issuanceClaim?.reservedLetterNumber) return internalClaimResult(letter);
        if (!letter?.issuanceClaim) throw claimLocked();
      }
    }

    const claimToken = letter.issuanceClaim.token;
    const year = getOfficialLetterSequenceYear(now);
    const counter = await allocateSequence({ namespace: `official-letter:${year}`, session });
    const letterNumber = formatOfficialLetterNumber({ year, sequence: counter.seq });
    const reserved = await reserveNumber({
      id,
      token: claimToken,
      letterNumber,
      year,
      actorId: userId,
      session,
    });
    if (!reserved) {
      const winner = await findLetter({ id, session });
      if (winner?.issuanceClaim?.reservedLetterNumber) return internalClaimResult(winner);
      throw claimLocked();
    }
    return internalClaimResult(reserved);
  });
};
