import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildPublicPolicyContract, buildAcceptanceEvidenceHash, isTermsAcceptanceCurrent } from "../../services/policies/cancellation-policy-service.js";
import { createLegalDocument, createLegalDocumentVersion, deleteLegalDocument, getEffectiveLegalDocuments, prepareLegalDocumentData, publishLegalDocument, updateLegalDocument } from "../../services/legal-document-service.js";
import { createLegalDocumentValidation } from "../../services/validators/legal-document-validation.js";

const draft = { _id: "draft-1", user: "user-1", bookingContext: "READY_PACKAGE", readyPackageComposition: [] };
const documents = [
  { documentType: "TERMS", version: "terms-2", titleAr: "الشروط", titleEn: "Terms", contentAr: "نص", contentEn: "Text" },
  { documentType: "PRIVACY", version: "privacy-3", titleAr: "الخصوصية", titleEn: "Privacy", contentAr: "نص", contentEn: "Text" },
  { documentType: "REFUND_NOTICE", version: "refund-1", titleAr: "الاسترداد", titleEn: "Refund", contentAr: "نص", contentEn: "Text" },
];

test("public policy contract resolves section-specific dynamic documents without changing cancellation snapshots", async () => {
  const contract = await buildPublicPolicyContract(draft, { legalDocumentResolver: async ({ sectionCode }) => {
    assert.equal(sectionCode, "PROGRAM_BOOKING"); return documents;
  } });
  assert.equal(contract.legalDocuments.terms.version, "terms-2");
  assert.equal(contract.legalDocuments.refundNotice.version, "refund-1");
  assert.deepEqual(contract.componentCancellationPolicies, []);
});

test("partial published legal documents retain the displayed fallback terms and privacy versions", async () => {
  const contract = await buildPublicPolicyContract(draft, {
    legalDocumentResolver: async () => [{
      documentType: "CANCELLATION_NOTICE", version: "notice-v1",
      contentAr: "إشعار", contentEn: "Notice",
    }],
  });
  assert.equal(contract.legalDocuments.cancellationNotice.version, "notice-v1");
  assert.ok(contract.legalDocuments.terms?.version);
  assert.ok(contract.legalDocuments.privacy?.version);
  assert.deepEqual(
    contract.acceptanceVersions.legalDocuments.map(({ documentType }) => documentType).sort(),
    ["CANCELLATION_NOTICE", "PRIVACY", "TERMS"],
  );
});

test("public policy contract supplies a bilingual legal display from the effective VISA snapshot", async () => {
  const effectiveVisaPolicy = {
    _id: "visa-policy-1", code: "VISA_DYNAMIC", version: "2026-03",
    sectionCode: "VISA_BOOKING", serviceType: "VISA", anchor: "VISA_ISSUED",
    timezone: "Asia/Riyadh", effectiveFrom: new Date("2026-01-01"), windows: [],
    beforeFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true },
    atOrAfterFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 10 },
    deductions: {}, supplierCancellation: {},
  };
  const contract = await buildPublicPolicyContract({
    _id: "visa-draft-1", bookingContext: "SERVICE", serviceType: "VISA",
    data: { selectedPackage: { _id: "visa-1" } },
  }, {
    policyResolver: async ({ sectionCode, serviceType }) => {
      assert.equal(sectionCode, "VISA_BOOKING");
      assert.equal(serviceType, "VISA");
      return effectiveVisaPolicy;
    },
    legalDocumentResolver: async () => [],
    allowLegacyFallback: false,
  });
  const display = contract.componentCancellationPolicies[0].legalDisplay;
  assert.match(display.contentAr, /قبل إصدار التأشيرة: استرداد بنسبة 50% بعد خصم الرسوم الخارجية المثبتة/);
  assert.match(display.contentEn, /At or after visa issuance: 10% refund/);
  assert.doesNotMatch(display.contentAr, /VISA_ISSUED|VISA_DYNAMIC|visa-policy-1/);
  assert.doesNotMatch(display.contentEn, /VISA_ISSUED|VISA_DYNAMIC|visa-policy-1/);
  assert.equal(contract.componentCancellationPolicies[0].policy.beforeFulfillmentStep.refundValue, 50);
});

