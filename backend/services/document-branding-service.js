import DocumentBranding from "../models/document-branding-model.js";
import { createAuditLog } from "./audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../constants/audit/audit-entities.js";

export const DOCUMENT_BRANDING_FIELDS = Object.freeze([
  "companyNameAr", "companyNameEn", "addressAr", "addressEn",
  "phone", "whatsapp", "email", "website",
  "commercialRegistrationNumber", "taxNumber",
  "logoDataUrl", "stampDataUrl", "signatureDataUrl", "qrValue",
  "showLogo", "showQr", "showStamp", "showSignature",
]);

export const DEFAULT_BRANDING = Object.freeze({
  companyNameAr: "",
  companyNameEn: "",
  addressAr: "",
  addressEn: "",
  phone: "",
  whatsapp: "",
  email: "",
  website: "",
  commercialRegistrationNumber: "",
  taxNumber: "",
  logoDataUrl: "",
  stampDataUrl: "",
  signatureDataUrl: "",
  qrValue: "",
  showLogo: true,
  showQr: true,
  showStamp: false,
  showSignature: false,
});

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const PNG_IEND = Buffer.from("0000000049454e44ae426082", "hex");

const invalidImage = (label, message = `${label} must contain a valid PNG or JPEG image`) => {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
};

export const validateBrandingImageDataUrl = (imageDataUrl, label = "Image") => {
  if (!imageDataUrl) return;
  if (typeof imageDataUrl !== "string") throw invalidImage(label);
  if (Buffer.byteLength(imageDataUrl, "utf8") > 2.8 * 1024 * 1024) {
    throw invalidImage(label, `${label} must not exceed 2 MB`);
  }
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(imageDataUrl);
  if (!match || match[2].length % 4 !== 0) throw invalidImage(label);
  const [, type, encoded] = match;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.toString("base64") !== encoded) throw invalidImage(label);
  if (bytes.length > 2 * 1024 * 1024) throw invalidImage(label, `${label} must not exceed 2 MB`);

  const validPng = type.toLowerCase() === "png" &&
    bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) &&
    bytes.subarray(-PNG_IEND.length).equals(PNG_IEND);
  const validJpeg = type.toLowerCase() === "jpeg" &&
    bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  if (!validPng && !validJpeg) throw invalidImage(label);
};

export const validateLogoDataUrl = (value) =>
  validateBrandingImageDataUrl(value, "Logo");

const toPlainBranding = (branding) => (
  typeof branding?.toObject === "function"
    ? branding.toObject({ virtuals: false, getters: false })
    : branding || {}
);

export const projectDocumentBranding = (branding) => {
  const source = toPlainBranding(branding);
  return DOCUMENT_BRANDING_FIELDS.reduce((result, field) => {
    result[field] = source[field] ?? DEFAULT_BRANDING[field];
    return result;
  }, {});
};

// Confirmation documents may be generated after the Booking confirmation
// request has committed. Keep the renderer-facing identity immutable on that
// booking instead of looking up mutable company settings in a later worker.
export const buildDocumentIssuerIdentitySnapshot = (branding) => {
  const projected = projectDocumentBranding(branding || DEFAULT_BRANDING);
  return DOCUMENT_BRANDING_FIELDS.reduce((snapshot, field) => {
    snapshot[field] = projected[field];
    return snapshot;
  }, {});
};

export const buildDocumentBrandingAuditSnapshot = (branding) => {
  const projected = projectDocumentBranding(branding);
  const { logoDataUrl, stampDataUrl, signatureDataUrl, ...safe } = projected;
  return {
    ...safe,
    hasLogo: Boolean(logoDataUrl),
    hasStamp: Boolean(stampDataUrl),
    hasSignature: Boolean(signatureDataUrl),
  };
};

export const getDocumentBrandingService = async ({ dependencies = {} } = {}) => {
  const findBranding = dependencies.findBranding || (() => (
    DocumentBranding.findOne({ key: "default" }).lean()
  ));
  const branding = await findBranding();
  return projectDocumentBranding(branding || DEFAULT_BRANDING);
};

// Server-side document renderers consume this bounded issuer DTO. It is not
// exposed through a public route; the existing branding endpoint is admin-only.
export const getDocumentIssuerIdentityService = getDocumentBrandingService;

export const updateDocumentBrandingService = async ({
  data,
  userId,
  req = null,
  dependencies = {},
}) => {
  validateLogoDataUrl(data.logoDataUrl);
  validateBrandingImageDataUrl(data.stampDataUrl, "Stamp");
  validateBrandingImageDataUrl(data.signatureDataUrl, "Signature");
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
    const error = new Error("Invalid company email address");
    error.statusCode = 400;
    throw error;
  }
  if (data.website) {
    try {
      new URL(data.website);
    } catch (_error) {
      const error = new Error("Invalid company website URL");
      error.statusCode = 400;
      throw error;
    }
  }
  const findBranding = dependencies.findBranding || (() => (
    DocumentBranding.findOne({ key: "default" }).lean()
  ));
  const persistBranding = dependencies.persistBranding || ((filter, update, options) => (
    DocumentBranding.findOneAndUpdate(filter, update, options).lean()
  ));
  const createAudit = dependencies.createAudit || createAuditLog;
  const before = await findBranding();
  const update = Object.fromEntries(
    DOCUMENT_BRANDING_FIELDS
      .filter((key) => data[key] !== undefined)
      .map((key) => [key, data[key]]),
  );
  update.updatedBy = userId || null;
  const branding = await persistBranding(
    { key: "default" },
    { $set: update, $setOnInsert: { key: "default" } },
    { new: true, upsert: true, runValidators: true },
  );
  const beforeSnapshot = before ? buildDocumentBrandingAuditSnapshot(before) : null;
  const afterSnapshot = buildDocumentBrandingAuditSnapshot(branding);
  await createAudit({
    req,
    action: before ? AUDIT_ACTIONS.UPDATE : AUDIT_ACTIONS.CREATE,
    entity: AUDIT_ENTITIES.DOCUMENT_BRANDING,
    entityId: branding._id,
    before: beforeSnapshot,
    after: afterSnapshot,
    metadata: {
      module: "document_branding",
      logoChanged: Boolean(beforeSnapshot?.hasLogo) !== afterSnapshot.hasLogo ||
        Boolean(data.logoDataUrl !== undefined && data.logoDataUrl !== before?.logoDataUrl),
      stampChanged: Boolean(beforeSnapshot?.hasStamp) !== afterSnapshot.hasStamp ||
        Boolean(data.stampDataUrl !== undefined && data.stampDataUrl !== before?.stampDataUrl),
      signatureChanged: Boolean(beforeSnapshot?.hasSignature) !== afterSnapshot.hasSignature ||
        Boolean(data.signatureDataUrl !== undefined && data.signatureDataUrl !== before?.signatureDataUrl),
    },
  });
  return projectDocumentBranding(branding);
};
