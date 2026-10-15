import mongoose from "mongoose";
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from "../../constants/currencies.js";

const nightlyAllocationSchema = new mongoose.Schema({
  date: { type: String, required: true },
  rooms: { type: Number, min: 1, required: true },
  weight: { type: Number, min: 0, required: true },
  allocatedAmount: { type: Number, min: 0, required: true },
  currency: { type: String, enum: SUPPORTED_CURRENCIES, default: DEFAULT_CURRENCY },
}, { _id: false, strict: true });

export const componentPricingSnapshotSchema = new mongoose.Schema({
  sourceType: { type: String, required: true },
  sourceId: { type: String, default: "" },
  serviceType: { type: String, required: true },
  allocationWeight: { type: Number, min: 0, max: 100, default: null },
  grossAllocated: { type: Number, min: 0, required: true },
  adminDiscountAllocated: { type: Number, min: 0, required: true },
  couponDiscountAllocated: { type: Number, min: 0, required: true },
  netAllocated: { type: Number, min: 0, required: true },
  taxAllocated: { type: Number, min: 0, required: true },
  finalAllocated: { type: Number, min: 0, required: true },
  currency: { type: String, enum: SUPPORTED_CURRENCIES, default: DEFAULT_CURRENCY },
  breakdown: {
    nightlyAllocation: { type: [nightlyAllocationSchema], default: undefined },
  },
}, { _id: false, strict: true });
