import mongoose from "mongoose";
import LegalDocument from "../models/legal-document-model.js";
import AppError from "../utils/AppError.js";
import { createAuditLog } from "./audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../constants/audit/audit-entities.js";
import { getCancellationPolicy } from "./cancellation-policy-admin-service.js";
import { CANCELLATION_POLICY_ANCHORS, CANCELLATION_POLICY_SERVICE_VALUES } from "../constants/cancellation/cancellation-policy-constants.js";
import { Counter } from "../models/counterModel.js";

const NOTICE_TYPES = new Set(["CANCELLATION_NOTICE", "REFUND_NOTICE"]);
const PUBLICATION_STATUS = Object.freeze({
  DRAFT: "DRAFT",
  PUBLISHED: "PUBLISHED",
  LEGACY_REVIEW: "LEGACY_REVIEW",
});
const plain = (value) => (value?.toObject ? value.toObject() : value);
const publicProjection = "sectionCode documentType titleAr titleEn contentAr contentEn version effectiveFrom effectiveUntil";
const isNotice = (documentType) => NOTICE_TYPES.has(String(documentType || "").toUpperCase());
const policyId = (policy) => String(policy?._id || policy?.id || "");
const isDuplicateKeyError = (error) => Number(error?.code) === 11000;
const isDraft = (document) => document?.publicationStatus === PUBLICATION_STATUS.DRAFT;
const publicationScopeName = ({ sectionCode, documentType }) => `legal-document-publication:${sectionCode}:${documentType}`;
const withSession = (query, session) => session && typeof query?.session === "function" ? query.session(session) : query;
const isRetryableTransactionError = (error) => isDuplicateKeyError(error) ||
  Number(error?.code) === 112 ||
  error?.codeName === "WriteConflict" ||
  error?.hasErrorLabel?.("TransientTransactionError");

const defaultWithTransaction = async ({ model, work }) => {
  const startSession = model.db?.startSession?.bind(model.db) || mongoose.startSession.bind(mongoose);
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const session = await startSession();
    try {
      let result;
      await session.withTransaction(async () => { result = await work(session); });
      return result;
    } catch (error) {
      lastError = error;
      if (!isRetryableTransactionError(error) || attempt === 2) break;
    } finally {
      await session.endSession();
    }
  }
  if (isRetryableTransactionError(lastError)) {
    throw new AppError("LEGAL_DOCUMENT_EFFECTIVE_OVERLAP", 409, "effectiveFrom");
  }
  throw lastError;
};

const localizedService = (serviceType, isArabic) => {
  const labels = {
    ACCOMMODATION: ["الإقامة", "Accommodation"], TRIP: ["الرحلة", "Trip"],
    ZIYARAT: ["الزيارة", "Ziyarat"], VISA: ["التأشيرة", "Visa"],
    EXTRA_SERVICE: ["الخدمة الإضافية", "Extra service"],
  };
  const key = String(serviceType || "").toUpperCase();
  if (!CANCELLATION_POLICY_SERVICE_VALUES.includes(key)) return isArabic ? "الخدمة المتعاقد عليها" : "the booked service";
  return labels[key]?.[isArabic ? 0 : 1] || (isArabic ? "الخدمة المتعاقد عليها" : "the booked service");
};

const localizedFulfillmentStep = (step, isArabic) => {
  const labels = {
    CHECK_IN: ["موعد تسجيل الدخول", "check-in"], DEPARTURE_AT: ["موعد المغادرة", "departure time"],
    VISA_ISSUED: ["إصدار التأشيرة", "visa issuance"], SERVICE_START: ["بدء الخدمة", "service start"],
  };
  const key = String(step || "").toUpperCase();
  if (!CANCELLATION_POLICY_ANCHORS.includes(key)) return isArabic ? "مرحلة تنفيذ الخدمة" : "the service fulfillment stage";
  return labels[key]?.[isArabic ? 0 : 1] || (isArabic ? "مرحلة تنفيذ الخدمة" : "the service fulfillment stage");
};

