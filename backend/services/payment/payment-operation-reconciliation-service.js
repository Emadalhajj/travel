import { randomUUID } from "node:crypto";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import {
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import {
  PAYMENT_TRANSACTION_EVENT_CODES,
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";
import { mapWithConcurrency } from "../../utils/async/mapWithConcurrency.js";
import { getPaymentProviderByIdService } from "./payment-provider-service.js";
import { verifyProviderFinancialOperation } from "./providers/payment-provider-factory.js";
import { updatePaymentTransactionStatusService } from "./paymentTransaction-service.js";
import { completeProviderPaymentService } from "./complete-provider-payment-service.js";
import { appendConfirmedFinancialEvent, buildFinancialOperationTransition } from "./payment-financial-event-service.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../constants/payments/payment-financial-events.js";
import { releaseDraftCouponClaim } from "../pricing/coupon-service.js";

const ACTIVE_STATUSES = ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"];
const DEFAULT_STALE_MS = 60_000;
const DEFAULT_LEASE_MS = 5 * 60_000;
const CONCURRENCY = 5;

const findStaleOperations = async ({ recoveryNow, staleMs, limit }) =>
  PaymentTransaction.find({
    isDeleted: false,
    "financialOperation.status": { $in: ACTIVE_STATUSES },
    "financialOperation.startedAt": {
      $lte: new Date(recoveryNow.getTime() - staleMs),
    },
  })
    .select("+financialOperation +financialEvents")
    .sort({ "financialOperation.startedAt": 1, _id: 1 })
    .limit(limit);

export const createOperationLeaseClaim = ({
  PaymentTransactionModel = PaymentTransaction,
} = {}) => ({ transactionId, recoveryNow, leaseMs, leaseId }) =>
  PaymentTransactionModel.findOneAndUpdate(
    {
      _id: transactionId,
      isDeleted: false,
      "financialOperation.status": { $in: ACTIVE_STATUSES },
      $or: [
        { "financialOperation.reconciliationLeaseId": { $in: [null, ""] } },
        { "financialOperation.reconciliationLeaseExpiresAt": null },
        {
          "financialOperation.reconciliationLeaseExpiresAt": {
            $lte: recoveryNow,
          },
        },
      ],
    },
    {
      $set: {
        "financialOperation.reconciliationLeaseId": leaseId,
        "financialOperation.reconciliationLeaseExpiresAt": new Date(
          recoveryNow.getTime() + leaseMs,
        ),
        "financialOperation.reconciliationLastAttemptAt": recoveryNow,
      },
      $inc: { "financialOperation.reconciliationAttempts": 1 },
    },
    { new: true },
  ).select("+financialOperation +financialEvents");

const claimOperationLease = createOperationLeaseClaim();

const updateOperation = ({ transactionId, key, leaseId, status, result, error }) =>
  PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      "financialOperation.key": key,
      "financialOperation.reconciliationLeaseId": leaseId,
      "financialOperation.status": { $in: ACTIVE_STATUSES },
    },
    buildFinancialOperationTransition({
        status,
        completedAt: ["SUCCEEDED", "FAILED"].includes(status)
          ? new Date()
          : null,
        ...((result?.operationReference || result?.providerReference) ? {
          providerOperationReference: result.operationReference || result.providerReference,
        } : {}),
        lastError: String(
          error?.code || error?.message || error || "",
        ).slice(0, 1000),
        reconciliationLeaseId: "",
        reconciliationLeaseExpiresAt: null,
    }),
    { new: true },
  ).select("+financialOperation");

const buildProviderConfig = (provider) => ({
  environment: provider.environment,
  baseUrl: provider.baseUrl,
  credentials: provider.credentials || {},
});

