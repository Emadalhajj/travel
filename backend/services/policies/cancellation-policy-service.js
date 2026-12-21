import crypto from "node:crypto";
import {
  CANCELLATION_POLICY_CODES,
  CANCELLATION_POLICY_REGISTRY,
  LEGAL_DOCUMENTS,
} from "../../constants/cancellation/cancellation-policy-registry.js";
import AppError from "../../utils/AppError.js";
import { buildLegalNoticeFromCancellationPolicy, getEffectiveLegalDocuments } from "../legal-document-service.js";
import { resolveDraftPaymentSectionCode } from "../payment/payment-section-resolver.js";
import { resolveEffectiveCancellationPolicy } from "../cancellation-policy-admin-service.js";

const plain = (value) => value?.toObject ? value.toObject() : value || {};
const clone = (value) => structuredClone(value);
const idOf = (value) => String(value?._id || value?.id || value || "");

const snapshot = ({ code, anchorAt = null, capturedAt = new Date() }) => ({
  ...clone(CANCELLATION_POLICY_REGISTRY[code]),
  resolutionSource: "LEGACY_REGISTRY",
  anchorAt: anchorAt || null,
  capturedAt,
});

const componentPolicy = ({ code, sourceType, sourceId, labelAr, labelEn, anchorAt }) => ({
  sourceType,
  sourceId: idOf(sourceId),
  serviceType: CANCELLATION_POLICY_REGISTRY[code].serviceType,
  labelAr: labelAr || "",
  labelEn: labelEn || "",
  policy: snapshot({ code, anchorAt }),
});

const compositionPolicy = (item = {}) => {
  const category = String(item.category || "").toLowerCase();
  if (item.componentType === "ROOM_TYPE") return componentPolicy({
    code: CANCELLATION_POLICY_CODES.HOTEL, sourceType: "ROOM_TYPE",
    sourceId: item.roomTypeId || item.productId, labelAr: item.nameAr, labelEn: item.nameEn,
    anchorAt: item.checkIn,
  });
  if (item.componentType === "TRIP_DEPARTURE") {
    const ziyarat = category.includes("ziyarat");
    return componentPolicy({
      code: ziyarat ? CANCELLATION_POLICY_CODES.ZIYARAT : CANCELLATION_POLICY_CODES.TRIP,
      sourceType: "TRIP_DEPARTURE", sourceId: item.departureId || item.productId,
      labelAr: item.nameAr, labelEn: item.nameEn, anchorAt: item.departureAt,
    });
  }
  if (item.componentType === "VISA") return componentPolicy({
    code: CANCELLATION_POLICY_CODES.VISA, sourceType: "VISA",
    sourceId: item.visaId || item.productId, labelAr: item.nameAr, labelEn: item.nameEn,
  });
  if (item.componentType === "EXTRA_SERVICE") return componentPolicy({
    code: CANCELLATION_POLICY_CODES.EXTRA_SERVICE, sourceType: "EXTRA_SERVICE",
    sourceId: item.extraServiceId || item.productId, labelAr: item.nameAr, labelEn: item.nameEn,
    anchorAt: item.startDate,
  });
  return null;
};

