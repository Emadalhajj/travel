import mongoose from "mongoose";
import LegalDocument from "../models/legal-document-model.js";
import AppError from "../utils/AppError.js";
import { createAuditLog } from "./audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../constants/audit/audit-entities.js";

const plain = (value) => value?.toObject ? value.toObject() : value;
const publicProjection = "sectionCode documentType titleAr titleEn contentAr contentEn version effectiveFrom effectiveUntil";

const assertDates = (data) => {
  if (data.effectiveUntil && new Date(data.effectiveUntil) <= new Date(data.effectiveFrom)) {
    throw new AppError("LEGAL_DOCUMENT_DATE_RANGE_INVALID", 400, "effectiveUntil");
  }
};

const assertNoEffectiveOverlap = async ({ data, excludeId = null, model = LegalDocument }) => {
  if (data.isActive === false) return;
  const from = new Date(data.effectiveFrom);
  const until = data.effectiveUntil ? new Date(data.effectiveUntil) : null;
  const filter = {
    sectionCode: data.sectionCode, documentType: data.documentType,
    isActive: true, isDeleted: { $ne: true },
    effectiveFrom: { $lt: until || new Date("9999-12-31T23:59:59.999Z") },
    $or: [{ effectiveUntil: null }, { effectiveUntil: { $gt: from } }],
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  };
  if (await model.exists(filter)) throw new AppError("LEGAL_DOCUMENT_EFFECTIVE_OVERLAP", 409, "effectiveFrom");
};

export const getEffectiveLegalDocuments = async ({ sectionCode, at = new Date(), model = LegalDocument } = {}) => {
  const items = await model.find({ sectionCode, isActive: true, isDeleted: { $ne: true },
    effectiveFrom: { $lte: at }, $or: [{ effectiveUntil: null }, { effectiveUntil: { $gt: at } }],
  }).select(publicProjection).sort({ documentType: 1, effectiveFrom: -1 }).lean();
  return [...new Map(items.map((item) => [item.documentType, item])).values()];
};

export const listLegalDocuments = async ({ sectionCode, documentType, isActive, page = 1, limit = 20 } = {}) => {
  const boundedLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const currentPage = Math.max(1, Number(page) || 1);
  const filter = { isDeleted: { $ne: true } };
  if (sectionCode) filter.sectionCode = sectionCode;
  if (documentType) filter.documentType = documentType;
  if (isActive !== undefined && isActive !== "") filter.isActive = String(isActive) === "true";
  const [items, total] = await Promise.all([
    LegalDocument.find(filter).sort({ sectionCode: 1, documentType: 1, effectiveFrom: -1 }).skip((currentPage - 1) * boundedLimit).limit(boundedLimit).lean(),
    LegalDocument.countDocuments(filter),
  ]);
  return { items, pagination: { page: currentPage, limit: boundedLimit, total, pages: Math.ceil(total / boundedLimit) } };
};

export const createLegalDocument = async ({ data, userId, req, model = LegalDocument, audit = createAuditLog }) => {
  assertDates(data); await assertNoEffectiveOverlap({ data, model });
  const created = await model.create({ ...data, createdBy: userId, updatedBy: userId });
  await audit({ req, action: AUDIT_ACTIONS.CREATE, entity: AUDIT_ENTITIES.LEGAL_DOCUMENT, entityId: created._id, after: plain(created) });
  return created;
};

export const updateLegalDocument = async ({ id, data, userId, req, model = LegalDocument, audit = createAuditLog }) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const current = await model.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!current) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  const merged = { ...plain(current), ...data }; assertDates(merged);
  await assertNoEffectiveOverlap({ data: merged, excludeId: id, model });
  const before = plain(current); Object.assign(current, data, { updatedBy: userId }); await current.save();
  await audit({ req, action: AUDIT_ACTIONS.UPDATE, entity: AUDIT_ENTITIES.LEGAL_DOCUMENT, entityId: current._id, before, after: plain(current) });
  return current;
};

export const deleteLegalDocument = async ({ id, userId, req }) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const current = await LegalDocument.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!current) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  const before = plain(current); Object.assign(current, { isDeleted: true, isActive: false, deletedAt: new Date(), deletedBy: userId, updatedBy: userId }); await current.save();
  await createAuditLog({ req, action: AUDIT_ACTIONS.DELETE, entity: AUDIT_ENTITIES.LEGAL_DOCUMENT, entityId: current._id, before, after: plain(current) });
};