export const createPaymentOperationReconciliationServiceLayer = ({
  findStale = findStaleOperations,
  claimLease = claimOperationLease,
  setOperation = updateOperation,
  getProvider = getPaymentProviderByIdService,
  verifyOperation = verifyProviderFinancialOperation,
  transitionStatus = updatePaymentTransactionStatusService,
  completePayment = completeProviderPaymentService,
  appendFinancialEvent = appendConfirmedFinancialEvent,
  releaseCouponClaim = releaseDraftCouponClaim,
  createLeaseId = randomUUID,
} = {}) => {
  const reconcileOne = async ({ transaction, recoveryNow, leaseMs, req }) => {
    const leaseId = createLeaseId();
    const claimed = await claimLease({
      transactionId: transaction._id,
      recoveryNow,
      leaseMs,
      leaseId,
    });
    if (!claimed) return { status: "skipped_locked", transactionId: transaction._id };

    const operation = claimed.financialOperation;
    try {
      const provider = await getProvider({
        providerId: claimed.paymentProvider,
        exposeCredentials: true,
      });
      const result = await verifyOperation({
        providerCode: claimed.providerCode || provider.code,
        operationType: operation.type,
        referencedPaymentId: claimed.providerReference,
        providerOperationReference: operation.providerOperationReference,
        operationKey: operation.key,
        providerConfig: buildProviderConfig(provider),
      });
      const outcome = String(result?.operationStatus || "UNKNOWN").toUpperCase();

      if (!["SUCCESS", "FAILED", "PENDING"].includes(outcome)) {
        await setOperation({
          transactionId: claimed._id,
          key: operation.key,
          leaseId,
          status: "UNKNOWN",
          result,
          error: "Provider operation outcome is unknown",
        });
        return { status: "unknown", transactionId: claimed._id };
      }

      if (outcome === "PENDING") {
        if (
          operation.type === "REFUND" &&
          claimed.status !== PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING
        ) {
          await transitionStatus({
            transactionId: claimed._id,
            toStatus: PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
            source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
            eventCode: PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
            message: "Provider refund remains pending reconciliation",
            providerResult: result,
          });
        }
        await setOperation({
          transactionId: claimed._id,
          key: operation.key,
          leaseId,
          status: "PROVIDER_PENDING",
          result,
        });
        return { status: "pending", transactionId: claimed._id };
      }

      const succeeded = outcome === "SUCCESS";
      let targetStatus = operation.previousStatus;
      let eventCode = PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED;
      if (succeeded && operation.type === "CAPTURE") {
        targetStatus = PAYMENT_TRANSACTION_STATUSES.CAPTURED;
        eventCode = PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CAPTURED;
      } else if (succeeded && operation.type === "REFUND") {
        const captured = (claimed.financialEvents || [])
          .filter((event) => event.type === FINANCIAL_EVENT_TYPES.CAPTURE)
          .reduce((sum, event) => sum + Number(event.amount || 0), 0);
        const refunded = (claimed.financialEvents || [])
          .filter((event) => event.type === FINANCIAL_EVENT_TYPES.REFUND)
          .reduce((sum, event) => sum + Number(event.amount || 0), 0);
        const remaining = Math.max(0, (captured || Number(claimed.amount || 0)) - refunded);
        const confirmedAmount = Number(result?.amount || operation.amount || 0);
        targetStatus = confirmedAmount < remaining
          ? PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED
          : PAYMENT_TRANSACTION_STATUSES.REFUNDED;
        eventCode = PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_REFUNDED;
      } else if (succeeded && operation.type === "CANCEL") {
        targetStatus = PAYMENT_TRANSACTION_STATUSES.CANCELED;
        eventCode = PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CANCELED;
      }

      if (succeeded && ["CAPTURE", "REFUND"].includes(operation.type)) {
        if (!result?.timestamp) {
          throw new Error("Confirmed recovered financial operation has no provider occurrence timestamp");
        }
        await appendFinancialEvent({
          transactionId: claimed._id,
          operationKey: operation.key,
          type: operation.type === "CAPTURE"
            ? FINANCIAL_EVENT_TYPES.CAPTURE
            : FINANCIAL_EVENT_TYPES.REFUND,
          amount: result.amount || operation.amount,
          currency: result.currency || operation.currency,
          occurredAt: result.timestamp,
          evidenceSource: FINANCIAL_EVIDENCE_SOURCES.RECONCILIATION,
          providerReference: result.operationReference || result.providerReference || claimed.providerReference,
          ...(operation.type === "REFUND" ? { componentAllocations: operation.componentAllocations } : {}),
        });
      }

      if (claimed.status !== targetStatus) {
        await transitionStatus({
          transactionId: claimed._id,
          toStatus: targetStatus,
          source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
          eventCode,
          message: succeeded
            ? `Provider ${operation.type.toLowerCase()} reconciled successfully`
            : `Provider ${operation.type.toLowerCase()} failed; prior state restored`,
          providerResult: result,
          providerReference:
            operation.type === "REFUND"
              ? undefined
              : result?.providerReference || undefined,
          req,
        });
      }

      await setOperation({
        transactionId: claimed._id,
        key: operation.key,
        leaseId,
        status: succeeded ? "SUCCEEDED" : "FAILED",
        result,
        error: succeeded ? null : "Provider operation failed",
      });

      if (!succeeded && operation.type === "CAPTURE") {
        await releaseCouponClaim({ paymentTransactionId: claimed._id });
      }

      if (
        succeeded &&
        operation.type === "CAPTURE" &&
        claimed.draftBooking
      ) {
        await completePayment({ transactionId: claimed._id, req });
      }
      return {
        status: succeeded ? "succeeded" : "failed",
        transactionId: claimed._id,
      };
    } catch (error) {
      await setOperation({
        transactionId: claimed._id,
        key: operation.key,
        leaseId,
        status: "UNKNOWN",
        error,
      });
      return {
        status: "unknown",
        transactionId: claimed._id,
        error: error?.message || "Provider reconciliation failed",
      };
    }
  };

  const reconcile = async ({
    recoveryNow = new Date(),
    staleMs = DEFAULT_STALE_MS,
    leaseMs = DEFAULT_LEASE_MS,
    limit = 100,
    req = null,
  } = {}) => {
    const transactions = await findStale({ recoveryNow, staleMs, limit });
    const results = await mapWithConcurrency(transactions, CONCURRENCY, (transaction) =>
      reconcileOne({ transaction, recoveryNow, leaseMs, req }),
    );
    return {
      processed: results.length,
      succeeded: results.filter(({ status }) => status === "succeeded").length,
      pending: results.filter(({ status }) => status === "pending").length,
      failed: results.filter(({ status }) => status === "failed").length,
      unknown: results.filter(({ status }) => status === "unknown").length,
      skipped: results.filter(({ status }) => status === "skipped_locked").length,
      results,
    };
  };

  return { reconcileProviderOperationsService: reconcile };
};

const services = createPaymentOperationReconciliationServiceLayer();
export const reconcileProviderOperationsService =
  services.reconcileProviderOperationsService;