test("acceptance becomes stale when an effective legal version changes", async () => {
  const policyVersions = [];
  const legalDocumentVersions = documents.map(({ documentType, version }) => ({ documentType, version })).sort((a, b) => a.documentType.localeCompare(b.documentType));
  const acceptance = { accepted: true, acceptedAt: new Date(), termsVersion: "terms-2", privacyVersion: "privacy-3", cancellationPolicyVersions: [], legalDocumentVersions, locale: "ar" };
  acceptance.evidenceHash = buildAcceptanceEvidenceHash({ draftId: draft._id, userId: draft.user, locale: "ar", policyVersions, legalDocumentVersions });
  assert.equal(await isTermsAcceptanceCurrent({ draft, acceptance, legalDocumentResolver: async () => documents }), true);
  assert.equal(await isTermsAcceptanceCurrent({ draft, acceptance, legalDocumentResolver: async () => documents.map((item) => item.documentType === "TERMS" ? { ...item, version: "terms-3" } : item) }), false);
});

test("legal document versions are generated by the backend and cannot be supplied by the client", () => {
  const input = { sectionCode: "PROGRAM_BOOKING", documentType: "TERMS", titleAr: "الشروط", titleEn: "Terms", contentAr: "نص الشروط", contentEn: "Terms text", effectiveFrom: "2026-01-01T00:00:00.000Z" };
  assert.equal(createLegalDocumentValidation.validate(input).error, undefined);
  assert.notEqual(createLegalDocumentValidation.validate({ ...input, version: "v99" }).error, undefined);
  assert.notEqual(createLegalDocumentValidation.validate({ ...input, publicationStatus: "PUBLISHED" }).error, undefined);
  assert.notEqual(createLegalDocumentValidation.validate({ ...input, publishedAt: "2026-01-01T00:00:00.000Z" }).error, undefined);
});

test("cancellation and refund notices snapshot the selected policy and derive bilingual content from its actual rules", async () => {
  let saved;
  const selectedPolicy = {
    _id: "policy-1", code: "VISA_DYNAMIC", version: "2026-02",
    nameAr: "سياسة التأشيرة", nameEn: "Visa policy", sectionCode: "VISA_BOOKING",
    serviceType: "VISA", anchor: "VISA_ISSUED", timezone: "Asia/Riyadh",
    effectiveFrom: new Date("2026-02-01"), isActive: true, countryCode: "SA", productId: "visa-product-1", windows: [],
    beforeFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true },
    atOrAfterFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 10 },
    deductions: { irreversibleSupplierCostsAllowed: false },
    supplierCancellation: { resolutions: ["FULL_REFUND"], customerApprovalRequiredForAlternatives: true },
  };
  const created = await createLegalDocument({
    data: {
      sectionCode: "VISA_BOOKING", documentType: "REFUND_NOTICE", version: "refund-2",
      effectiveFrom: "2026-03-01T00:00:00.000Z", cancellationPolicyId: "policy-1",
      legalClausesAr: "بند توضيحي", legalClausesEn: "Clarifying clause",
      contentAr: "لا يجب قبول هذا النص اليدوي", contentEn: "This manual content must not be accepted",
    },
    userId: "admin", audit: async () => {}, policyResolver: async () => selectedPolicy,
    model: {
      exists: async () => null,
      find: () => ({ select: () => ({ lean: async () => [] }) }),
      create: async (data) => { saved = { ...data, _id: "document-1" }; return saved; },
    },
  });
  assert.equal(created.cancellationPolicy, "policy-1");
  assert.equal(created.version, "v1");
  assert.equal(created.publicationStatus, "DRAFT");
  assert.equal(created.publishedAt, null);
  assert.equal(saved.cancellationPolicySnapshot.version, "2026-02");
  assert.equal(saved.cancellationPolicySnapshot.countryCode, "SA");
  assert.equal(saved.cancellationPolicySnapshot.productId, "visa-product-1");
  assert.match(saved.contentAr, /استرداد بنسبة 50% بعد خصم الرسوم الخارجية المثبتة/);
  assert.match(saved.contentAr, /بند توضيحي/);
  assert.match(saved.contentEn, /10% refund/);
  assert.match(saved.contentEn, /Clarifying clause/);
  assert.doesNotMatch(saved.contentEn, /manual content/i);
  assert.match(saved.contentAr, /إصدار التأشيرة/);
  assert.match(saved.contentEn, /visa issuance/);
  assert.doesNotMatch(saved.contentAr, /VISA|policy-1|visa-product-1/);
  assert.doesNotMatch(saved.contentEn, /VISA_DYNAMIC|policy-1|visa-product-1/);
});

