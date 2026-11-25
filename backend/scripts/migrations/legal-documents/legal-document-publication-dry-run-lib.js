const PUBLICATION_STATUS = Object.freeze({
  DRAFT: "DRAFT",
  PUBLISHED: "PUBLISHED",
  LEGACY_REVIEW: "LEGACY_REVIEW",
});

const asString = (value) => String(value ?? "").trim();
const idOf = (value) => asString(value?._id || value);
const hasStatus = (document) => asString(document?.publicationStatus) !== "";
const isValidDate = (value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime());
};
const scopeOf = (document) => `${asString(document?.sectionCode) || "UNKNOWN"}:${asString(document?.documentType) || "UNKNOWN"}`;
const versionScopeOf = (document) => `${scopeOf(document)}:${asString(document?.version) || "UNKNOWN"}`;
const isPubliclyEffective = (document, at) => {
  if (document?.publicationStatus !== PUBLICATION_STATUS.PUBLISHED || document?.isActive === false || document?.isDeleted === true) return false;
  if (!isValidDate(document?.effectiveFrom) || new Date(document.effectiveFrom) > at) return false;
  return !document?.effectiveUntil || (isValidDate(document.effectiveUntil) && new Date(document.effectiveUntil) > at);
};
const isCurrentlyApplicable = (document, at) => {
  if (document?.isActive === false || document?.isDeleted === true) return false;
  if (!isValidDate(document?.effectiveFrom) || new Date(document.effectiveFrom) > at) return false;
  return !document?.effectiveUntil || (isValidDate(document.effectiveUntil) && new Date(document.effectiveUntil) > at);
};

const dateRangeOverlaps = (left, right) => {
  if (!isValidDate(left?.effectiveFrom) || !isValidDate(right?.effectiveFrom)) return false;
  const leftFrom = new Date(left.effectiveFrom);
  const rightFrom = new Date(right.effectiveFrom);
  const leftUntil = left.effectiveUntil ? new Date(left.effectiveUntil) : new Date("9999-12-31T23:59:59.999Z");
  const rightUntil = right.effectiveUntil ? new Date(right.effectiveUntil) : new Date("9999-12-31T23:59:59.999Z");
  if (!Number.isFinite(leftUntil.getTime()) || !Number.isFinite(rightUntil.getTime())) return false;
  return leftFrom < rightUntil && rightFrom < leftUntil;
};

const auditEvidenceFor = ({ document, audits }) => {
  const evidence = new Set();
  for (const audit of audits || []) {
    if (idOf(audit?.entityId) !== idOf(document)) continue;
    const afterStatus = asString(audit?.after?.publicationStatus).toUpperCase();
    const beforeStatus = asString(audit?.before?.publicationStatus).toUpperCase();
    if (afterStatus === PUBLICATION_STATUS.PUBLISHED || beforeStatus === PUBLICATION_STATUS.PUBLISHED) {
      evidence.add("AUDIT_PUBLISHED");
    }
    if (afterStatus === PUBLICATION_STATUS.DRAFT && beforeStatus !== PUBLICATION_STATUS.PUBLISHED) {
      evidence.add("AUDIT_DRAFT");
    }
  }
  if (isValidDate(document?.publishedAt)) evidence.add("PUBLISHED_AT_PRESENT");
  return evidence;
};

const classifyLegacyDocument = ({ document, audits = [] }) => {
  const evidence = auditEvidenceFor({ document, audits });
  const reasonCodes = [...evidence].sort();
  const published = evidence.has("AUDIT_PUBLISHED") || evidence.has("PUBLISHED_AT_PRESENT");
  const draft = evidence.has("AUDIT_DRAFT");
  if (published && draft) {
    return { proposedStatus: PUBLICATION_STATUS.LEGACY_REVIEW, reasonCodes: [...reasonCodes, "CONFLICTING_LIFECYCLE_EVIDENCE"] };
  }
  if (!isValidDate(document?.effectiveFrom)) {
    return { proposedStatus: PUBLICATION_STATUS.LEGACY_REVIEW, reasonCodes: [...reasonCodes, "EFFECTIVE_FROM_INVALID"] };
  }
  if (document?.effectiveUntil && (!isValidDate(document.effectiveUntil) || new Date(document.effectiveUntil) <= new Date(document.effectiveFrom))) {
    return { proposedStatus: PUBLICATION_STATUS.LEGACY_REVIEW, reasonCodes: [...reasonCodes, "EFFECTIVE_PERIOD_INVALID"] };
  }
  if (published) return { proposedStatus: PUBLICATION_STATUS.PUBLISHED, reasonCodes };
  if (draft) return { proposedStatus: PUBLICATION_STATUS.DRAFT, reasonCodes };
  return { proposedStatus: PUBLICATION_STATUS.LEGACY_REVIEW, reasonCodes: ["LIFECYCLE_EVIDENCE_MISSING"] };
};

const emptyCounts = () => ({ DRAFT: 0, PUBLISHED: 0, LEGACY_REVIEW: 0 });
const increment = (target, key) => { target[key] = (target[key] || 0) + 1; };
const temporalStateOf = (document, at) => {
  if (!isValidDate(document?.effectiveFrom)) return "INVALID";
  if (new Date(document.effectiveFrom) > at) return "FUTURE";
  if (document?.effectiveUntil && (!isValidDate(document.effectiveUntil) || new Date(document.effectiveUntil) <= at)) return "EXPIRED";
  return "CURRENT";
};

