import mongoose from "mongoose";

const acceptedLegalDocumentVersionSchema = new mongoose.Schema({
  documentType: { type: String, required: true },
  version: { type: String, required: true },
}, { _id: false, strict: true });

const policyRuleSchema = new mongoose.Schema({
  minimumHoursBefore: { type: Number, min: 0 },
  refundType: { type: String, required: true },
  refundValue: { type: Number, min: 0, max: 100 },
  step: { type: String, default: "" },
}, { _id: false, strict: true });

export const cancellationPolicySnapshotSchema = new mongoose.Schema({
  policyCode: { type: String, required: true },
  policyId: { type: String, default: "" },
  resolutionSource: { type: String, enum: ["", "ADMIN_POLICY", "LEGACY_REGISTRY"], default: "" },
  version: { type: String, required: true },
  serviceType: { type: String, required: true },
  anchor: { type: String, required: true },
  anchorAt: { type: Date, default: null },
  timezone: { type: String, default: "Asia/Riyadh" },
  windows: { type: [policyRuleSchema], default: [] },
  noShow: { type: policyRuleSchema, default: undefined },
  fulfillmentStarted: { type: policyRuleSchema, default: undefined },
  beforeFulfillmentStep: { type: policyRuleSchema, default: undefined },
  atOrAfterFulfillmentStep: { type: policyRuleSchema, default: undefined },
  deductions: {
    irreversibleSupplierCostsAllowed: { type: Boolean, default: false },
  },
  supplierCancellation: {
    resolutions: { type: [String], default: [] },
    customerApprovalRequiredForAlternatives: { type: Boolean, default: true },
  },
  capturedAt: { type: Date, required: true },
}, { _id: false, strict: true });

export const componentCancellationPolicySnapshotSchema = new mongoose.Schema({
  sourceType: { type: String, required: true },
  sourceId: { type: String, default: "" },
  serviceType: { type: String, required: true },
  labelAr: { type: String, default: "" },
  labelEn: { type: String, default: "" },
  policy: { type: cancellationPolicySnapshotSchema, required: true },
}, { _id: false, strict: true });

export const termsAcceptanceSchema = new mongoose.Schema({
  accepted: { type: Boolean, default: false },
  acceptedAt: { type: Date, default: null },
  termsVersion: { type: String, default: "" },
  privacyVersion: { type: String, default: "" },
  cancellationPolicyVersions: { type: [String], default: [] },
  legalDocumentVersions: {
    type: [acceptedLegalDocumentVersionSchema],
    default: [],
  },
  locale: { type: String, enum: ["ar", "en"], default: "ar" },
  evidenceHash: { type: String, default: "" },
  ipAddress: { type: String, maxlength: 128, default: "" },
  userAgent: { type: String, maxlength: 512, default: "" },
}, { _id: false, strict: true });
