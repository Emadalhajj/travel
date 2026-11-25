import crypto from "node:crypto";
import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Notification from "../../models/notification-model.js";
import AppError from "../../utils/AppError.js";
import {
  acquirePaymentBookingConversionLockService,
  findPaymentTransactionsForRecoveryService,
  findPaymentTransactionService,
  recordBookingConversionFailureService,
  recordPaymentTransactionEventService,
  releasePaymentBookingConversionLockService,
  updatePaymentTransactionStatusService,
} from "./paymentTransaction-service.js";
import {
  findInventoryHoldByPaymentTransactionService,
  findInventoryHoldsForRecoveryService,
  getInventoryHoldForCommitService,
  releaseInventoryHoldService,
} from "../booking/inventory-hold-service.js";
import {
  convertDraftToBooking,
  expireOldDraftBookings,
} from "../draft-bookings/draft-booking-service.js";
import {
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import {
  PAYMENT_TRANSACTION_EVENT_CODES,
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import {
  sendPaidPendingBookingNotification,
  sendPaymentReceivedNotification,
} from "../notifications/payment-notification-service.js";
import { sendBookingConfirmedNotification } from "../notifications/booking-notification-service.js";
import { mapWithConcurrency } from "../../utils/async/mapWithConcurrency.js";
import { fulfillExternalFlight } from "../trips/external-flight-fulfillment-service.js";
import { reconcileProviderOperationsService } from "./payment-operation-reconciliation-service.js";
import { createPaymentReference } from "./payment-checkout-service.js";
import { serviceDocumentFileExists } from "../operations/service-document-storage-service.js";
import { releaseDraftCouponClaim } from "../pricing/coupon-service.js";
import {
  ensureBookingConfirmationDocument,
  ensureBookingConfirmationDocumentBestEffort,
} from "../booking/booking-confirmation-document-service.js";
import { deliverBookingConfirmationDocumentEmail } from "../operations/booking-service-document-service.js";
import {
  expireCreditRequestsService,
  queueCreditDebtReminderNotificationsService,
} from "./credit-account-service.js";
import { isPendingCreditRequest } from "./credit-request-policy.js";
import {
  claimAndDeliverDeferredNotificationService,
  buildPaymentReceivedNotificationIntent,
} from "../notifications/notification-service.js";
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUS,
} from "../../constants/notifications/notification-constants.js";

const PAID_RECOVERY_CONCURRENCY = 5;
const HOLD_RECOVERY_CONCURRENCY = 10;
const CONFIRMATION_RECOVERY_CONCURRENCY = 2;
const MAX_CONFIRMATION_RECOVERY_LIMIT = 100;
const DEFAULT_CONFIRMATION_RECOVERY_LIMIT = 50;
const CONFIRMATION_EMAIL_DELIVERY_CONCURRENCY = 2;
const DEFERRED_NOTIFICATION_DELIVERY_CONCURRENCY = 2;
const EMAIL_SENDING_STALE_MS = 30 * 60 * 1000;
const NOTIFICATION_INTENT_CLAIM_STALE_MS = 5 * 60 * 1000;
const CONFIRMATION_GENERATION_CLAIM_STALE_MS = 10 * 60 * 1000;
const CONFIRMATION_GENERATION_MAX_ATTEMPTS = 3;
const CONFIRMATION_GENERATION_RETRY_DELAY_MS = 5 * 60 * 1000;

const PAID_RECOVERY_STATUSES = Object.freeze([
  PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
]);

const FINANCIALLY_CONFIRMED_STATUSES = new Set([
  ...PAID_RECOVERY_STATUSES,
  PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
]);

const TERMINAL_UNPAID_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.FAILED,
  PAYMENT_TRANSACTION_STATUSES.REJECTED,
  PAYMENT_TRANSACTION_STATUSES.CANCELED,
  PAYMENT_TRANSACTION_STATUSES.EXPIRED,
]);

const EXPIRABLE_PAYMENT_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.INITIATED,
  PAYMENT_TRANSACTION_STATUSES.PENDING,
  PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
  PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
  PAYMENT_TRANSACTION_STATUSES.PROCESSING,
  PAYMENT_TRANSACTION_STATUSES.AUTHORIZED,
]);

const normalizeConfirmationRecoveryLimit = (value) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_CONFIRMATION_RECOVERY_LIMIT;
  }
  return Math.min(parsed, MAX_CONFIRMATION_RECOVERY_LIMIT);
};

const normalizeConfirmationRecoveryCursor = (value) => {
  const cursor = String(value || "").trim();
  if (!cursor) return null;
  if (!/^[a-f\d]{24}$/i.test(cursor)) {
    throw new AppError("INVALID_RECOVERY_CURSOR", 400, "cursor");
  }
  return cursor;
};

const confirmedBookingRecoveryFilter = ({ cursor = null } = {}) => ({
  isDeleted: false,
  bookingStatus: "confirmed",
  // Booking.confirmedAt is a Date in the current model. A date range keeps the
  // bounded query index-friendly while invalid legacy values are excluded.
  confirmedAt: { $gte: new Date(0) },
  ...(cursor ? { _id: { $gt: cursor } } : {}),
});

const missingConfirmationFilter = ({ cursor = null } = {}) => ({
  ...confirmedBookingRecoveryFilter({ cursor }),
  serviceDocuments: { $not: { $elemMatch: { documentType: "confirmation" } } },
});

const pendingConfirmationEmailFilter = () => ({
  ...confirmedBookingRecoveryFilter(),
  serviceDocuments: {
    $elemMatch: {
      documentType: "confirmation",
      "delivery.email.status": "not_requested",
    },
  },
});

