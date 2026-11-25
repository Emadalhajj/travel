import mongoose from "mongoose";
import { SUPPORTED_CURRENCIES } from "../../constants/currencies.js";

/*
 * Fast, per-currency balance projection. It is always updated in the same
 * MongoDB transaction as its immutable ledger row; it is not a substitute
 * for the ledger and is deliberately unrelated to CreditAccount.
 */
const advanceBalanceAccountSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, uppercase: true, trim: true },
    availableAmount: { type: Number, default: 0, min: 0 },
    reservedAmount: { type: Number, default: 0, min: 0 },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

advanceBalanceAccountSchema.index({ user: 1, currency: 1 }, { unique: true });

export default mongoose.model("AdvanceBalanceAccount", advanceBalanceAccountSchema);
