import mongoose from "mongoose";
import { SUPPORTED_CURRENCIES, DEFAULT_CURRENCY } from "../../constants/currencies.js";
import {
  FULFILLMENT_STATUS,
  FULFILLMENT_STATUS_VALUES,
} from "../../constants/booking/booking-fulfillment.js";

export const componentFulfillmentStateSchema = new mongoose.Schema({
  sourceType: { type: String, required: true, trim: true, uppercase: true },
  sourceId: { type: String, required: true, trim: true },
  serviceType: { type: String, required: true, trim: true, uppercase: true },
  currentStep: { type: String, required: true, trim: true, uppercase: true },
  status: {
    type: String,
    enum: FULFILLMENT_STATUS_VALUES,
    default: FULFILLMENT_STATUS.PENDING,
  },
  startedAt: { type: Date, default: null },
  updatedAt: { type: Date, required: true },
}, { _id: false, strict: true });

export const cancellationCostEvidenceSchema = new mongoose.Schema({
  sourceType: { type: String, required: true, trim: true, uppercase: true },
  sourceId: { type: String, required: true, trim: true },
  serviceType: { type: String, required: true, trim: true, uppercase: true },
  assessmentStatus: { type: String, enum: ["PENDING", "CONFIRMED"], required: true },
  externalFees: { type: Number, min: 0, required: true },
  supplierCosts: { type: Number, min: 0, required: true },
  currency: { type: String, enum: SUPPORTED_CURRENCIES, default: DEFAULT_CURRENCY },
  evidenceReference: { type: String, trim: true, maxlength: 512, default: "" },
  operationKey: { type: String, trim: true, maxlength: 200, required: true },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  recordedAt: { type: Date, required: true },
}, { _id: false, strict: true });