export const resolveLegacyDraftCancellationPolicies = (source) => {
  const draft = plain(source);
  const components = (draft.readyPackageComposition || [])
    .map((item) => compositionPolicy(plain(item)))
    .filter(Boolean);

  if (draft.bookingContext !== "READY_PACKAGE") {
    if (draft.hotel?.roomTypeId) components.push(componentPolicy({
      code: CANCELLATION_POLICY_CODES.HOTEL, sourceType: "ROOM_TYPE",
      sourceId: draft.hotel.roomTypeId, labelAr: draft.hotel.roomTypeNameAr || draft.hotel.nameAr,
      labelEn: draft.hotel.roomTypeNameEn || draft.hotel.nameEn, anchorAt: draft.hotel.checkIn,
    }));
    if (draft.trip?.departureId) components.push(componentPolicy({
      code: String(draft.serviceType).toUpperCase() === "ZIYARAT"
        ? CANCELLATION_POLICY_CODES.ZIYARAT : CANCELLATION_POLICY_CODES.TRIP,
      sourceType: "TRIP_DEPARTURE", sourceId: draft.trip.departureId,
      labelAr: draft.trip.tripNameAr, labelEn: draft.trip.tripNameEn,
      anchorAt: draft.trip.departureAt,
    }));
    const selected = [
      ...(draft.data?.selectedProducts || []),
      ...(draft.data?.selectedProductsList || []),
    ];
    for (const item of selected) {
      const type = String(item.type || item.serviceType || item.category || "").toUpperCase();
      if (type.includes("VISA")) components.push(componentPolicy({
        code: CANCELLATION_POLICY_CODES.VISA, sourceType: "VISA",
        sourceId: item.visaId || item.productId || item._id, labelAr: item.nameAr, labelEn: item.nameEn,
      }));
      if (type.includes("EXTRA")) components.push(componentPolicy({
        code: CANCELLATION_POLICY_CODES.EXTRA_SERVICE, sourceType: "EXTRA_SERVICE",
        sourceId: item.extraServiceId || item.productId || item._id,
        labelAr: item.nameAr, labelEn: item.nameEn, anchorAt: item.startDate,
      }));
    }
    if (String(draft.serviceType).toUpperCase() === "VISA" && !components.some((x) => x.serviceType === "VISA")) {
      components.push(componentPolicy({ code: CANCELLATION_POLICY_CODES.VISA, sourceType: "VISA", sourceId: draft.data?.selectedPackage?._id }));
    }
    if (String(draft.serviceType).toUpperCase() === "EXTRA_SERVICE" && !components.some((x) => x.serviceType === "EXTRA_SERVICE")) {
      components.push(componentPolicy({ code: CANCELLATION_POLICY_CODES.EXTRA_SERVICE, sourceType: "EXTRA_SERVICE", sourceId: draft.data?.selectedPackage?._id, anchorAt: draft.data?.startDate }));
    }
  }

  const unique = [...new Map(components.map((item) => [
    `${item.sourceType}:${item.sourceId}:${item.policy.policyCode}`, item,
  ])).values()];
  return {
    cancellationPolicySnapshot: unique.length === 1 ? unique[0].policy : null,
    componentCancellationPolicies: unique,
  };
};

const dynamicSnapshot = ({ policy, anchorAt, capturedAt = new Date() }) => ({
  policyCode: policy.code,
  version: policy.version,
  serviceType: policy.serviceType,
  anchor: policy.anchor,
  timezone: policy.timezone,
  windows: clone(policy.windows || []),
  noShow: policy.noShow ? clone(policy.noShow) : undefined,
  fulfillmentStarted: policy.fulfillmentStarted ? clone(policy.fulfillmentStarted) : undefined,
  beforeFulfillmentStep: policy.beforeFulfillmentStep ? clone(policy.beforeFulfillmentStep) : undefined,
  atOrAfterFulfillmentStep: policy.atOrAfterFulfillmentStep ? clone(policy.atOrAfterFulfillmentStep) : undefined,
  deductions: clone(policy.deductions || {}),
  supplierCancellation: clone(policy.supplierCancellation || {}),
  policyId: idOf(policy),
  resolutionSource: "ADMIN_POLICY",
  anchorAt: anchorAt || null,
  capturedAt,
});