const confirmationGenerationIntentEligibility = ({ now = new Date() } = {}) => {
  const staleBefore = new Date(
    new Date(now).getTime() - CONFIRMATION_GENERATION_CLAIM_STALE_MS,
  );
  return {
    "confirmationDocumentGenerationIntent.event":
      "booking_confirmation_document",
    "confirmationDocumentGenerationIntent.attempts": {
      $lt: CONFIRMATION_GENERATION_MAX_ATTEMPTS,
    },
    $or: [
      {
        "confirmationDocumentGenerationIntent.status": "pending",
        $or: [
          { "confirmationDocumentGenerationIntent.nextAttemptAt": null },
          {
            "confirmationDocumentGenerationIntent.nextAttemptAt": { $lte: now },
          },
        ],
      },
      {
        "confirmationDocumentGenerationIntent.status": "generating",
        "confirmationDocumentGenerationIntent.claimedAt": { $lte: staleBefore },
      },
    ],
  };
};

const pendingConfirmationGenerationFilter = ({ now = new Date() } = {}) => ({
  ...confirmedBookingRecoveryFilter(),
  serviceDocuments: { $not: { $elemMatch: { documentType: "confirmation" } } },
  ...confirmationGenerationIntentEligibility({ now }),
});

const confirmationDocumentFor = (booking) =>
  booking?.serviceDocuments?.find(
    (document) => document?.documentType === "confirmation",
  ) || null;

const isValidConfirmedBooking = (booking) =>
  booking?.bookingStatus === "confirmed" &&
  booking?.confirmedAt &&
  !Number.isNaN(new Date(booking.confirmedAt).getTime());

const confirmationRecoveryItem = (booking, type, document = null) => ({
  type,
  bookingId: String(booking._id),
  bookingNumber: booking.bookingNumber || "",
  confirmedAt: booking.confirmedAt,
  ...(document?._id ? { documentId: String(document._id) } : {}),
});

const defaultFindConfirmedBookings = async ({ filter, limit }) =>
  Booking.find(filter)
    .select("_id bookingNumber bookingStatus confirmedAt serviceDocuments")
    .sort({ _id: 1 })
    .limit(limit)
    .lean();

const defaultFindPendingConfirmationEmailBookings = async ({ limit }) =>
  // The service layer is also exercised with pure in-memory dependencies.
  // A disconnected model has no durable work to claim and must not buffer.
  Booking.db.readyState !== 1
    ? []
    : Booking.find(pendingConfirmationEmailFilter())
        .select(
          "_id bookingNumber bookingStatus confirmedAt customer.email termsAcceptance.locale serviceDocuments",
        )
        .sort({ _id: 1 })
        .limit(limit)
        .lean();

const defaultFindPendingConfirmationGenerationBookings = async ({
  limit,
  now,
}) =>
  Booking.db.readyState !== 1
    ? []
    : Booking.find(pendingConfirmationGenerationFilter({ now }))
        .select(
          "_id bookingNumber bookingStatus confirmedAt +confirmationDocumentGenerationIntent",
        )
        .sort({ _id: 1 })
        .limit(limit)
        .lean();

// Only new deferred notifications carry delivery.deferred=true.  Pending rows
// created by the former synchronous flow are deliberately not candidates: an
// SMTP response may have been lost before their state was persisted.
const defaultFindPendingDeferredNotifications = async ({ limit }) =>
  Notification.db.readyState !== 1
    ? []
    : Notification.find({
        isDeleted: false,
        channel: NOTIFICATION_CHANNELS.EMAIL,
        status: NOTIFICATION_STATUS.PENDING,
        "delivery.deferred": true,
      })
        .select("_id")
        .sort({ _id: 1 })
        .limit(limit)
        .lean();

const notificationIntentEligibility = ({ now = new Date() } = {}) => ({
  $or: [
    { "notificationDeliveryIntent.status": "pending" },
    {
      "notificationDeliveryIntent.status": "recording",
      "notificationDeliveryIntent.claimedAt": {
        $lte: new Date(
          new Date(now).getTime() - NOTIFICATION_INTENT_CLAIM_STALE_MS,
        ),
      },
    },
  ],
});

const defaultFindBookingNotificationIntents = async ({
  limit,
  now = new Date(),
}) =>
  Booking.db.readyState !== 1
    ? []
    : Booking.find({
        isDeleted: false,
        bookingStatus: "confirmed",
        confirmedAt: { $type: "date" },
        "notificationDeliveryIntent.event": "booking_confirmed",
        ...notificationIntentEligibility({ now }),
      })
        .select(
          "_id bookingNumber bookingStatus confirmedAt customer user +notificationDeliveryIntent",
        )
        .sort({ _id: 1 })
        .limit(limit)
        .lean();

const defaultFindPaymentNotificationIntents = async ({
  limit,
  now = new Date(),
}) =>
  PaymentTransaction.db.readyState !== 1
    ? []
    : PaymentTransaction.find({
        isDeleted: false,
        status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
        "notificationDeliveryIntent.event": "payment_received",
        ...notificationIntentEligibility({ now }),
      })
        .select(
          "_id booking user amount currency paymentReference status +notificationDeliveryIntent",
        )
        .sort({ _id: 1 })
        .limit(limit)
        .lean();

