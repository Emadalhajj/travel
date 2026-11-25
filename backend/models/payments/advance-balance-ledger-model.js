import mongoose from "mongoose";
import { SUPPORTED_CURRENCIES } from "../../constants/currencies.js";
import {
  ADVANCE_BALANCE_DIRECTION_VALUES,
  ADVANCE_BALANCE_ENTRY_TYPE_VALUES,
} from "../../constants/payments/advance-balance-constants.js";

/* Immutable audit trail. Corrections must post a compensating row, never
 * mutate or delete a financial movement. */
const advanceBalanceLedgerSchema = new mongoose.Schema(
  {
    account: { type: mongoose.Schema.Types.ObjectId, ref: "AdvanceBalanceAccount", required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true, uppercase: true, trim: true },
    amount: { type: Number, required: true, min: 0.01 },
    direction: { type: String, enum: ADVANCE_BALANCE_DIRECTION_VALUES, required: true },
    entryType: { type: String, enum: ADVANCE_BALANCE_ENTRY_TYPE_VALUES, required: true },
    operationKey: { type: String, required: true, trim: true, unique: true },
    sourceType: { type: String, required: true, trim: true, uppercase: true },
    sourceId: { type: String, default: "", trim: true },
    paymentTransaction: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentTransaction", default: null, index: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", default: null, index: true },
    creditTransaction: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentTransaction", default: null, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    note: { type: String, default: "", trim: true, maxlength: 500 },
  },
  { timestamps: true },
);

advanceBalanceLedgerSchema.index({ user: 1, currency: 1, createdAt: -1, _id: -1 });
advanceBalanceLedgerSchema.index({ account: 1, createdAt: -1, _id: -1 });

advanceBalanceLedgerSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "findByIdAndUpdate"], function immutableLedger(next) {
  next(new Error("Advance balance ledger entries are immutable"));
});

export default mongoose.model("AdvanceBalanceLedger", advanceBalanceLedgerSchema);