const localizedCountry = (countryCode, isArabic) => {
  const code = String(countryCode || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  try { return new Intl.DisplayNames([isArabic ? "ar" : "en"], { type: "region" }).of(code) || ""; } catch { return ""; }
};

const localizedScope = (policy, isArabic) => {
  const country = localizedCountry(policy.countryCode, isArabic);
  if (policy.productId || policy.supplierId) return isArabic ? "الخدمة أو المنتج المحدد في الحجز" : "the service or product selected in the booking";
  if (country) return isArabic ? `الخدمات المقدمة في ${country}` : `services provided in ${country}`;
  return isArabic ? "الخدمات المشمولة بهذا الحجز" : "services included in this booking";
};

const assertDates = (data) => {
  if (data.effectiveUntil && new Date(data.effectiveUntil) <= new Date(data.effectiveFrom)) {
    throw new AppError("LEGAL_DOCUMENT_DATE_RANGE_INVALID", 400, "effectiveUntil");
  }
};

const assertNoEffectiveOverlap = async ({ data, excludeId = null, excludeIds = [], model = LegalDocument, session = null }) => {
  if (data.publicationStatus !== PUBLICATION_STATUS.PUBLISHED || data.isActive === false) return;
  const from = new Date(data.effectiveFrom);
  const until = data.effectiveUntil ? new Date(data.effectiveUntil) : null;
  const filter = {
    sectionCode: data.sectionCode, documentType: data.documentType,
    publicationStatus: PUBLICATION_STATUS.PUBLISHED, isActive: true, isDeleted: { $ne: true },
    effectiveFrom: { $lt: until || new Date("9999-12-31T23:59:59.999Z") },
    $or: [{ effectiveUntil: null }, { effectiveUntil: { $gt: from } }],
    ...([excludeId, ...excludeIds].filter(Boolean).length
      ? { _id: { $nin: [excludeId, ...excludeIds].filter(Boolean) } }
      : {}),
  };
  if (await withSession(model.exists(filter), session)) throw new AppError("LEGAL_DOCUMENT_EFFECTIVE_OVERLAP", 409, "effectiveFrom");
};

const localizedRefundRule = (rule, isArabic) => {
  if (!rule) return "";
  if (rule.refundType === "ONE_NIGHT_PENALTY") return isArabic ? "يُطبّق خصم ليلة واحدة" : "a one-night penalty applies";
  if (rule.refundType === "LESS_EXTERNAL_FEES") return isArabic ? "يُرد المبلغ بعد خصم الرسوم الخارجية غير القابلة للاسترداد" : "the amount is refunded after non-refundable external fees are deducted";
  const amount = isArabic ? `استرداد بنسبة ${rule.refundValue ?? 0}%` : `${rule.refundValue ?? 0}% refund`;
  return rule.deductVerifiedExternalFees
    ? (isArabic ? `${amount} بعد خصم الرسوم الخارجية المثبتة` : `${amount} after verified external fees are deducted`)
    : amount;
};

const localizedPolicyRules = (policy, isArabic) => {
  const windows = (policy.windows || []).map((rule) =>
    isArabic
      ? `- عند الإلغاء قبل الخدمة بـ ${rule.minimumHoursBefore} ساعة أو أكثر: ${localizedRefundRule(rule, true)}.`
      : `- When cancelled ${rule.minimumHoursBefore} hours or more before service: ${localizedRefundRule(rule, false)}.`,
  );
  const additional = [
    policy.noShow && (isArabic ? `- عدم الحضور: ${localizedRefundRule(policy.noShow, true)}.` : `- No-show: ${localizedRefundRule(policy.noShow, false)}.`),
    policy.fulfillmentStarted && (isArabic ? `- بعد بدء التنفيذ: ${localizedRefundRule(policy.fulfillmentStarted, true)}.` : `- After fulfillment starts: ${localizedRefundRule(policy.fulfillmentStarted, false)}.`),
    policy.beforeFulfillmentStep && (isArabic ? `- قبل ${localizedFulfillmentStep(policy.beforeFulfillmentStep.step, true)}: ${localizedRefundRule(policy.beforeFulfillmentStep, true)}.` : `- Before ${localizedFulfillmentStep(policy.beforeFulfillmentStep.step, false)}: ${localizedRefundRule(policy.beforeFulfillmentStep, false)}.`),
    policy.atOrAfterFulfillmentStep && (isArabic ? `- عند أو بعد ${localizedFulfillmentStep(policy.atOrAfterFulfillmentStep.step, true)}: ${localizedRefundRule(policy.atOrAfterFulfillmentStep, true)}.` : `- At or after ${localizedFulfillmentStep(policy.atOrAfterFulfillmentStep.step, false)}: ${localizedRefundRule(policy.atOrAfterFulfillmentStep, false)}.`),
  ].filter(Boolean);
  return [...windows, ...additional].join("\n");
};

export const buildLegalNoticeFromCancellationPolicy = ({ documentType, policy, legalClausesAr = "", legalClausesEn = "" }) => {
  const cancellation = documentType === "CANCELLATION_NOTICE";
  const headingAr = cancellation ? "إشعار الإلغاء" : "إشعار الاسترداد";
  const headingEn = cancellation ? "Cancellation Notice" : "Refund Notice";
  const serviceAr = localizedService(policy.serviceType, true);
  const serviceEn = localizedService(policy.serviceType, false);
  const clausesAr = String(legalClausesAr || "").trim();
  const clausesEn = String(legalClausesEn || "").trim();
  return {
    titleAr: `${headingAr} لخدمة ${serviceAr}`,
    titleEn: `${headingEn} for ${serviceEn}`,
    contentAr: [`يوضح هذا الإشعار قواعد الإلغاء والاسترداد المطبقة على خدمة ${serviceAr}.`, `نطاق التطبيق: ${localizedScope(policy, true)}.`, localizedPolicyRules(policy, true), clausesAr].filter(Boolean).join("\n\n"),
    contentEn: [`This notice explains the cancellation and refund rules that apply to ${serviceEn}.`, `Scope: ${localizedScope(policy, false)}.`, localizedPolicyRules(policy, false), clausesEn].filter(Boolean).join("\n\n"),
  };
};

const policySnapshot = (policy) => ({
  policyId: policyId(policy), code: policy.code, version: policy.version,
  nameAr: policy.nameAr, nameEn: policy.nameEn, sectionCode: policy.sectionCode,
  serviceType: policy.serviceType, countryCode: policy.countryCode || "",
  supplierId: policy.supplierId || null, productId: policy.productId || null,
  effectiveFrom: policy.effectiveFrom, effectiveTo: policy.effectiveTo || null,
  anchor: policy.anchor, timezone: policy.timezone, windows: policy.windows || [],
  noShow: policy.noShow, fulfillmentStarted: policy.fulfillmentStarted,
  beforeFulfillmentStep: policy.beforeFulfillmentStep,
  atOrAfterFulfillmentStep: policy.atOrAfterFulfillmentStep,
  deductions: policy.deductions, supplierCancellation: policy.supplierCancellation,
});

export const prepareLegalDocumentData = async ({ data, policyResolver = getCancellationPolicy } = {}) => {
  if (!isNotice(data.documentType)) return data;
  const selectedPolicyId = String(data.cancellationPolicyId || data.cancellationPolicy || "").trim();
  if (!selectedPolicyId) throw new AppError("LEGAL_DOCUMENT_POLICY_REQUIRED", 400, "cancellationPolicyId");
  const policy = await policyResolver(selectedPolicyId);
  if (policy.sectionCode !== data.sectionCode) throw new AppError("LEGAL_DOCUMENT_POLICY_SECTION_MISMATCH", 400, "cancellationPolicyId");
  const documentEffectiveFrom = new Date(data.effectiveFrom);
  const policyAvailableForDocument = policy.isActive !== false && policy.isDeleted !== true &&
    new Date(policy.effectiveFrom) <= documentEffectiveFrom &&
    (!policy.effectiveTo || new Date(policy.effectiveTo) > documentEffectiveFrom);
  if (!policyAvailableForDocument) throw new AppError("LEGAL_DOCUMENT_POLICY_UNAVAILABLE", 409, "cancellationPolicyId");
  const content = buildLegalNoticeFromCancellationPolicy({
    documentType: data.documentType,
    policy,
    legalClausesAr: data.legalClausesAr,
    legalClausesEn: data.legalClausesEn,
  });
  const { cancellationPolicyId, ...rest } = data;
  return {
    ...rest,
    ...content,
    cancellationPolicy: policyId(policy),
    cancellationPolicySnapshot: policySnapshot(policy),
  };
};

const assertDraftIsMutable = (current) => {
  if (!isDraft(current)) {
    throw new AppError("LEGAL_DOCUMENT_PUBLISHED_VERSION_IMMUTABLE", 409, "version");
  }
};

const assertPublicationComplete = (document) => {
  const requiredFields = ["sectionCode", "documentType", "titleAr", "titleEn", "contentAr", "contentEn", "effectiveFrom"];
  const missing = requiredFields.find((field) => !String(document?.[field] ?? "").trim());
  if (missing || document?.isActive === false) {
    throw new AppError("LEGAL_DOCUMENT_POLICY_UNAVAILABLE", 409, missing || "isActive");
  }
};

export const getEffectiveLegalDocuments = async ({ sectionCode, at = new Date(), model = LegalDocument } = {}) => {
  const items = await model.find({ sectionCode, publicationStatus: PUBLICATION_STATUS.PUBLISHED, isActive: true, isDeleted: { $ne: true },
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

export const getLegalDocument = async ({ id, model = LegalDocument } = {}) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const document = await model.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
  if (!document) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  return document;
};

const nextLegalDocumentVersion = async ({ sectionCode, documentType, model }) => {
  const versions = await model.find({ sectionCode, documentType }).select("version").lean();
  const latest = versions.reduce((maximum, { version }) => {
    const match = String(version || "").match(/(\d+)\s*$/);
    return Math.max(maximum, Number(match?.[1]) || 0);
  }, 0);
  return `v${latest + 1}`;
};

const createWithGeneratedVersion = async ({ data, userId, model }) => {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const version = await nextLegalDocumentVersion({ sectionCode: data.sectionCode, documentType: data.documentType, model });
    try { return await model.create({ ...data, version, createdBy: userId, updatedBy: userId }); }
    catch (error) { if (!isDuplicateKeyError(error) || attempt === 3) throw error; }
  }
  throw new Error("Unreachable legal version allocation state");
};

export const createLegalDocument = async ({ data, userId, req, model = LegalDocument, audit = createAuditLog, policyResolver = getCancellationPolicy }) => {
  const { version: _ignoredVersion, publicationStatus: _ignoredPublicationStatus, publishedAt: _ignoredPublishedAt, ...input } = data;
  const prepared = await prepareLegalDocumentData({ data: input, policyResolver });
  const draft = { ...prepared, publicationStatus: PUBLICATION_STATUS.DRAFT, publishedAt: null };
  assertDates(draft); await assertNoEffectiveOverlap({ data: draft, model });
  const created = await createWithGeneratedVersion({ data: draft, userId, model });
  await audit({ req, action: AUDIT_ACTIONS.CREATE, entity: AUDIT_ENTITIES.LEGAL_DOCUMENT, entityId: created._id, after: plain(created) });
  return created;
};

export const updateLegalDocument = async ({ id, data, userId, req, model = LegalDocument, audit = createAuditLog, policyResolver = getCancellationPolicy }) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const current = await model.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!current) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  assertDraftIsMutable(current);
  const { version: _ignoredVersion, publicationStatus: _ignoredPublicationStatus, publishedAt: _ignoredPublishedAt, ...input } = data;
  const prepared = await prepareLegalDocumentData({ data: { ...plain(current), ...input }, policyResolver });
  const merged = { ...plain(current), ...prepared, publicationStatus: PUBLICATION_STATUS.DRAFT, publishedAt: null }; assertDates(merged);
  await assertNoEffectiveOverlap({ data: merged, excludeId: id, model });
  const before = plain(current); Object.assign(current, prepared, { updatedBy: userId }); await current.save();
  await audit({ req, action: AUDIT_ACTIONS.UPDATE, entity: AUDIT_ENTITIES.LEGAL_DOCUMENT, entityId: current._id, before, after: plain(current) });
  return current;
};