const defaultConfirmationFileExists = async ({ storageName }) => {
  try {
    return await serviceDocumentFileExists({ storageName });
  } catch (error) {
    // A malformed name, symlink, or non-regular entry is never downloadable
    // and must remain visible to the administrator as a storage problem. The
    // explicit repair endpoint will reject it rather than treating it as safe.
    if (
      [
        "INVALID_SERVICE_DOCUMENT_STORAGE_NAME",
        "UNSAFE_SERVICE_DOCUMENT_STORAGE",
      ].includes(error?.code)
    ) {
      return false;
    }
    throw error;
  }
};

export const createPaymentRecoveryServiceLayer = ({
  findTransactions = findPaymentTransactionsForRecoveryService,
  findTransaction = findPaymentTransactionService,
  findHoldByPayment = findInventoryHoldByPaymentTransactionService,
  findHolds = findInventoryHoldsForRecoveryService,
  getHoldForCommit = getInventoryHoldForCommitService,
  releaseHold = releaseInventoryHoldService,
  acquireConversionLock = acquirePaymentBookingConversionLockService,
  releaseConversionLock = releasePaymentBookingConversionLockService,
  convertDraft = convertDraftToBooking,
  updateTransactionStatus = updatePaymentTransactionStatusService,
  recordConversionFailure = recordBookingConversionFailureService,
  recordTransactionEvent = recordPaymentTransactionEventService,
  expireDrafts = expireOldDraftBookings,
  sendPaymentReceived = sendPaymentReceivedNotification,
  sendPaidPending = sendPaidPendingBookingNotification,
  fulfillFlight = fulfillExternalFlight,
  reconcileProviderOperations = reconcileProviderOperationsService,
  releaseCouponClaim = releaseDraftCouponClaim,
  findConfirmedBookings = defaultFindConfirmedBookings,
  confirmationFileExists = defaultConfirmationFileExists,
  generateConfirmationDocument = ensureBookingConfirmationDocument,
  ensureConfirmationDocument = ensureBookingConfirmationDocumentBestEffort,
  findPendingConfirmationGenerationBookings = defaultFindPendingConfirmationGenerationBookings,
  deliverConfirmationEmail = deliverBookingConfirmationDocumentEmail,
  findPendingConfirmationEmailBookings = defaultFindPendingConfirmationEmailBookings,
  findPendingDeferredNotifications = defaultFindPendingDeferredNotifications,
  deliverDeferredNotification = claimAndDeliverDeferredNotificationService,
  findBookingNotificationIntents = defaultFindBookingNotificationIntents,
  findPaymentNotificationIntents = defaultFindPaymentNotificationIntents,
  sendBookingConfirmed = sendBookingConfirmedNotification,
  expireCreditRequests = expireCreditRequestsService,
  queueCreditDebtReminders = queueCreditDebtReminderNotificationsService,
} = {}) => {
  const recoverPaidTransaction = async ({ transaction, req }) => {
    const lock = await acquireConversionLock({
      transactionId: transaction._id,
    });
    if (!lock)
      return { status: "skipped_locked", transactionId: transaction._id };

    try {
      const fulfillment = transaction.externalFulfillment?.required
        ? await fulfillFlight({ transaction })
        : { required: false, confirmed: true, transaction };
      transaction = fulfillment.transaction || transaction;
      if (fulfillment.required && !fulfillment.confirmed) {
        return {
          status: "awaiting_provider",
          transactionId: transaction._id,
        };
      }
      const linkedHold = await findHoldByPayment({
        paymentTransaction: transaction._id,
      });
      const hold = linkedHold?._id
        ? await getHoldForCommit({
            holdId: linkedHold._id,
            draftBooking: transaction.draftBooking,
            paymentTransaction: transaction._id,
            allowExpired: !transaction.externalFulfillment?.required,
          })
        : null;

      await recordTransactionEvent({
        transactionId: transaction._id,
        fromStatus: transaction.status,
        toStatus: transaction.status,
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BOOKING_CONVERSION_STARTED,
        message: "Automatic booking conversion recovery started",
        providerReference: transaction.providerReference,
      });

      const result = await convertDraft({
        draftId: transaction.draftBooking,
        userId: transaction.user || null,
        req,
        paymentData: {
          paymentMethod: transaction.methodCode,
          paidAmount: transaction.amount,
          transactionId: transaction.providerReference,
          paymentReference: transaction.paymentReference,
          gateway: transaction.providerCode,
          currency: transaction.currency,
          paymentTransactionId: transaction._id,
        },
        inventoryHoldId: hold?._id || null,
        allowExpiredInventoryHold: !transaction.externalFulfillment?.required,
        externalFlightOrderSnapshot:
          transaction.externalFulfillment?.orderSnapshot || null,
      });
      const booking = result?.booking || result;

      if (!booking?._id)
        throw new Error("Recovery conversion returned no booking");

      await updateTransactionStatus({
        transactionId: transaction._id,
        toStatus: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_SUCCEEDED,
        message: "Paid booking recovered successfully",
        extraUpdates: {
          booking: booking._id,
          notificationDeliveryIntent: buildPaymentReceivedNotificationIntent({
            transactionId: transaction._id,
            recipientEmail: booking.customer?.email || "",
          }),
          ...(transaction.paymentReference
            ? {}
            : {
                paymentReference: createPaymentReference(
                  transaction.draftBooking || transaction._id,
                ),
              }),
        },
      });

      await sendPaymentReceived({
        transaction,
        booking,
        req,
      });

      return {
        status: "recovered",
        transactionId: transaction._id,
        bookingId: booking._id,
      };
    } catch (error) {
      const failedTransaction = await recordConversionFailure({
        transactionId: transaction._id,
        reason: error?.message || "Automatic booking recovery failed",
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
      });
      await sendPaidPending({
        transaction: failedTransaction || transaction,
        req,
      });
      return {
        status: "failed",
        transactionId: transaction._id,
        error: error?.message || "Automatic booking recovery failed",
      };
    } finally {
      await releaseConversionLock({ transactionId: transaction._id });
    }
  };

  const recoverPaidPendingBookings = async ({
    limit = 100,
    req = null,
  } = {}) => {
    const transactions = await findTransactions({
      statuses: PAID_RECOVERY_STATUSES,
      bookingIsNull: true,
      requireDraft: true,
      limit,
    });
    const results = await mapWithConcurrency(
      transactions,
      PAID_RECOVERY_CONCURRENCY,
      (transaction) => recoverPaidTransaction({ transaction, req }),
    );
    return {
      processed: results.length,
      recovered: results.filter(({ status }) => status === "recovered").length,
      failed: results.filter(({ status }) => status === "failed").length,
      skipped: results.filter(({ status }) => status === "skipped_locked")
        .length,
      awaitingProvider: results.filter(
        ({ status }) => status === "awaiting_provider",
      ).length,
      results,
    };
  };

  // Used by the administrator's confirmed-cash flow. It keeps the same
  // conversion lock, notification, and retry behaviour as the periodic
  // recovery worker without scanning unrelated transactions.
  const recoverCapturedPaymentTransaction = async ({
    transactionId,
    req = null,
  } = {}) => {
    const transaction = await findTransaction({ transactionId });
    if (
      transaction.booking ||
      !transaction.draftBooking ||
      !PAID_RECOVERY_STATUSES.includes(transaction.status)
    ) {
      return {
        status: "skipped",
        transactionId: transaction._id,
      };
    }
    return recoverPaidTransaction({ transaction, req });
  };

  const recoverExpiredPaymentHolds = async ({
    recoveryNow = new Date(),
    limit = 100,
    req = null,
  } = {}) => {
    const holds = await findHolds({ recoveryNow, limit });
    const results = await mapWithConcurrency(
      holds,
      HOLD_RECOVERY_CONCURRENCY,
      async (hold) => {
        let transaction = null;
        if (hold.paymentTransaction) {
          try {
            transaction = await findTransaction({
              transactionId: hold.paymentTransaction,
            });
          } catch (error) {
            if (error?.statusCode !== 404 && error?.status !== 404) throw error;
          }
        }

        if (
          transaction &&
          FINANCIALLY_CONFIRMED_STATUSES.has(transaction.status)
        ) {
          return { holdId: hold._id, status: "kept_paid" };
        }

        const isExpired = new Date(hold.expiresAt) <= recoveryNow;
        const isLeakedTerminal =
          transaction && TERMINAL_UNPAID_STATUSES.has(transaction.status);
        const isReleaseRetry =
          hold.status === INVENTORY_HOLD_STATUSES.RELEASE_FAILED;
        const isAmbiguousProviderHandoff = Boolean(
          transaction?.providerHandoffStartedAt &&
          !transaction?.checkoutId &&
          !transaction?.providerReference,
        );
        const isUnresolvedBankTransfer = Boolean(
          transaction?.bankAccount &&
          transaction?.transferDate &&
          [
            PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
            PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
          ].includes(transaction.status),
        );

        if (isUnresolvedBankTransfer) {
          return { holdId: hold._id, status: "awaiting_bank_transfer_review" };
        }

        if (isAmbiguousProviderHandoff && !isLeakedTerminal) {
          return { holdId: hold._id, status: "awaiting_provider" };
        }

        if (!isExpired && !isLeakedTerminal && !isReleaseRetry) return null;

        // مهلة طلب الائتمان (24 ساعة) مستقلة عن الـ hold: يُحرَّر المخزون فقط
        // ويُعاد التحقق منه عند الموافقة، وينتهي الطلب في expireCreditRequests.
        const keepsCreditRequest = isPendingCreditRequest(transaction);

        try {
          await releaseHold({
            holdId: hold._id,
            reason: isExpired ? "expired" : "payment_terminal_cleanup",
            req,
            expiration: isExpired,
          });

          if (
            transaction &&
            isExpired &&
            !keepsCreditRequest &&
            EXPIRABLE_PAYMENT_STATUSES.has(transaction.status)
          ) {
            await updateTransactionStatus({
              transactionId: transaction._id,
              toStatus: PAYMENT_TRANSACTION_STATUSES.EXPIRED,
              source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
              eventCode: PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
              message: "Payment expired after inventory hold expiration",
            });
          }
          if (
            transaction &&
            !keepsCreditRequest &&
            (isExpired || isLeakedTerminal)
          ) {
            await releaseCouponClaim({
              paymentTransactionId: transaction._id,
              now: recoveryNow,
            });
          }
          return {
            holdId: hold._id,
            status: isExpired ? "expired" : "released",
          };
        } catch (error) {
          return {
            holdId: hold._id,
            status: "failed",
            error: error?.message || "Hold recovery failed",
          };
        }
      },
    );
    const processedResults = results.filter(Boolean);

    return {
      processed: processedResults.length,
      expired: processedResults.filter(({ status }) => status === "expired")
        .length,
      released: processedResults.filter(({ status }) => status === "released")
        .length,
      keptPaid: processedResults.filter(({ status }) => status === "kept_paid")
        .length,
      awaitingBankTransferReview: processedResults.filter(
        ({ status }) => status === "awaiting_bank_transfer_review",
      ).length,
      failed: processedResults.filter(({ status }) => status === "failed")
        .length,
      results: processedResults,
    };
  };

  const claimConfirmationDocumentGeneration = async ({
    bookingId,
    now,
    claimId,
  }) =>
    Booking.findOneAndUpdate(
      {
        _id: bookingId,
        ...pendingConfirmationGenerationFilter({ now }),
      },
      {
        $set: {
          "confirmationDocumentGenerationIntent.status": "generating",
          "confirmationDocumentGenerationIntent.claimId": claimId,
          "confirmationDocumentGenerationIntent.claimedAt": now,
          "confirmationDocumentGenerationIntent.nextAttemptAt": null,
          "confirmationDocumentGenerationIntent.lastError": "",
        },
        $inc: { "confirmationDocumentGenerationIntent.attempts": 1 },
      },
      { new: true, runValidators: true },
    ).select(
      "_id bookingNumber bookingStatus confirmedAt +confirmationDocumentGenerationIntent",
    );

  const releaseFailedConfirmationDocumentGeneration = async ({
    bookingId,
    claimId,
    attempts,
    now,
    error,
  }) => {
    const retryable =
      error?.code !== "BOOKING_CONFIRMATION_BRANDING_SNAPSHOT_MISSING"
      && Number(attempts || 0) < CONFIRMATION_GENERATION_MAX_ATTEMPTS;
    const nextAttemptAt = retryable
      ? new Date(
          new Date(now).getTime() + CONFIRMATION_GENERATION_RETRY_DELAY_MS,
        )
      : null;
    return Booking.updateOne(
      {
        _id: bookingId,
        "confirmationDocumentGenerationIntent.status": "generating",
        "confirmationDocumentGenerationIntent.claimId": claimId,
      },
      {
        $set: {
          "confirmationDocumentGenerationIntent.status": retryable
            ? "pending"
            : "failed",
          "confirmationDocumentGenerationIntent.claimId": "",
          "confirmationDocumentGenerationIntent.claimedAt": null,
          "confirmationDocumentGenerationIntent.nextAttemptAt": nextAttemptAt,
          "confirmationDocumentGenerationIntent.lastError": String(
            error?.code || error?.message || "confirmation_generation_failed",
          ).slice(0, 500),
        },
      },
    );
  };

  // Only bookings carrying the post-D-D2 intent are eligible. Confirmed
  // historical bookings with no marker remain exclusively in the explicit
  // administrative recovery flow.
  const generatePendingConfirmationDocuments = async ({
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
    now = new Date(),
  } = {}) => {
    const normalizedLimit = normalizeConfirmationRecoveryLimit(limit);
    const bookings = await findPendingConfirmationGenerationBookings({
      limit: normalizedLimit,
      now,
    });
    const results = await mapWithConcurrency(
      bookings,
      CONFIRMATION_RECOVERY_CONCURRENCY,
      async (booking) => {
        const claimId = crypto.randomUUID();
        const claimed = await claimConfirmationDocumentGeneration({
          bookingId: booking._id,
          now,
          claimId,
        });
        if (!claimed)
          return { bookingId: String(booking._id), status: "skipped" };
        try {
          const result = await generateConfirmationDocument({
            bookingId: claimed._id,
            generationClaimId: claimId,
          });
          return {
            bookingId: String(claimed._id),
            documentId: result?.document?._id
              ? String(result.document._id)
              : "",
            status: result?.reused ? "reused" : "generated",
          };
        } catch (error) {
          if (error?.code === "BOOKING_CONFIRMATION_GENERATION_CLAIM_LOST") {
            return { bookingId: String(claimed._id), status: "fenced" };
          }
          await releaseFailedConfirmationDocumentGeneration({
            bookingId: claimed._id,
            claimId,
            attempts: claimed.confirmationDocumentGenerationIntent?.attempts,
            now,
            error,
          });
          return { bookingId: String(claimed._id), status: "failed" };
        }
      },
    );
    return {
      processed: results.length,
      generated: results.filter((item) => item.status === "generated").length,
      reused: results.filter((item) => item.status === "reused").length,
      failed: results.filter((item) => item.status === "failed").length,
      fenced: results.filter((item) => item.status === "fenced").length,
      skipped: results.filter((item) => item.status === "skipped").length,
      results,
    };
  };

  const findMissingConfirmationBookings = async ({
    cursor = null,
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
  } = {}) => {
    const normalizedCursor = normalizeConfirmationRecoveryCursor(cursor);
    const normalizedLimit = normalizeConfirmationRecoveryLimit(limit);
    const bookings = await findConfirmedBookings({
      filter: missingConfirmationFilter({ cursor: normalizedCursor }),
      limit: normalizedLimit,
    });
    const validBookings = bookings.filter(isValidConfirmedBooking);
    const last = bookings.at(-1);
    return {
      bookings: validBookings,
      limit: normalizedLimit,
      nextCursor:
        bookings.length === normalizedLimit && last?._id
          ? String(last._id)
          : null,
    };
  };

  /**
   * Explicit, bounded recovery for confirmed bookings with no confirmation
   * record. It is intentionally not registered with the periodic payment
   * worker: an administrator must request it until a document-specific retry
   * policy has been approved. Dry runs only read Booking records.
   */
  const recoverMissingConfirmationDocuments = async ({
    cursor = null,
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
    dryRun = false,
    locale = "ar",
    userId = null,
  } = {}) => {
    const page = await findMissingConfirmationBookings({ cursor, limit });
    const candidates = page.bookings.map((booking) =>
      confirmationRecoveryItem(booking, "MISSING_CONFIRMATION"),
    );
    if (dryRun) {
      return {
        dryRun: true,
        processed: candidates.length,
        recovered: 0,
        failed: 0,
        candidates,
        nextCursor: page.nextCursor,
      };
    }

    const results = await mapWithConcurrency(
      page.bookings,
      CONFIRMATION_RECOVERY_CONCURRENCY,
      async (booking) => {
        try {
          const result = await ensureConfirmationDocument({
            booking,
            bookingId: booking._id,
            locale,
            userId,
            source: "admin_confirmation_recovery",
          });
          return {
            ...confirmationRecoveryItem(booking, "MISSING_CONFIRMATION"),
            status: result?.failed
              ? "failed"
              : result?.reused
                ? "reused"
                : "recovered",
            delivery:
              result?.delivery?.status || result?.delivery?.reason || "",
          };
        } catch {
          return {
            ...confirmationRecoveryItem(booking, "MISSING_CONFIRMATION"),
            status: "failed",
            delivery: "",
          };
        }
      },
    );
    return {
      dryRun: false,
      processed: results.length,
      recovered: results.filter((item) => item.status === "recovered").length,
      reused: results.filter((item) => item.status === "reused").length,
      failed: results.filter((item) => item.status === "failed").length,
      results,
      nextCursor: page.nextCursor,
    };
  };

  /**
   * Returns only a bounded page of monitoring cases. Every count is scoped to
   * this page; callers follow nextCursor for the next bounded report page.
   */
  const getConfirmationRecoveryReport = async ({
    cursor = null,
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
    now = new Date(),
  } = {}) => {
    const normalizedCursor = normalizeConfirmationRecoveryCursor(cursor);
    const normalizedLimit = normalizeConfirmationRecoveryLimit(limit);
    const staleBefore = new Date(
      new Date(now).getTime() - EMAIL_SENDING_STALE_MS,
    );
    const filter = confirmedBookingRecoveryFilter({ cursor: normalizedCursor });
    const bookings = await findConfirmedBookings({
      filter,
      limit: normalizedLimit,
    });

    const cases = [];
    for (const booking of bookings.filter(isValidConfirmedBooking)) {
      const document = confirmationDocumentFor(booking);
      if (!document) {
        cases.push(confirmationRecoveryItem(booking, "MISSING_CONFIRMATION"));
        continue;
      }
      if (
        !(await confirmationFileExists({ storageName: document.storageName }))
      ) {
        cases.push(confirmationRecoveryItem(booking, "MISSING_FILE", document));
      }
      const email = document.delivery?.email || {};
      if (email.status === "failed") {
        cases.push(confirmationRecoveryItem(booking, "EMAIL_FAILED", document));
      }
      const claimedAt = email.claimedAt ? new Date(email.claimedAt) : null;
      if (
        email.status === "sending" &&
        (!claimedAt ||
          Number.isNaN(claimedAt.getTime()) ||
          claimedAt <= staleBefore)
      ) {
        cases.push(
          confirmationRecoveryItem(booking, "EMAIL_SENDING_STALE", document),
        );
      }
    }
    const last = bookings.at(-1);
    return {
      limit: normalizedLimit,
      nextCursor:
        bookings.length === normalizedLimit && last?._id
          ? String(last._id)
          : null,
      counts: {
        MISSING_CONFIRMATION: cases.filter(
          (item) => item.type === "MISSING_CONFIRMATION",
        ).length,
        MISSING_FILE: cases.filter((item) => item.type === "MISSING_FILE")
          .length,
        EMAIL_FAILED: cases.filter((item) => item.type === "EMAIL_FAILED")
          .length,
        EMAIL_SENDING_STALE: cases.filter(
          (item) => item.type === "EMAIL_SENDING_STALE",
        ).length,
      },
      countsScope: "page",
      cases,
    };
  };

  // Durable, bounded delivery work. The query and the delivery claim both
  // address the same serviceDocuments element; a duplicate worker sees the
  // atomic claim and skips it. `sending`, `sent`, and `failed` are deliberately
  // excluded so an ambiguous provider result is never retried automatically.
  const deliverPendingConfirmationEmails = async ({
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
  } = {}) => {
    const normalizedLimit = normalizeConfirmationRecoveryLimit(limit);
    const bookings = await findPendingConfirmationEmailBookings({
      limit: normalizedLimit,
    });
    const results = await mapWithConcurrency(
      bookings.filter(isValidConfirmedBooking),
      CONFIRMATION_EMAIL_DELIVERY_CONCURRENCY,
      async (booking) => {
        const document = confirmationDocumentFor(booking);
        if (!document || document.delivery?.email?.status !== "not_requested") {
          return { bookingId: String(booking._id), status: "skipped" };
        }
        if (
          !(await confirmationFileExists({ storageName: document.storageName }))
        ) {
          return {
            bookingId: String(booking._id),
            documentId: String(document._id),
            status: "missing_file",
          };
        }
        try {
          const result = await deliverConfirmationEmail({
            bookingId: booking._id,
            documentId: document._id,
            locale: booking.termsAcceptance?.locale || "ar",
          });
          return {
            bookingId: String(booking._id),
            documentId: String(document._id),
            status: result?.status || (result?.skipped ? "skipped" : "unknown"),
          };
        } catch {
          return {
            bookingId: String(booking._id),
            documentId: String(document._id),
            status: "failed",
          };
        }
      },
    );
    return {
      processed: results.length,
      sent: results.filter((item) => item.status === "sent").length,
      failed: results.filter((item) => item.status === "failed").length,
      uncertain: results.filter((item) => item.status === "sending").length,
      missingFile: results.filter((item) => item.status === "missing_file")
        .length,
      skipped: results.filter((item) => item.status === "skipped").length,
      results,
    };
  };

  const deliverPendingDeferredNotifications = async ({
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
  } = {}) => {
    const normalizedLimit = normalizeConfirmationRecoveryLimit(limit);
    const notifications = await findPendingDeferredNotifications({
      limit: normalizedLimit,
    });
    const results = await mapWithConcurrency(
      notifications,
      DEFERRED_NOTIFICATION_DELIVERY_CONCURRENCY,
      async (notification) => {
        try {
          const result = await deliverDeferredNotification({
            notificationId: notification._id,
          });
          return {
            notificationId: String(notification._id),
            status: result?.status || "unknown",
          };
        } catch {
          // Delivery is isolated from payment recovery.  The durable PENDING
          // document remains available for the next bounded worker run.
          return { notificationId: String(notification._id), status: "error" };
        }
      },
    );
    return {
      processed: results.length,
      sent: results.filter((item) => item.status === "sent").length,
      failed: results.filter((item) => item.status === "failed").length,
      uncertain: results.filter((item) => item.status === "sending").length,
      skipped: results.filter((item) => item.status === "skipped").length,
      errors: results.filter((item) => item.status === "error").length,
      results,
    };
  };

  const claimBookingNotificationIntent = async ({ bookingId, now, claimId }) =>
    Booking.findOneAndUpdate(
      {
        _id: bookingId,
        isDeleted: false,
        bookingStatus: "confirmed",
        confirmedAt: { $type: "date" },
        "notificationDeliveryIntent.event": "booking_confirmed",
        ...notificationIntentEligibility({ now }),
      },
      {
        $set: {
          "notificationDeliveryIntent.status": "recording",
          "notificationDeliveryIntent.claimId": claimId,
          "notificationDeliveryIntent.claimedAt": now,
        },
      },
      { new: true, runValidators: true },
    ).select(
      "_id bookingNumber bookingStatus confirmedAt customer user +notificationDeliveryIntent",
    );

  const claimPaymentNotificationIntent = async ({
    transactionId,
    now,
    claimId,
  }) =>
    PaymentTransaction.findOneAndUpdate(
      {
        _id: transactionId,
        isDeleted: false,
        status: PAYMENT_TRANSACTION_STATUSES.SUCCESS,
        "notificationDeliveryIntent.event": "payment_received",
        ...notificationIntentEligibility({ now }),
      },
      {
        $set: {
          "notificationDeliveryIntent.status": "recording",
          "notificationDeliveryIntent.claimId": claimId,
          "notificationDeliveryIntent.claimedAt": now,
        },
      },
      { new: true, runValidators: true },
    ).select(
      "_id booking user amount currency paymentReference status +notificationDeliveryIntent",
    );

  const markBookingNotificationIntentRecorded = async ({
    bookingId,
    claimId,
    now,
  }) =>
    Booking.findOneAndUpdate(
      {
        _id: bookingId,
        "notificationDeliveryIntent.status": "recording",
        "notificationDeliveryIntent.claimId": claimId,
      },
      {
        $set: {
          "notificationDeliveryIntent.status": "recorded",
          "notificationDeliveryIntent.recordedAt": now,
        },
        $unset: {
          "notificationDeliveryIntent.claimId": 1,
          "notificationDeliveryIntent.claimedAt": 1,
        },
      },
      { new: true },
    );

  const markPaymentNotificationIntentRecorded = async ({
    transactionId,
    claimId,
    now,
  }) =>
    PaymentTransaction.findOneAndUpdate(
      {
        _id: transactionId,
        "notificationDeliveryIntent.status": "recording",
        "notificationDeliveryIntent.claimId": claimId,
      },
      {
        $set: {
          "notificationDeliveryIntent.status": "recorded",
          "notificationDeliveryIntent.recordedAt": now,
        },
        $unset: {
          "notificationDeliveryIntent.claimId": 1,
          "notificationDeliveryIntent.claimedAt": 1,
        },
      },
      { new: true },
    );

  const notificationRowsPersisted = (result) =>
    Object.values(result || {}).length > 0 &&
    Object.values(result || {}).every(Boolean);

  // This repairs only intents written by the new atomic state transitions.
  // Legacy bookings/payments have no intent and are deliberately excluded.
  const recoverMissingNotificationIntents = async ({
    limit = DEFAULT_CONFIRMATION_RECOVERY_LIMIT,
    now = new Date(),
    req = null,
  } = {}) => {
    const normalizedLimit = normalizeConfirmationRecoveryLimit(limit);
    const perTypeLimit = Math.max(1, Math.floor(normalizedLimit / 2));
    const [bookings, transactions] = await Promise.all([
      findBookingNotificationIntents({ limit: perTypeLimit, now }),
      findPaymentNotificationIntents({ limit: perTypeLimit, now }),
    ]);
    const work = [
      ...bookings.map((booking) => ({ kind: "booking", source: booking })),
      ...transactions.map((transaction) => ({
        kind: "payment",
        source: transaction,
      })),
    ];
    const results = await mapWithConcurrency(
      work,
      DEFERRED_NOTIFICATION_DELIVERY_CONCURRENCY,
      async ({ kind, source }) => {
        const claimId = crypto.randomUUID();
        const claimed =
          kind === "booking"
            ? await claimBookingNotificationIntent({
                bookingId: source._id,
                now,
                claimId,
              })
            : await claimPaymentNotificationIntent({
                transactionId: source._id,
                now,
                claimId,
              });
        if (!claimed)
          return { kind, sourceId: String(source._id), status: "skipped" };

        try {
          let result;
          if (kind === "booking") {
            result = await sendBookingConfirmed({
              booking: claimed,
              req,
              recipientEmail:
                claimed.notificationDeliveryIntent?.recipientEmail || "",
            });
          } else {
            const booking = claimed.booking
              ? await Booking.findOne({
                  _id: claimed.booking,
                  isDeleted: false,
                })
                  .select("_id bookingNumber customer")
                  .lean()
              : null;
            if (!booking)
              return { kind, sourceId: String(source._id), status: "pending" };
            result = await sendPaymentReceived({
              transaction: claimed,
              booking,
              req,
              recipientEmail:
                claimed.notificationDeliveryIntent?.recipientEmail || "",
            });
          }
          if (!notificationRowsPersisted(result)) {
            return { kind, sourceId: String(source._id), status: "pending" };
          }
          const recorded =
            kind === "booking"
              ? await markBookingNotificationIntentRecorded({
                  bookingId: claimed._id,
                  claimId,
                  now,
                })
              : await markPaymentNotificationIntentRecorded({
                  transactionId: claimed._id,
                  claimId,
                  now,
                });
          return {
            kind,
            sourceId: String(source._id),
            status: recorded ? "recovered" : "pending",
          };
        } catch {
          // Keep the durable claim for a bounded stale-claim retry. Notification
          // persistence failure never changes booking/payment state.
          return { kind, sourceId: String(source._id), status: "pending" };
        }
      },
    );
    return {
      processed: results.length,
      recovered: results.filter((item) => item.status === "recovered").length,
      pending: results.filter((item) => item.status === "pending").length,
      skipped: results.filter((item) => item.status === "skipped").length,
      results,
    };
  };

  const runRecovery = async ({
    recoveryNow = new Date(),
    limit = 100,
    req = null,
  } = {}) => {
    const financialRecovery = await reconcileProviderOperations({
      recoveryNow,
      limit,
      req,
    });
    const paidRecovery = await recoverPaidPendingBookings({ limit, req });
    const holdRecovery = await recoverExpiredPaymentHolds({
      recoveryNow,
      limit,
      req,
    });
    const creditExpiration = await expireCreditRequests({
      now: recoveryNow,
      limit,
      req,
    });
    const creditDebtReminders = await queueCreditDebtReminders({
      now: recoveryNow,
      limit,
      req,
    });
    const confirmationDocumentGeneration =
      await generatePendingConfirmationDocuments({
        limit,
        now: recoveryNow,
      });
    const confirmationEmailDelivery = await deliverPendingConfirmationEmails({
      limit,
    });
    const notificationEmailDelivery = await deliverPendingDeferredNotifications(
      { limit },
    );
    const notificationIntentRecovery = await recoverMissingNotificationIntents({
      limit,
      now: recoveryNow,
      req,
    });
    const stillPendingPaid = await findTransactions({
      statuses: PAID_RECOVERY_STATUSES,
      bookingIsNull: true,
      requireDraft: true,
      limit: 500,
    });
    const excludedDraftIds = stillPendingPaid
      .map((transaction) => transaction.draftBooking)
      .filter(Boolean);
    const draftExpiration = await expireDrafts({
      now: recoveryNow,
      excludedDraftIds,
    });

    return {
      financialRecovery,
      paidRecovery,
      holdRecovery,
      creditExpiration,
      creditDebtReminders,
      confirmationDocumentGeneration,
      confirmationEmailDelivery,
      notificationEmailDelivery,
      notificationIntentRecovery,
      draftExpiration,
    };
  };

  return {
    recoverPaidPendingBookingsService: recoverPaidPendingBookings,
    recoverCapturedPaymentTransactionService: recoverCapturedPaymentTransaction,
    recoverExpiredPaymentHoldsService: recoverExpiredPaymentHolds,
    recoverMissingConfirmationDocumentsService:
      recoverMissingConfirmationDocuments,
    generatePendingConfirmationDocumentsService:
      generatePendingConfirmationDocuments,
    getConfirmationRecoveryReportService: getConfirmationRecoveryReport,
    deliverPendingConfirmationEmailsService: deliverPendingConfirmationEmails,
    deliverPendingDeferredNotificationsService:
      deliverPendingDeferredNotifications,
    recoverMissingNotificationIntentsService: recoverMissingNotificationIntents,
    runPaymentRecoveryService: runRecovery,
  };
};