test("legal notice rejects a mismatched section and an inactive or ineffective policy", async () => {
  const data = {
    sectionCode: "VISA_BOOKING", documentType: "CANCELLATION_NOTICE", version: "notice-1",
    effectiveFrom: "2026-04-01T00:00:00.000Z", cancellationPolicyId: "policy-1",
  };
  const basePolicy = {
    _id: "policy-1", code: "VISA_DYNAMIC", version: "1", nameAr: "سياسة", nameEn: "Policy",
    sectionCode: "VISA_BOOKING", serviceType: "VISA", anchor: "VISA_ISSUED", timezone: "Asia/Riyadh",
    effectiveFrom: new Date("2026-01-01"), isActive: true, windows: [], deductions: {}, supplierCancellation: {},
  };
  await assert.rejects(
    () => prepareLegalDocumentData({ data, policyResolver: async () => ({ ...basePolicy, sectionCode: "HOTEL_BOOKING" }) }),
    (error) => error.message === "LEGAL_DOCUMENT_POLICY_SECTION_MISMATCH",
  );
  await assert.rejects(
    () => prepareLegalDocumentData({ data, policyResolver: async () => ({ ...basePolicy, isActive: false }) }),
    (error) => error.message === "LEGAL_DOCUMENT_POLICY_UNAVAILABLE",
  );
  await assert.rejects(
    () => prepareLegalDocumentData({ data, policyResolver: async () => ({ ...basePolicy, effectiveFrom: new Date("2026-05-01") }) }),
    (error) => error.message === "LEGAL_DOCUMENT_POLICY_UNAVAILABLE",
  );
});

test("published, legacy-review, and unclassified legal documents cannot be changed or deleted", async () => {
  const current = {
    _id: "507f1f77bcf86cd799439011", sectionCode: "VISA_BOOKING", documentType: "TERMS",
    isActive: true, publicationStatus: "PUBLISHED", effectiveFrom: new Date("2025-01-01"), effectiveUntil: null,
    save: async () => {},
  };
  for (const publicationStatus of ["PUBLISHED", "LEGACY_REVIEW", undefined]) {
    const protectedDocument = { ...current, publicationStatus };
    await assert.rejects(
      () => updateLegalDocument({
        id: current._id, data: { contentAr: "محتوى جديد" }, userId: "admin", audit: async () => {},
        model: { findOne: async () => protectedDocument },
      }),
      (error) => error.message === "LEGAL_DOCUMENT_PUBLISHED_VERSION_IMMUTABLE",
    );
    await assert.rejects(
      () => deleteLegalDocument({
        id: current._id, userId: "admin", audit: async () => {},
        model: { findOne: async () => protectedDocument },
      }),
      (error) => error.message === "LEGAL_DOCUMENT_PUBLISHED_VERSION_IMMUTABLE",
    );
  }
});

