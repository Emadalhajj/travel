import crypto from "node:crypto";
import mongoose from "mongoose";

import OfficialLetter from "../../models/official-letters/official-letter-model.js";
import AppError from "../../utils/AppError.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { OFFICIAL_LETTER_STATUSES } from "../../constants/official-letters/official-letter-constants.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { getDocumentIssuerIdentityService } from "../document-branding-service.js";
import {
  buildOfficialLetterAuditSnapshot,
  claimOfficialLetterIssuance,
  serializeOfficialLetter,
} from "./official-letter-service.js";
import {
  OFFICIAL_LETTER_RENDER_MODES,
  renderOfficialLetterPdf,
} from "./official-letter-pdf-service.js";
import {
  removeOfficialLetterPdf,
  resolveOfficialLetterPdf,
  writeOfficialLetterPdfAtomic,
} from "./official-letter-storage-service.js";

const PROCESSING_LEASE_MS = 5 * 60 * 1000;
const snapshotText = (value, max) => String(value || "").trim().slice(0, max);

export const buildOfficialLetterIssuerSnapshot = ({ branding, letter }) => ({
  companyNameAr: snapshotText(branding.companyNameAr, 120),
  companyNameEn: snapshotText(branding.companyNameEn, 120),
  addressAr: snapshotText(branding.addressAr, 300),
  addressEn: snapshotText(branding.addressEn, 300),
  phone: snapshotText(branding.phone, 40),
  whatsapp: snapshotText(branding.whatsapp, 40),
  email: snapshotText(branding.email, 160),
  website: snapshotText(branding.website, 300),
  commercialRegistrationNumber: snapshotText(branding.commercialRegistrationNumber, 80),
  taxNumber: snapshotText(branding.taxNumber, 80),
  hadLogo: Boolean(branding.showLogo && branding.logoDataUrl),
  hadStamp: Boolean(letter.includeStamp !== false && branding.showStamp && branding.stampDataUrl),
  hadSignature: Boolean(letter.includeSignature !== false && branding.showSignature && branding.signatureDataUrl),
  hadQr: Boolean(branding.showQr && branding.qrValue),
});

const assertIssuerIdentity = ({ branding, language }) => {
  const name = language === "ar"
    ? branding.companyNameAr || branding.companyNameEn
    : branding.companyNameEn || branding.companyNameAr;
  if (!String(name || "").trim()) throw new AppError("OFFICIAL_LETTER_ISSUER_REQUIRED", 409, "documentBranding");
};

const defaultTransaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
};

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export const previewOfficialLetter = async ({ id, role, dependencies = {} }) => {
  if (![USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(role)) throw new AppError("FORBIDDEN", 403);
  const findLetter = dependencies.findLetter || ((filter) => OfficialLetter.findOne(filter).lean());
  const resolveIssuer = dependencies.resolveIssuer || getDocumentIssuerIdentityService;
  const render = dependencies.render || renderOfficialLetterPdf;
  const letter = await findLetter({ _id: id });
  if (!letter) throw new AppError("OFFICIAL_LETTER_NOT_FOUND", 404, "id");
  if (letter.status !== OFFICIAL_LETTER_STATUSES.DRAFT) {
    throw new AppError("OFFICIAL_LETTER_PREVIEW_NOT_ALLOWED", 409, "status");
  }
  const issuerIdentity = await resolveIssuer();
  return render({ letter, issuerIdentity, mode: OFFICIAL_LETTER_RENDER_MODES.PREVIEW });
};

const waitForConcurrentFinalization = async ({ id, findState, wait = sleep }) => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const current = await findState(id);
    if (current?.status === OFFICIAL_LETTER_STATUSES.ISSUED) return serializeOfficialLetter(current);
    if (!current?.issuanceClaim?.processingToken) return null;
    await wait(50);
  }
  throw new AppError("OFFICIAL_LETTER_ISSUANCE_IN_PROGRESS", 409, "status");
};

