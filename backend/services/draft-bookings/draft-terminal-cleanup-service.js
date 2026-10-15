import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";
import {
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import {
  findReleasableInventoryHoldsByDraftService,
  releaseInventoryHoldService,
} from "../booking/inventory-hold-service.js";
import { releaseDraftCouponClaim } from "../pricing/coupon-service.js";

const SAFE_TERMINAL_PAYMENT_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.FAILED,
  PAYMENT_TRANSACTION_STATUSES.REJECTED,
  PAYMENT_TRANSACTION_STATUSES.CANCELED,
  PAYMENT_TRANSACTION_STATUSES.EXPIRED,
  PAYMENT_TRANSACTION_STATUSES.REFUNDED,
]);

export const createDraftTerminalCleanupService = ({
  findTransactions = ({ draftId }) => PaymentTransaction.find({
    draftBooking: draftId,
    isDeleted: false,
  }).select("_id status"),
  findHolds = findReleasableInventoryHoldsByDraftService,
  releaseHold = releaseInventoryHoldService,
  releaseCouponClaim = releaseDraftCouponClaim,
} = {}) => async ({ draftId, reason, req = null }) => {
  const transactions = await findTransactions({ draftId });
  const unsafeTransaction = transactions.find(
    ({ status }) => !SAFE_TERMINAL_PAYMENT_STATUSES.has(status),
  );

  if (unsafeTransaction) {
    throw new AppError("PAYMENT_OPERATION_IN_PROGRESS", 409, "paymentStatus");
  }

  const holds = await findHolds({ draftBooking: draftId });
  for (const hold of holds) {
    await releaseHold({ holdId: hold._id, reason, req });
  }

  for (const transaction of transactions) {
    await releaseCouponClaim({ paymentTransactionId: transaction._id });
  }

  return {
    holdsReleased: holds.length,
    couponClaimsChecked: transactions.length,
  };
};

export const cleanupDraftTerminalResources =
  createDraftTerminalCleanupService();