export const resolveDraftCancellationPolicies = async (source, {
  policyResolver = resolveEffectiveCancellationPolicy,
  allowLegacyFallback = true,
  at = new Date(),
  session = null,
} = {}) => {
  const draft = plain(source);
  const legacy = resolveLegacyDraftCancellationPolicies(draft);
  const sectionCode = resolveDraftPaymentSectionCode(draft);
  const countryCode = draft.countryCode || draft.data?.countryCode || draft.customer?.countryCode || "";
  const supplierId = draft.supplierId || draft.data?.supplierId || null;
  const resolveComponent = async (component) => {
    const policy = await policyResolver({
      sectionCode,
      serviceType: component.policy.serviceType,
      countryCode,
      supplierId,
      productId: component.sourceId || null,
      at,
      ...(session ? { session } : {}),
    });
    if (!policy) {
      if (!allowLegacyFallback) throw new AppError("CANCELLATION_POLICY_NOT_FOUND", 409, "cancellationPolicy");
      return component;
    }
    return { ...component, serviceType: policy.serviceType,
      policy: dynamicSnapshot({ policy, anchorAt: component.policy.anchorAt }) };
  };
  const resolvedComponents = session
    ? await legacy.componentCancellationPolicies.reduce(async (previous, component) => [
      ...await previous,
      await resolveComponent(component),
    ], Promise.resolve([]))
    : await Promise.all(legacy.componentCancellationPolicies.map(resolveComponent));
  return {
    cancellationPolicySnapshot: resolvedComponents.length === 1 ? resolvedComponents[0].policy : null,
    componentCancellationPolicies: resolvedComponents,
  };
};

export const getApplicablePolicyVersions = async (source, options = {}) => {
  const resolved = await resolveDraftCancellationPolicies(source, options);
  return [...new Set(resolved.componentCancellationPolicies
    .map(({ policy }) => `${policy.policyCode}@${policy.version}`))].sort();
};

const legacyLegalDocuments = () => ([
  { documentType: "TERMS", ...LEGAL_DOCUMENTS.terms, contentAr: LEGAL_DOCUMENTS.terms.textAr, contentEn: LEGAL_DOCUMENTS.terms.textEn },
  { documentType: "PRIVACY", ...LEGAL_DOCUMENTS.privacy, contentAr: LEGAL_DOCUMENTS.privacy.textAr, contentEn: LEGAL_DOCUMENTS.privacy.textEn },
]);

export const getLegalDocumentVersions = (documents = []) => documents
  .map(({ documentType, version }) => ({ documentType, version }))
  .sort((a, b) => a.documentType.localeCompare(b.documentType));

export const buildAcceptanceEvidenceHash = ({ draftId, userId, locale, policyVersions, legalDocumentVersions = [] }) =>
  crypto.createHash("sha256").update(JSON.stringify({
    draftId: String(draftId || ""), userId: String(userId || ""), locale,
    legalDocumentVersions: [...legalDocumentVersions].sort((a, b) => a.documentType.localeCompare(b.documentType)),
    policyVersions: [...policyVersions].sort(),
  })).digest("hex");

export const buildPublicPolicyContract = async (source, {
  legalDocumentResolver = getEffectiveLegalDocuments,
  policyResolver = resolveEffectiveCancellationPolicy,
  allowLegacyFallback = true,
  at = new Date(),
} = {}) => {
  const resolved = await resolveDraftCancellationPolicies(source, { policyResolver, allowLegacyFallback, at });
  const componentCancellationPolicies = resolved.componentCancellationPolicies.map((component) => {
    const legalDisplay = buildLegalNoticeFromCancellationPolicy({
      documentType: "CANCELLATION_NOTICE",
      policy: component.policy,
    });
    return {
      ...component,
      legalDisplay: {
        titleAr: legalDisplay.titleAr,
        titleEn: legalDisplay.titleEn,
        contentAr: legalDisplay.contentAr,
        contentEn: legalDisplay.contentEn,
      },
    };
  });
  const sectionCode = resolveDraftPaymentSectionCode(plain(source));
  const dynamic = await legalDocumentResolver({ sectionCode });
  const dynamicByType = new Map(dynamic.map((item) => [item.documentType, item]));
  // A partial published set (for example, a cancellation notice awaiting the
  // first managed Terms version) must not make the currently displayed
  // compatibility Terms/Privacy versions disappear at acceptance time.
  const documents = [
    ...dynamic,
    ...legacyLegalDocuments().filter(({ documentType }) =>
      ["TERMS", "PRIVACY"].includes(documentType) && !dynamicByType.has(documentType)),
  ];
  const byType = Object.fromEntries(documents.map((item) => [item.documentType, item]));
  return {
    ...resolved,
    componentCancellationPolicies,
    sectionCode,
    legalDocuments: {
      documents,
      terms: byType.TERMS || null,
      privacy: byType.PRIVACY || null,
      cancellationNotice: byType.CANCELLATION_NOTICE || null,
      refundNotice: byType.REFUND_NOTICE || null,
    },
    acceptanceVersions: {
      legalDocuments: getLegalDocumentVersions(documents),
      cancellationPolicies: [...new Set(resolved.componentCancellationPolicies
        .map(({ policy }) => `${policy.policyCode}@${policy.version}`))].sort(),
    },
  };
};