test("a new legal notice version remains a draft and leaves its published predecessor unchanged until publication", async () => {
  const source = {
    _id: "507f1f77bcf86cd799439011", sectionCode: "VISA_BOOKING", documentType: "CANCELLATION_NOTICE",
    version: "notice-1", isActive: true, publicationStatus: "PUBLISHED", effectiveFrom: new Date("2026-01-01"), effectiveUntil: null,
    toObject() { return { ...this }; }, save: async () => {},
  };
  const selectedPolicy = {
    _id: "policy-2", code: "VISA_DYNAMIC", version: "2026-03", nameAr: "سياسة تأشيرة", nameEn: "Visa policy",
    sectionCode: "VISA_BOOKING", serviceType: "VISA", anchor: "VISA_ISSUED", timezone: "Asia/Riyadh",
    effectiveFrom: new Date("2026-03-01"), windows: [],
    beforeFulfillmentStep: { step: "VISA_ISSUED", refundType: "LESS_EXTERNAL_FEES" },
    atOrAfterFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 0 },
    deductions: {}, supplierCancellation: { resolutions: ["FULL_REFUND"] },
  };
  let created;
  await createLegalDocumentVersion({
    id: source._id,
    data: { sectionCode: "VISA_BOOKING", documentType: "CANCELLATION_NOTICE", version: "notice-2", effectiveFrom: "2026-04-01T00:00:00.000Z", cancellationPolicyId: "policy-2" },
    userId: "admin", audit: async () => {}, policyResolver: async () => selectedPolicy,
    model: {
      findOne: async () => source, exists: async () => null,
      find: () => ({ select: () => ({ lean: async () => [{ version: source.version }] }) }),
      create: async (data) => { created = { ...data, _id: "507f1f77bcf86cd799439012" }; return created; },
    },
  });
  assert.equal(source.effectiveUntil, null);
  assert.equal(created.version, "v2");
  assert.equal(created.publicationStatus, "DRAFT");
  assert.equal(created.cancellationPolicySnapshot.version, "2026-03");
});

test("automatic legal versions retry a concurrent unique-key collision without reusing a version", async () => {
  const versions = [];
  let attempts = 0;
  const model = {
    exists: async () => null,
    find: () => ({ select: () => ({ lean: async () => versions.map((version) => ({ version })) }) }),
    create: async (data) => {
      attempts += 1;
      if (attempts === 1) {
        versions.push(data.version);
        const error = new Error("duplicate key"); error.code = 11000; throw error;
      }
      return { ...data, _id: "document-concurrent" };
    },
  };
  const created = await createLegalDocument({
    data: { sectionCode: "PROGRAM_BOOKING", documentType: "TERMS", version: "client-supplied", titleAr: "الشروط", titleEn: "Terms", contentAr: "نص الشروط", contentEn: "Terms text", effectiveFrom: "2026-01-01T00:00:00.000Z" },
    userId: "admin", audit: async () => {}, model,
  });
  assert.equal(created.version, "v2");
  assert.equal(attempts, 2);
});

test("draft legal documents remain editable and deletable", async () => {
  const current = {
    _id: "507f1f77bcf86cd799439011", sectionCode: "PROGRAM_BOOKING", documentType: "TERMS",
    titleAr: "الشروط", titleEn: "Terms", contentAr: "نص الشروط", contentEn: "Terms text",
    isActive: true, publicationStatus: "DRAFT", effectiveFrom: new Date("2026-01-01"), effectiveUntil: null,
    toObject() { return { ...this }; }, save: async () => {},
  };
  await updateLegalDocument({
    id: current._id, data: { titleAr: "الشروط المحدثة" }, userId: "admin", audit: async () => {},
    model: { findOne: async () => current, exists: async () => null },
  });
  assert.equal(current.titleAr, "الشروط المحدثة");

  await deleteLegalDocument({
    id: current._id, userId: "admin", audit: async () => {},
    model: { findOne: async () => current },
  });
  assert.equal(current.isDeleted, true);
  assert.equal(current.isActive, false);
});

