import mongoose from "mongoose";
import { SUPPORTED_CURRENCIES } from "../../constants/currencies.js";

const exchangeRateSchema = new mongoose.Schema({
  fromCurrency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
  toCurrency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
  rate: { type: mongoose.Schema.Types.Decimal128, required: true },
  source: { type: String, enum: ["MANUAL"], required: true },
  sourceReference: { type: String, trim: true, maxlength: 200, required: true },
  validFrom: { type: Date, required: true },
  validUntil: { type: Date, required: true },
  isActive: { type: Boolean, default: true, required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true });

// Global administrative policy, distinct from service selling currencies.
const paymentCurrencySettingsSchema = new mongoose.Schema({
  _id: { type: String, default: "global" },
  enabledCurrencies: { type: [{ type: String, enum: SUPPORTED_CURRENCIES }], required: true },
  defaultCurrency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  exchangeRates: { type: [exchangeRateSchema], default: [] },
  monitoringLease: {
    owner: { type: String, default: "", select: false },
    expiresAt: { type: Date, default: null, select: false },
    fence: { type: Number, default: 0, select: false },
  },
}, { timestamps: true });

export default mongoose.model("PaymentCurrencySettings", paymentCurrencySettingsSchema);
