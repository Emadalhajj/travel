import path from "path";

export const LEGACY_DOCUMENT_FIELDS = Object.freeze([
  ["travelers", "passportImage", "PASSPORT"],
  ["travelers", "personalPhoto", "PERSONAL_PHOTO"],
  ["travelers", "vaccinationCertificate", "VACCINATION_CERTIFICATE"],
  ["travelers", "visaAttachment", "VISA_ATTACHMENT"],
  ["pilgrims", "passportImage", "PASSPORT"],
  ["pilgrims", "personalPhoto", "PERSONAL_PHOTO"],
  ["pilgrims", "vaccinationCertificate", "VACCINATION_CERTIFICATE"],
  ["pilgrims", "visaAttachment", "VISA_ATTACHMENT"],
  ["hosts", "idImage", "HOST_ID"],
  ["hosts", "nationalAddressImage", "HOST_NATIONAL_ADDRESS"],
]);

const authoritative = /\/api\/private-files\/draft-documents\/[a-f\d]{24}$/i;
const privateLegacy = /^\/api\/private-files\/drafts\/([a-f\d]{24})\/([^/]+)$/i;
const uploadLegacy = /^\/?uploads\/draft-bookings\/([^/]+)$/i;
const safeStorageName = (value) => {
  const name = path.basename(String(value || ""));
  return name && name === value && ![".", ".."].includes(name) ? name : null;
};

export const collectLegacyReferences = (entity = {}) => {
  const references = [];
  for (const [collection, field, documentType] of LEGACY_DOCUMENT_FIELDS) {
    for (const [index, item] of (Array.isArray(entity[collection]) ? entity[collection] : []).entries()) {
      const value = String(item?.[field] || "").trim();
      if (value) references.push({ path: `${collection}.${index}.${field}`, value, documentType });
    }
  }
  return references;
};

export const parseLegacyDocumentReference = (value) => {
  if (authoritative.test(value)) return { status: "AUTHORITATIVE" };
  const privateMatch = String(value).match(privateLegacy);
  const uploadMatch = String(value).match(uploadLegacy);
  const storageName = safeStorageName(privateMatch?.[2] || uploadMatch?.[1]);
  if (!storageName) return { status: "MALFORMED" };
  return { status: "LEGACY", storageName, legacyDraftId: privateMatch?.[1] || null };
};

export const collectAuthoritativeDocumentIds = (entities = []) => {
  const ids = new Set();
  for (const entity of entities) {
    for (const reference of collectLegacyReferences(entity)) {
      const match = String(reference.value).match(authoritative);
      const id = match?.[0]?.match(/[a-f\d]{24}$/i)?.[0];
      if (id) ids.add(id);
    }
  }
  return ids;
};

