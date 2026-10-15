import crypto from "node:crypto";
import {
  CANCELLATION_POLICY_CODES,
  CANCELLATION_POLICY_REGISTRY,
  LEGAL_DOCUMENTS,
} from "../../constants/cancellation/cancellation-policy-registry.js";
import AppError from "../../utils/AppError.js";

const plain = (value) => value?.toObject ? value.toObject() : value || {};
const clone = (value) => structuredClone(value);
const idOf = (value) => String(value?._id || value?.id || value || "");

const snapshot = ({ code, anchorAt = null, capturedAt = new Date() }) => ({
  ...clone(CANCELLATION_POLICY_REGISTRY[code]),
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

export const resolveDraftCancellationPolicies = (source) => {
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

export const getApplicablePolicyVersions = (source) => {
  const resolved = resolveDraftCancellationPolicies(source);
  return [...new Set(resolved.componentCancellationPolicies
    .map(({ policy }) => `${policy.policyCode}@${policy.version}`))].sort();
};

export const buildAcceptanceEvidenceHash = ({ draftId, userId, locale, policyVersions }) =>
  crypto.createHash("sha256").update(JSON.stringify({
    draftId: String(draftId || ""), userId: String(userId || ""), locale,
    termsVersion: LEGAL_DOCUMENTS.terms.version,
    privacyVersion: LEGAL_DOCUMENTS.privacy.version,
    policyVersions: [...policyVersions].sort(),
  })).digest("hex");

export const buildPublicPolicyContract = (source) => {
  const resolved = resolveDraftCancellationPolicies(source);
  return { ...resolved, legalDocuments: LEGAL_DOCUMENTS };
};

export const applyDraftPolicySnapshots = (draft) => {
  const resolved = resolveDraftCancellationPolicies(draft);
  draft.cancellationPolicySnapshot = resolved.cancellationPolicySnapshot;
  draft.componentCancellationPolicies = resolved.componentCancellationPolicies;
  return resolved;
};

export const isTermsAcceptanceCurrent = ({ draft, acceptance = draft?.termsAcceptance }) => {
  if (!acceptance?.accepted || !acceptance.acceptedAt) return false;
  const versions = getApplicablePolicyVersions(draft);
  const acceptedVersions = [...(acceptance.cancellationPolicyVersions || [])].sort();
  return acceptance.termsVersion === LEGAL_DOCUMENTS.terms.version &&
    acceptance.privacyVersion === LEGAL_DOCUMENTS.privacy.version &&
    JSON.stringify(versions) === JSON.stringify(acceptedVersions) &&
    acceptance.evidenceHash === buildAcceptanceEvidenceHash({
      draftId: draft._id, userId: draft.user, locale: acceptance.locale,
      policyVersions: versions,
    });
};

export const assertCurrentTermsAcceptance = (draft) => {
  if (!draft?.termsAcceptance?.accepted) {
    throw new AppError("TERMS_ACCEPTANCE_REQUIRED", 409, "termsAcceptance");
  }
  if (!isTermsAcceptanceCurrent({ draft })) {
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
