import mongoose from "mongoose";
import {
  SALES_ATTRIBUTION_VERSION,
  SALES_CHANNEL_VALUES,
} from "../../constants/booking/sales-attribution.js";

const salesAgentSnapshotSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  displayName: { type: String, trim: true, default: "" },
  email: { type: String, trim: true, lowercase: true, default: "" },
}, { _id: false });

export const salesAttributionSchema = new mongoose.Schema({
  version: { type: Number, default: SALES_ATTRIBUTION_VERSION, immutable: true },
  channel: { type: String, enum: SALES_CHANNEL_VALUES, required: true, immutable: true },
  salesAgent: { type: salesAgentSnapshotSchema, default: null, immutable: true },
  bookingOwnerUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  recordCreatorUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  capturedAt: { type: Date, required: true, immutable: true },
}, { _id: false });
