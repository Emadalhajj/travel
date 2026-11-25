import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  CREDIT_APPROVAL_STATUSES,
  CREDIT_APPROVAL_WINDOW_MS,
  CREDIT_RESERVATION_STATUSES,
} from "../../constants/payments/credit-constants.js";

export const isCreditTransaction = (transaction) =>
  String(transaction?.methodCode || "").toUpperCase() ===
  PAYMENT_METHOD_CODES.CREDIT;

export const isPendingCreditRequest = (transaction) =>
  isCreditTransaction(transaction) &&
  transaction?.status === PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL &&
  transaction?.credit?.approvalStatus === CREDIT_APPROVAL_STATUSES.PENDING;

// المهلة مستقلة عن PaymentTransaction.expiresAt حتى لا تمتد بها صلاحية InventoryHold.
export const buildCreditRequest = ({
  termsDays,
  eligibilitySnapshot = null,
  now = new Date(),
}) => ({
  approvalStatus: CREDIT_APPROVAL_STATUSES.PENDING,
  requestedAt: now,
  approvalExpiresAt: new Date(now.getTime() + CREDIT_APPROVAL_WINDOW_MS),
  termsDays,
  eligibilitySnapshot: eligibilitySnapshot
    ? {
        sectionCode: eligibilitySnapshot.sectionCode,
        accountType: eligibilitySnapshot.accountType,
        grantSource: eligibilitySnapshot.grantSource,
        sectionLimit: eligibilitySnapshot.sectionLimit,
        sectionLimitMode: eligibilitySnapshot.sectionLimitMode,
        globalLimitMode: eligibilitySnapshot.globalLimitMode || null,
        termsDays: eligibilitySnapshot.termsDays,
        currency: eligibilitySnapshot.currency,
        createdAt: now,
      }
    : undefined,
  reservation: {
    status: CREDIT_RESERVATION_STATUSES.NONE,
    amount: 0,
    sectionCode: eligibilitySnapshot?.sectionCode || "",
  },
});

export const isCreditRequestExpired = (transaction, now = new Date()) => {
  const deadline = transaction?.credit?.approvalExpiresAt;
  return Boolean(deadline) && new Date(deadline) <= now;
};