export const issueOfficialLetter = async ({
  id,
  userId,
  role,
  req = null,
  now = new Date(),
  dependencies = {},
}) => {
  if (role !== USER_ROLES.SUPER_ADMIN) throw new AppError("FORBIDDEN", 403);
  const claim = dependencies.claim || claimOfficialLetterIssuance;
  const findState = dependencies.findState || (async (letterId) => (
    OfficialLetter.findById(letterId).select("+issuanceClaim +finalDocument.storageName").lean()
  ));
  const acquireLease = dependencies.acquireLease || (({
    letterId, claimToken, processingToken, processingAt, staleBefore,
  }) => OfficialLetter.findOneAndUpdate(
    {
      _id: letterId,
      status: OFFICIAL_LETTER_STATUSES.DRAFT,
      "issuanceClaim.token": claimToken,
      "issuanceClaim.reservedLetterNumber": { $exists: true },
      $or: [
        { "issuanceClaim.processingToken": { $exists: false } },
        { "issuanceClaim.processingAt": { $lt: staleBefore } },
      ],
    },
    { $set: { "issuanceClaim.processingToken": processingToken, "issuanceClaim.processingAt": processingAt } },
    { new: true, runValidators: true },
  ).select("+issuanceClaim +finalDocument.storageName"));
  const releaseLease = dependencies.releaseLease || (({ letterId, processingToken }) => OfficialLetter.updateOne(
    { _id: letterId, "issuanceClaim.processingToken": processingToken },
    { $unset: { "issuanceClaim.processingToken": 1, "issuanceClaim.processingAt": 1 } },
  ));
  const resolveIssuer = dependencies.resolveIssuer || getDocumentIssuerIdentityService;
  const render = dependencies.render || renderOfficialLetterPdf;
  const store = dependencies.store || writeOfficialLetterPdfAtomic;
  const removeStored = dependencies.removeStored || removeOfficialLetterPdf;
  const withTransaction = dependencies.withTransaction || defaultTransaction;
  const finalize = dependencies.finalize || (({ letterId, claimToken, processingToken, actorId, letterNumber, issuedAt, issuerSnapshot, finalDocument, session }) => (
    OfficialLetter.findOneAndUpdate(
      {
        _id: letterId,
        status: OFFICIAL_LETTER_STATUSES.DRAFT,
        "issuanceClaim.token": claimToken,
        "issuanceClaim.processingToken": processingToken,
      },
      {
        $set: {
          status: OFFICIAL_LETTER_STATUSES.ISSUED,
          letterNumber,
          issuedAt,
          issuedBy: actorId,
          issuerSnapshot,
          finalDocument,
          updatedBy: actorId,
        },
        $unset: { issuanceClaim: 1 },
      },
      { new: true, runValidators: true, session },
    ).select("+finalDocument.storageName")
  ));
  const createAudit = dependencies.createAudit || createAuditLog;

  const claimResult = await claim({ id, userId, role, now, dependencies: dependencies.claimDependencies || {} });
  if (claimResult.alreadyIssued) return claimResult.letter;
  const processingToken = crypto.randomUUID();
  const claimedAt = new Date();
  const claimed = await acquireLease({
    letterId: id,
    claimToken: claimResult.issuance.token,
    processingToken,
    processingAt: claimedAt,
    staleBefore: new Date(claimedAt.getTime() - PROCESSING_LEASE_MS),
  });
  if (!claimed) {
    const concurrentResult = await waitForConcurrentFinalization({
      id,
      findState,
      wait: dependencies.wait,
    });
    if (concurrentResult) return concurrentResult;
    throw new AppError("OFFICIAL_LETTER_ISSUANCE_IN_PROGRESS", 409, "status");
  }

  const letterNumber = claimed.issuanceClaim.reservedLetterNumber;
  let storedDocument = null;
  try {
    const issuerIdentity = await resolveIssuer();
    assertIssuerIdentity({ branding: issuerIdentity, language: claimed.language });
    const issuerSnapshot = buildOfficialLetterIssuerSnapshot({ branding: issuerIdentity, letter: claimed });
    const plainClaimed = typeof claimed.toObject === "function"
      ? claimed.toObject({ virtuals: false, getters: false })
      : claimed;
    const pdf = await render({
      letter: { ...plainClaimed, letterNumber },
      issuerIdentity,
      mode: OFFICIAL_LETTER_RENDER_MODES.FINAL,
    });
    storedDocument = await store({
      buffer: pdf,
      letterId: claimed._id,
      letterNumber,
      generatedAt: now,
    });
    const issued = await withTransaction(async (session) => {
      const finalized = await finalize({
        letterId: id,
        claimToken: claimResult.issuance.token,
        processingToken,
        actorId: userId,
        letterNumber,
        issuedAt: now,
        issuerSnapshot,
        finalDocument: storedDocument,
        session,
      });
      if (!finalized) throw new AppError("OFFICIAL_LETTER_FINALIZATION_FAILED", 409, "status");
      await createAudit({
        req,
        action: AUDIT_ACTIONS.OFFICIAL_LETTER_ISSUED,
        entity: AUDIT_ENTITIES.OFFICIAL_LETTER,
        entityId: finalized._id,
        before: buildOfficialLetterAuditSnapshot(claimed),
        after: buildOfficialLetterAuditSnapshot(finalized),
        metadata: { module: "official_letters", checksum: storedDocument.checksum, size: storedDocument.size },
        session,
      });
      return finalized;
    });
    return serializeOfficialLetter(issued);
  } catch (error) {
    const latest = await findState(id).catch(() => null);
    if (latest?.status === OFFICIAL_LETTER_STATUSES.ISSUED) return serializeOfficialLetter(latest);
    // If the state cannot be re-read, preserve the deterministic artifact. An
    // orphan sweep/retry can reconcile it; deleting could destroy an issued PDF.
    if (latest && storedDocument?.storageName) {
      await removeStored({ storageName: storedDocument.storageName }).catch(() => undefined);
    }
    if (latest) await releaseLease({ letterId: id, processingToken }).catch(() => undefined);
    throw error;
  }
};

export const getOfficialLetterDownload = async ({ id, role, dependencies = {} }) => {
  if (![USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(role)) throw new AppError("FORBIDDEN", 403);
  const findLetter = dependencies.findLetter || (() => (
    OfficialLetter.findById(id).select("+finalDocument.storageName").lean()
  ));
  const resolveStored = dependencies.resolveStored || resolveOfficialLetterPdf;
  const letter = await findLetter({ _id: id });
  if (!letter) throw new AppError("OFFICIAL_LETTER_NOT_FOUND", 404, "id");
  if (![OFFICIAL_LETTER_STATUSES.ISSUED, OFFICIAL_LETTER_STATUSES.VOID].includes(letter.status) || !letter.finalDocument) {
    throw new AppError("OFFICIAL_LETTER_DOWNLOAD_NOT_ALLOWED", 409, "status");
  }
  const filePath = await resolveStored({ storageName: letter.finalDocument.storageName });
  return {
    filePath,
    downloadName: letter.finalDocument.originalName,
    mimeType: "application/pdf",
  };
};