export const applyDraftPolicySnapshots = async (draft, options = {}) => {
  const resolved = await resolveDraftCancellationPolicies(draft, options);
  draft.cancellationPolicySnapshot = resolved.cancellationPolicySnapshot;
  draft.componentCancellationPolicies = resolved.componentCancellationPolicies;
  return resolved;
};

export const isTermsAcceptanceCurrent = async ({
  draft, acceptance = draft?.termsAcceptance, legalDocumentResolver,
  policyResolver = resolveEffectiveCancellationPolicy, allowLegacyFallback = true, at = new Date(),
}) => {
  if (!acceptance?.accepted || !acceptance.acceptedAt) return false;
  const versions = await getApplicablePolicyVersions(draft, { policyResolver, allowLegacyFallback, at });
  const contract = await buildPublicPolicyContract(draft, {
    legalDocumentResolver, policyResolver, allowLegacyFallback, at,
  });
  const legalVersions = contract.acceptanceVersions.legalDocuments;
  const acceptedVersions = [...(acceptance.cancellationPolicyVersions || [])].sort();
  const acceptedLegalVersions = [...(acceptance.legalDocumentVersions || [])]
    .map(({ documentType, version }) => ({ documentType, version }))
    .sort((a, b) => a.documentType.localeCompare(b.documentType));
  const currentTerms = legalVersions.find((item) => item.documentType === "TERMS")?.version || "";
  const currentPrivacy = legalVersions.find((item) => item.documentType === "PRIVACY")?.version || "";
  return acceptance.termsVersion === currentTerms && acceptance.privacyVersion === currentPrivacy &&
    JSON.stringify(legalVersions) === JSON.stringify(acceptedLegalVersions) &&
    JSON.stringify(versions) === JSON.stringify(acceptedVersions) &&
    acceptance.evidenceHash === buildAcceptanceEvidenceHash({
      draftId: draft._id, userId: draft.user, locale: acceptance.locale,
      policyVersions: versions, legalDocumentVersions: legalVersions,
    });
};

export const assertCurrentTermsAcceptance = async (draft, options = {}) => {
  if (!draft?.termsAcceptance?.accepted) {
    throw new AppError("TERMS_ACCEPTANCE_REQUIRED", 409, "termsAcceptance");
  }
  if (!(await isTermsAcceptanceCurrent({ draft, ...options }))) {
    throw new AppError("TERMS_ACCEPTANCE_STALE", 409, "termsAcceptance");
  }
  return true;
};

export const buildBookingPolicyFieldsFromDraft = (draft) => ({
  componentPricingSnapshots: (draft?.componentPricingSnapshots || [])
    .map((item) => clone(plain(item))),
  cancellationPolicySnapshot: draft?.cancellationPolicySnapshot
    ? clone(plain(draft.cancellationPolicySnapshot)) : null,
  componentCancellationPolicies: (draft?.componentCancellationPolicies || [])
    .map((item) => clone(plain(item))),
  termsAcceptance: draft?.termsAcceptance
    ? clone(plain(draft.termsAcceptance)) : { accepted: false },
});