export const buildLegalDocumentPublicationDryRunReport = ({
  documents = [],
  audits = [],
  at = new Date(),
} = {}) => {
  const now = new Date(at);
  if (!Number.isFinite(now.getTime())) throw new TypeError("at must be a valid date");
  const legacy = documents.filter((document) => !hasStatus(document));
  const records = legacy.map((document) => ({
    document,
    ...classifyLegacyDocument({ document, audits }),
  }));
  const allByVersion = new Map();
  for (const document of documents) {
    const key = versionScopeOf(document);
    const values = allByVersion.get(key) || [];
    values.push(document);
    allByVersion.set(key, values);
  }
  for (const record of records) {
    if ((allByVersion.get(versionScopeOf(record.document)) || []).length > 1) {
      record.proposedStatus = PUBLICATION_STATUS.LEGACY_REVIEW;
      record.reasonCodes = [...new Set([...record.reasonCodes, "DUPLICATE_VERSION_SCOPE"])].sort();
    }
  }

  const publishedCandidates = [
    ...documents.filter((document) => hasStatus(document) && document.publicationStatus === PUBLICATION_STATUS.PUBLISHED),
    ...records.filter((record) => record.proposedStatus === PUBLICATION_STATUS.PUBLISHED).map(({ document }) => document),
  ].filter((document) => document.isActive !== false && document.isDeleted !== true);
  const conflictingIds = new Set();
  for (let left = 0; left < publishedCandidates.length; left += 1) {
    for (let right = left + 1; right < publishedCandidates.length; right += 1) {
      const first = publishedCandidates[left];
      const second = publishedCandidates[right];
      if (scopeOf(first) === scopeOf(second) && dateRangeOverlaps(first, second)) {
        conflictingIds.add(idOf(first));
        conflictingIds.add(idOf(second));
      }
    }
  }
  for (const record of records) {
    if (record.proposedStatus === PUBLICATION_STATUS.PUBLISHED && conflictingIds.has(idOf(record.document))) {
      record.proposedStatus = PUBLICATION_STATUS.LEGACY_REVIEW;
      record.reasonCodes = [...new Set([...record.reasonCodes, "EFFECTIVE_PERIOD_OVERLAP"])].sort();
    }
  }

  const byScope = {};
  for (const { document, proposedStatus } of records) {
    const key = `${scopeOf(document)}:${document?.isActive === false ? "INACTIVE" : "ACTIVE"}:${temporalStateOf(document, now)}`;
    byScope[key] ||= { sectionCode: asString(document?.sectionCode) || "UNKNOWN", documentType: asString(document?.documentType) || "UNKNOWN", isActive: document?.isActive !== false, effectiveState: temporalStateOf(document, now), count: 0 };
    byScope[key].count += 1;
    increment(byScope[key], proposedStatus);
  }

  const publishedByScope = new Set(documents.filter((document) => isPubliclyEffective(document, now)).map(scopeOf));
  const publicImpact = {};
  for (const { document, proposedStatus } of records) {
    const scope = scopeOf(document);
    if (!isCurrentlyApplicable(document, now) || publishedByScope.has(scope)) continue;
    publicImpact[scope] ||= { sectionCode: asString(document?.sectionCode) || "UNKNOWN", documentType: asString(document?.documentType) || "UNKNOWN", excludedLegacyCurrentRecords: 0, proposedPublishedRecords: 0, fallback: ["TERMS", "PRIVACY"].includes(asString(document?.documentType)) ? "STATIC_TERMS_PRIVACY_FALLBACK" : "NO_DYNAMIC_LEGAL_DOCUMENT" };
    publicImpact[scope].excludedLegacyCurrentRecords += 1;
    if (proposedStatus === PUBLICATION_STATUS.PUBLISHED) publicImpact[scope].proposedPublishedRecords += 1;
  }

  const proposals = emptyCounts();
  records.forEach(({ proposedStatus }) => increment(proposals, proposedStatus));
  return {
    mode: "dry-run",
    databaseWrites: 0,
    generatedAt: now.toISOString(),
    summary: {
      documentsScanned: documents.length,
      legacyUnclassified: records.length,
      proposedStatuses: proposals,
      versionConflictRecords: records.filter(({ reasonCodes }) => reasonCodes.includes("DUPLICATE_VERSION_SCOPE")).length,
      effectiveOverlapRecords: records.filter(({ reasonCodes }) => reasonCodes.includes("EFFECTIVE_PERIOD_OVERLAP")).length,
    },
    byScope: Object.values(byScope).sort((left, right) => `${left.sectionCode}:${left.documentType}`.localeCompare(`${right.sectionCode}:${right.documentType}`)),
    publicImpact: Object.values(publicImpact).sort((left, right) => `${left.sectionCode}:${left.documentType}`.localeCompare(`${right.sectionCode}:${right.documentType}`)),
    proposedChanges: records.map(({ document, proposedStatus, reasonCodes }) => ({
      id: idOf(document), sectionCode: asString(document?.sectionCode) || "UNKNOWN", documentType: asString(document?.documentType) || "UNKNOWN", version: asString(document?.version) || "UNKNOWN", currentPublicationStatus: null,
      proposedPublicationStatus: proposedStatus,
      reasonCodes,
      isActive: document?.isActive !== false,
      isDeleted: document?.isDeleted === true,
      effectiveFrom: document?.effectiveFrom || null,
      effectiveUntil: document?.effectiveUntil || null,
    })).sort((left, right) => left.id.localeCompare(right.id)),
  };
};

export const legalDocumentLegacyFilter = Object.freeze({
  $or: [
    { publicationStatus: { $exists: false } },
    { publicationStatus: null },
    { publicationStatus: "" },
  ],
});