test("publishing a draft records server-owned publication metadata and closes only the preceding published version", async () => {
  const previous = {
    _id: "507f1f77bcf86cd799439010", sectionCode: "PROGRAM_BOOKING", documentType: "TERMS",
    titleAr: "الشروط السابقة", titleEn: "Previous terms", contentAr: "نص سابق", contentEn: "Previous text",
    isActive: true, publicationStatus: "PUBLISHED", effectiveFrom: new Date("2026-01-01"), effectiveUntil: null,
    toObject() { return { ...this }; }, save: async () => {},
  };
  const current = {
    _id: "507f1f77bcf86cd799439011", sectionCode: "PROGRAM_BOOKING", documentType: "TERMS",
    titleAr: "الشروط الجديدة", titleEn: "New terms", contentAr: "نص جديد", contentEn: "New text",
    isActive: true, publicationStatus: "DRAFT", effectiveFrom: new Date("2026-02-01"), effectiveUntil: null,
    toObject() { return { ...this }; }, save: async () => {},
  };
  const auditEvents = [];
  const locks = [];
  let effectiveFilter;
  const model = {
    findOne: async () => current,
    find: () => ({ sort: async () => [previous] }),
    exists: async (filter) => { effectiveFilter = filter; return null; },
  };
  await publishLegalDocument({
    id: current._id, userId: "admin", model,
    counterModel: { findOneAndUpdate: async (filter) => { locks.push(filter.name); return {}; } },
    withTransaction: async ({ work }) => work(null),
    audit: async (event) => auditEvents.push(event),
  });
  assert.equal(current.publicationStatus, "PUBLISHED");
  assert.ok(current.publishedAt instanceof Date);
  assert.equal(previous.effectiveUntil.toISOString(), "2026-02-01T00:00:00.000Z");
  assert.equal(auditEvents.length, 2);
  assert.deepEqual(locks, ["legal-document-publication:PROGRAM_BOOKING:TERMS"]);
  assert.deepEqual(effectiveFilter._id.$nin, [current._id, previous._id]);
});

test("a duplicate publish of the same document is idempotent and emits no side effects", async () => {
  const current = {
    _id: "507f1f77bcf86cd799439011", sectionCode: "PROGRAM_BOOKING", documentType: "TERMS",
    publicationStatus: "PUBLISHED", publishedAt: new Date(), isActive: true,
  };
  let audited = false;
  const result = await publishLegalDocument({
    id: current._id,
    userId: "admin",
    model: { findOne: async () => current },
    counterModel: { findOneAndUpdate: async () => { throw new Error("scope lock must not be acquired"); } },
    withTransaction: async () => { throw new Error("transaction must not start"); },
    audit: async () => { audited = true; },
  });
  assert.equal(result.reused, true);
  assert.equal(audited, false);
});

test("publishing a notice draft revalidates its selected policy instead of trusting an old preview", async () => {
  const current = {
    _id: "507f1f77bcf86cd799439011", sectionCode: "VISA_BOOKING", documentType: "REFUND_NOTICE",
    cancellationPolicy: "507f1f77bcf86cd799439012",
    isActive: true, publicationStatus: "DRAFT", effectiveFrom: new Date("2026-03-01"), effectiveUntil: null,
    toObject() { return { ...this }; }, save: async () => {},
  };
  await assert.rejects(
    () => publishLegalDocument({
      id: current._id, userId: "admin", model: { findOne: async () => current },
      counterModel: { findOneAndUpdate: async () => ({}) },
      withTransaction: async ({ work }) => work(null),
      policyResolver: async () => ({
        _id: current.cancellationPolicy, sectionCode: "VISA_BOOKING", isActive: false,
        effectiveFrom: new Date("2026-01-01"),
      }),
    }),
    (error) => error.message === "LEGAL_DOCUMENT_POLICY_UNAVAILABLE",
  );
});

test("public legal document lookup requests only explicitly published records", async () => {
  let filter;
  const result = await getEffectiveLegalDocuments({
    sectionCode: "PROGRAM_BOOKING",
    model: {
      find: (input) => {
        filter = input;
        return { select: () => ({ sort: () => ({ lean: async () => [] }) }) };
      },
    },
  });
  assert.deepEqual(result, []);
  assert.equal(filter.publicationStatus, "PUBLISHED");
});

test("the protected admin router exposes publishing as an administrative operation", async () => {
  const routes = await readFile(new URL("../../routes/legal-document-routes.js", import.meta.url), "utf8");
  assert.match(routes, /router\.use\("\/admin\/legal-documents", protect, authorize\("admin", "superAdmin"\)\)/);
  assert.match(routes, /router\.post\("\/admin\/legal-documents\/:id\/publish", publishAdminLegalDocument\)/);
});