export const buildLegacyDocumentPlan = async ({
  drafts = [], bookings = [], existingDocuments = [], fileExists = async () => false,
} = {}) => {
  const documentByKey = new Map(existingDocuments.map((item) =>
    [`${item.ownerType}:${item.ownerId}:${item.storageName}`, item]));
  const existing = new Set(documentByKey.keys());
  const actionByKey = new Map();
  const report = { actions: [], skipped: [], missing: [], ambiguous: [], malformed: [] };
  for (const [ownerType, entities] of [["DRAFT_BOOKING", drafts], ["BOOKING", bookings]]) {
    for (const entity of entities) {
      const ownerId = String(entity._id);
      const actorId = String(entity.user?._id || entity.user || entity.createdBy || "");
      const byStorage = new Map();
      for (const reference of collectLegacyReferences(entity)) {
        const parsed = parseLegacyDocumentReference(reference.value);
        if (parsed.status === "AUTHORITATIVE") { report.skipped.push({ ownerType, ownerId, ...reference }); continue; }
        if (parsed.status === "MALFORMED") { report.malformed.push({ ownerType, ownerId, ...reference }); continue; }
        if (!actorId) { report.ambiguous.push({ ownerType, ownerId, reason: "OWNER_ACTOR_UNKNOWN", ...reference }); continue; }
        const previousType = byStorage.get(parsed.storageName);
        if (previousType && previousType !== reference.documentType) {
          const conflictingKey = `${ownerType}:${ownerId}:${parsed.storageName}`;
          const previousAction = actionByKey.get(conflictingKey);
          if (previousAction) {
            report.actions = report.actions.filter((item) => item !== previousAction);
            actionByKey.delete(conflictingKey);
            existing.delete(conflictingKey);
          }
          byStorage.set(parsed.storageName, "__AMBIGUOUS__");
          report.ambiguous.push({ ownerType, ownerId, reason: "CONFLICTING_DOCUMENT_TYPES", ...reference });
          continue;
        }
        if (previousType === "__AMBIGUOUS__") {
          report.ambiguous.push({ ownerType, ownerId, reason: "CONFLICTING_DOCUMENT_TYPES", ...reference });
          continue;
        }
        byStorage.set(parsed.storageName, reference.documentType);
        if (!(await fileExists(parsed.storageName))) {
          report.missing.push({ ownerType, ownerId, storageName: parsed.storageName, ...reference });
          continue;
        }
        const key = `${ownerType}:${ownerId}:${parsed.storageName}`;
        if (actionByKey.has(key)) {
          actionByKey.get(key).paths.push(reference.path);
          continue;
        }
        if (existing.has(key)) {
          const existingDocument = documentByKey.get(key);
          if (existingDocument?._id) {
            const action = { ownerType, ownerId, actorId, storageName: parsed.storageName,
              originalName: parsed.storageName, documentType: reference.documentType,
              legacyReference: reference.value, paths: [reference.path],
              existingDocumentId: String(existingDocument._id) };
            actionByKey.set(key, action);
            report.actions.push(action);
          } else {
            report.skipped.push({ ownerType, ownerId, storageName: parsed.storageName, ...reference });
          }
          continue;
        }
        existing.add(key);
        const action = { ownerType, ownerId, actorId, storageName: parsed.storageName,
          originalName: parsed.storageName, documentType: reference.documentType,
          legacyReference: reference.value, paths: [reference.path] };
        actionByKey.set(key, action);
        report.actions.push(action);
      }
    }
  }
  return report;
};

export const buildOrphanSweepPlan = ({
  files = [], documents = [], referencedDocumentIds = [], now = Date.now(),
  safetyAgeMs, storageRoot,
}) => {
  if (!Number.isFinite(safetyAgeMs) || safetyAgeMs <= 0) throw new TypeError("A positive safetyAgeMs is required");
  const root = path.resolve(storageRoot);
  const referencedIds = new Set([...referencedDocumentIds].map(String));
  const attachedDocuments = documents.filter((item) => referencedIds.has(String(item._id)));
  const unattachedDocuments = documents.filter((item) => !referencedIds.has(String(item._id)));
  const oldUnattachedDocuments = unattachedDocuments.filter((item) =>
    now - new Date(item.createdAt || 0).getTime() >= safetyAgeMs);
  const recentUnattachedDocuments = unattachedDocuments.filter((item) =>
    now - new Date(item.createdAt || 0).getTime() < safetyAgeMs);
  const attachedStorage = new Set(attachedDocuments.map((item) => item.storageName));
  const recentUnattachedStorage = new Set(recentUnattachedDocuments.map((item) => item.storageName));
  const available = new Set(files.map((item) => item.storageName));
  const candidates = [];
  const recent = [];
  const outside = [];
  for (const file of files) {
    const resolved = path.resolve(root, String(file.storageName || ""));
    if (!resolved.startsWith(`${root}${path.sep}`)) { outside.push(file); continue; }
    if (attachedStorage.has(file.storageName)) continue;
    if (recentUnattachedStorage.has(file.storageName)) { recent.push(file); continue; }
    if (now - Number(file.mtimeMs || 0) < safetyAgeMs) recent.push(file);
    else candidates.push(file);
  }
  return {
    candidates, recent, outside,
    unattachedDocuments: oldUnattachedDocuments,
    recentUnattachedDocuments,
    brokenReferences: attachedDocuments.filter((item) => !available.has(item.storageName)),
  };
};