const paymentRecoveryServices = createPaymentRecoveryServiceLayer();

export const recoverPaidPendingBookingsService =
  paymentRecoveryServices.recoverPaidPendingBookingsService;
export const recoverCapturedPaymentTransactionService =
  paymentRecoveryServices.recoverCapturedPaymentTransactionService;
export const recoverExpiredPaymentHoldsService =
  paymentRecoveryServices.recoverExpiredPaymentHoldsService;
export const recoverMissingConfirmationDocumentsService =
  paymentRecoveryServices.recoverMissingConfirmationDocumentsService;
export const generatePendingConfirmationDocumentsService =
  paymentRecoveryServices.generatePendingConfirmationDocumentsService;
export const getConfirmationRecoveryReportService =
  paymentRecoveryServices.getConfirmationRecoveryReportService;
export const deliverPendingConfirmationEmailsService =
  paymentRecoveryServices.deliverPendingConfirmationEmailsService;
export const deliverPendingDeferredNotificationsService =
  paymentRecoveryServices.deliverPendingDeferredNotificationsService;
export const recoverMissingNotificationIntentsService =
  paymentRecoveryServices.recoverMissingNotificationIntentsService;
export const runPaymentRecoveryService =
  paymentRecoveryServices.runPaymentRecoveryService;
