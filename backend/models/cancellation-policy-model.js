import mongoose from "mongoose";
import {
  CANCELLATION_POLICY_ANCHORS,
  CANCELLATION_POLICY_REFUND_TYPES,
  CANCELLATION_POLICY_RESOLUTIONS,
  CANCELLATION_POLICY_SECTION_VALUES,
  CANCELLATION_POLICY_SERVICE_VALUES,
} from "../constants/cancellation/cancellation-policy-constants.js";

const ruleSchema = new mongoose.Schema({
  minimumHoursBefore: { type: Number, min: 0 },
  refundType: { type: String, enum: CANCELLATION_POLICY_REFUND_TYPES, required: true },
  refundValue: { type: Number, min: 0, max: 100 },
  deductVerifiedExternalFees: { type: Boolean, default: false },
  step: { type: String, trim: true, default: "" },
}, { _id: false, strict: true });

const cancellationPolicySchema = new mongoose.Schema({
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 100 },
  nameAr: { type: String, required: true, trim: true, maxlength: 250 },
  nameEn: { type: String, required: true, trim: true, maxlength: 250 },
  version: { type: String, required: true, trim: true, maxlength: 100 },
  isActive: { type: Boolean, default: true },
  sectionCode: { type: String, enum: CANCELLATION_POLICY_SECTION_VALUES, required: true },
  serviceType: { type: String, enum: CANCELLATION_POLICY_SERVICE_VALUES, required: true },
  countryCode: { type: String, uppercase: true, trim: true, default: "", maxlength: 3 },
  supplierId: { type: mongoose.Schema.Types.ObjectId, default: null, ref: "Supplier" },
  productId: { type: mongoose.Schema.Types.ObjectId, default: null },
  effectiveFrom: { type: Date, required: true },
  effectiveTo: { type: Date, default: null },
  anchor: { type: String, enum: CANCELLATION_POLICY_ANCHORS, required: true },
  timezone: { type: String, required: true, trim: true, default: "Asia/Riyadh" },
  windows: { type: [ruleSchema], default: [] },
  noShow: { type: ruleSchema, default: undefined },
  fulfillmentStarted: { type: ruleSchema, default: undefined },
  beforeFulfillmentStep: { type: ruleSchema, default: undefined },
  atOrAfterFulfillmentStep: { type: ruleSchema, default: undefined },
  deductions: { irreversibleSupplierCostsAllowed: { type: Boolean, default: false } },
  supplierCancellation: {
    resolutions: { type: [String], enum: CANCELLATION_POLICY_RESOLUTIONS, default: ["FULL_REFUND", "FREE_RESCHEDULE", "FREE_REPLACEMENT"] },
    customerApprovalRequiredForAlternatives: { type: Boolean, default: true },
  },
  isDeleted: { type: Boolean, default: false },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true, collection: "cancellationpolicies" });

cancellationPolicySchema.index({ code: 1, version: 1 }, { unique: true, name: "cancellation_policy_code_version_unique" });
cancellationPolicySchema.index({ sectionCode: 1, serviceType: 1, isActive: 1, isDeleted: 1, effectiveFrom: -1, effectiveTo: 1 }, { name: "cancellation_policy_effective_lookup" });
cancellationPolicySchema.index({ productId: 1, supplierId: 1, countryCode: 1 }, { name: "cancellation_policy_scope_lookup" });

const mutableFields = new Set(["isActive", "updatedBy", "updatedAt"]);
cancellationPolicySchema.pre("save", function enforceVersionImmutability(next) {
  if (!this.isNew && this.modifiedPaths().some((path) => !mutableFields.has(path))) {
    return next(new Error("CANCELLATION_POLICY_IMMUTABLE"));
  }
  return next();
});
const rejectRuleMutation = function rejectRuleMutation(next) {
  const update = this.getUpdate() || {};
  const keys = Object.entries(update).flatMap(([key, value]) => key.startsWith("$")
    ? Object.keys(value || {}) : [key]);
  if (keys.some((key) => !mutableFields.has(key))) return next(new Error("CANCELLATION_POLICY_IMMUTABLE"));
  return next();
};
cancellationPolicySchema.pre("updateOne", rejectRuleMutation);
cancellationPolicySchema.pre("updateMany", rejectRuleMutation);
cancellationPolicySchema.pre("findOneAndUpdate", rejectRuleMutation);

export default mongoose.model("CancellationPolicy", cancellationPolicySchema);