export const createLegalDocumentVersion = async ({ id, data, userId, req, model = LegalDocument, audit = createAuditLog, policyResolver = getCancellationPolicy }) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const current = await model.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!current) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  const { version: _ignoredVersion, ...input } = data;
  if (input.sectionCode !== current.sectionCode || input.documentType !== current.documentType) throw new AppError("LEGAL_DOCUMENT_VERSION_SCOPE_IMMUTABLE", 400, "documentType");
  const next = await prepareLegalDocumentData({ data: input, policyResolver });
  assertDates(next);
  const nextFrom = new Date(next.effectiveFrom);
  if (Number.isNaN(nextFrom.getTime()) || nextFrom <= new Date(current.effectiveFrom)) throw new AppError("LEGAL_DOCUMENT_VERSION_DATE_INVALID", 400, "effectiveFrom");
  return createLegalDocument({ data: next, userId, req, model, audit, policyResolver });
};

export const publishLegalDocument = async ({
  id,
  userId,
  req,
  model = LegalDocument,
  counterModel = Counter,
  audit = createAuditLog,
  policyResolver = getCancellationPolicy,
  withTransaction = defaultWithTransaction,
}) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const initial = await model.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!initial) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  if (initial.publicationStatus === PUBLICATION_STATUS.PUBLISHED) return { ...plain(initial), reused: true };
  assertDraftIsMutable(initial);
  const scope = { sectionCode: initial.sectionCode, documentType: initial.documentType };

  const result = await withTransaction({
    model,
    work: async (session) => {
      await counterModel.findOneAndUpdate(
        { name: publicationScopeName(scope) },
        { $inc: { seq: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true, session },
      );

      const current = await withSession(model.findOne({ _id: id, isDeleted: { $ne: true } }), session);
      if (!current) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
      if (current.publicationStatus === PUBLICATION_STATUS.PUBLISHED) return { document: plain(current), reused: true };
      assertDraftIsMutable(current);
      if (current.sectionCode !== scope.sectionCode || current.documentType !== scope.documentType) {
        throw new AppError("LEGAL_DOCUMENT_VERSION_SCOPE_IMMUTABLE", 409, "sectionCode");
      }

      const currentData = plain(current);
      const prepared = await prepareLegalDocumentData({
        data: { ...currentData, cancellationPolicyId: policyId(currentData.cancellationPolicy) },
        policyResolver,
      });
      assertDates(prepared);
      assertPublicationComplete(prepared);

      const effectiveFrom = new Date(prepared.effectiveFrom);
      const previousCandidates = await withSession(model.find({
        _id: { $ne: current._id },
        sectionCode: prepared.sectionCode,
        documentType: prepared.documentType,
        publicationStatus: PUBLICATION_STATUS.PUBLISHED,
        isActive: true,
        isDeleted: { $ne: true },
        effectiveFrom: { $lt: effectiveFrom },
        $or: [{ effectiveUntil: null }, { effectiveUntil: { $gt: effectiveFrom } }],
      }), session).sort({ effectiveFrom: -1 });
      if (previousCandidates.length > 1) throw new AppError("LEGAL_DOCUMENT_EFFECTIVE_OVERLAP", 409, "effectiveFrom");

      const published = { ...prepared, publicationStatus: PUBLICATION_STATUS.PUBLISHED, publishedAt: new Date() };
      const previous = previousCandidates[0] || null;
      await assertNoEffectiveOverlap({
        data: published,
        excludeId: current._id,
        excludeIds: previous ? [previous._id] : [],
        model,
        session,
      });
      const previousBefore = previous ? plain(previous) : null;
      const before = plain(current);
      if (previous) {
        Object.assign(previous, { effectiveUntil: effectiveFrom, updatedBy: userId });
        await previous.save({ session });
      }
      Object.assign(current, published, { updatedBy: userId });
      await current.save({ session });
      // Audit rows are part of the same atomic publication.  Keeping them in
      // the transaction prevents a committed publication without its audit
      // trail, and aborts both document writes if audit persistence fails.
      if (previous) {
        await audit({
          req,
          action: AUDIT_ACTIONS.UPDATE,
          entity: AUDIT_ENTITIES.LEGAL_DOCUMENT,
          entityId: previous._id,
          before: previousBefore,
          after: plain(previous),
          session,
        });
      }
      await audit({
        req,
        action: AUDIT_ACTIONS.STATUS_CHANGE,
        entity: AUDIT_ENTITIES.LEGAL_DOCUMENT,
        entityId: current._id,
        before,
        after: plain(current),
        session,
      });
      return {
        document: plain(current),
        previous: previous ? { before: previousBefore, after: plain(previous) } : null,
        before,
        reused: false,
      };
    },
  });

  if (result.reused) return { ...result.document, reused: true };
  return result.document;
};

export const deleteLegalDocument = async ({ id, userId, req, model = LegalDocument, audit = createAuditLog }) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new AppError("INVALID_ENTITY_ID", 400, "id");
  const current = await model.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!current) throw new AppError("LEGAL_DOCUMENT_NOT_FOUND", 404, "id");
  assertDraftIsMutable(current);
  const before = plain(current); Object.assign(current, { isDeleted: true, isActive: false, deletedAt: new Date(), deletedBy: userId, updatedBy: userId }); await current.save();
  await audit({ req, action: AUDIT_ACTIONS.DELETE, entity: AUDIT_ENTITIES.LEGAL_DOCUMENT, entityId: current._id, before, after: plain(current) });
};
