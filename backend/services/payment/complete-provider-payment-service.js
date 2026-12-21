/*
=====================================================
Complete Provider Payment Service
=====================================================

الخدمة المركزية لإكمال الدفع الإلكتروني بعد رجوع
Callback أو Webhook من مزود الدفع.

المسؤوليات:
-----------------------------------------------------
- العثور على PaymentTransaction.
- التحقق من النتيجة فعليًا لدى المزود.
- منع معالجة العملية أكثر من مرة.
- تحويل المسودة إلى Booking بعد تأكيد الدفع.
- ربط Booking بالمعاملة.
- تحديث الحالة عبر PaymentTransaction Layer فقط.

مهم:
-----------------------------------------------------
لا تثق في status أو amount القادمين من Frontend.
ولا تحفظ Raw Provider Payload.
=====================================================
*/

import AppError from "../../utils/AppError.js";
import mongoose from "mongoose";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import { quoteFingerprint } from "../pricing/draft-pricing-service.js";
import { roundPrice } from "../../utils/roundPrice.js";

import {
  convertDraftToBooking,
} from "../draft-bookings/draft-booking-service.js";
import {
  findInventoryHoldByPaymentTransactionService,
  getInventoryHoldForCommitService,
  releaseInventoryHoldService,
} from "../booking/inventory-hold-service.js";

import {
  getPaymentProviderByIdService,
} from "./payment-provider-service.js";

import {
  acquirePaymentBookingConversionLockService,
  findPaymentTransactionService,
  markPaymentTransactionFailedService,
  recordBookingConversionFailureService,
  recordPaymentTransactionEventService,
  reconcileVerifiedProviderReferenceService,
  releasePaymentBookingConversionLockService,
  updatePaymentTransactionStatusService,
} from "./paymentTransaction-service.js";

import {
  verifyProviderPayment,
} from "./providers/payment-provider-factory.js";

import {
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";

import {
  PAYMENT_TRANSACTION_EVENT_CODES,
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";
import {
  sendPaidPendingBookingNotification,
  sendPaymentFailedNotification,
  sendPaymentReceivedNotification,
} from "../notifications/payment-notification-service.js";
import { buildPaymentReceivedNotificationIntent } from "../notifications/notification-service.js";
import { appendConfirmedFinancialEvent, summarizeCurrencyPayments } from "./payment-financial-event-service.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../constants/payments/payment-financial-events.js";
import { fulfillExternalFlight } from "../trips/external-flight-fulfillment-service.js";
import {
  commitCouponClaim,
  releaseDraftCouponClaim,
} from "../pricing/coupon-service.js";

const SUCCESS_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
]);

const PAYMENT_CONFIRMED_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
  ...SUCCESS_STATUSES,
]);

const readGroupedPaymentProgress = async (transaction) => {
  const draft = await DraftBooking.findOne({ _id: transaction.draftBooking, user: transaction.user, isDeleted: { $ne: true } }).lean();
  if (!draft || draft.pricing?.currencyTotals?.length < 2) {
    throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "draftBooking");
  }
  const transactions = await PaymentTransaction.find({ draftBooking: draft._id, user: transaction.user,
    paymentGroupKey: transaction.paymentGroupKey, isDeleted: false, purpose: "BOOKING_PAYMENT" }).select("+financialEvents").lean();
  const summary = summarizeCurrencyPayments({ currencyTotals: draft.pricing.currencyTotals, transactions });
  const hold = await InventoryHold.findOne({ draftBooking: draft._id, paymentGroupKey: transaction.paymentGroupKey,
    status: "held", isActive: true, expiresAt: { $gt: new Date() } }).select("_id").lean();
  const consent = draft.priceChangeConsent;
  return { ...summary, holdValid: Boolean(hold), consentValid: Boolean(consent?.acceptedAt && consent.acceptedBy && consent.pricingFingerprint === quoteFingerprint(draft.pricing)) };
};

const resolveTransactionIdentifier = ({
  transactionId,
  paymentReference,
  providerReference,
  checkoutId,
}) => {
  if (transactionId) {
    return { transactionId };
  }

  if (paymentReference) {
    return { paymentReference };
  }

  if (providerReference) {
    return { providerReference };
  }

  if (checkoutId) {
    return { checkoutId };
  }

  throw new AppError(
    "PAYMENT_TRANSACTION_REQUIRED",
    400,
    "paymentTransaction",
  );
};

const buildProviderConfig = (provider) => ({
  environment: provider.environment,
  baseUrl: provider.baseUrl,
  credentials: provider.credentials || {},
});

const validateVerifiedPayment = ({
  transaction,
  verification,
}) => {
  const verifiedAmount = Number(
    verification.amount,
  );

  if (
    !Number.isFinite(verifiedAmount)
  ) {
    throw new AppError(
      "PROVIDER_AMOUNT_MISSING",
      502,
      "amount",
    );
  }

  if (
    roundPrice(verifiedAmount) !==
      roundPrice(transaction.amount)
  ) {
    throw new AppError(
      "PAYMENT_AMOUNT_MISMATCH",
      409,
      "amount",
    );
  }

  if (!verification.currency) {
    throw new AppError(
      "PROVIDER_CURRENCY_MISSING",
      502,
      "currency",
    );
  }

  if (
    String(verification.currency).toUpperCase() !==
      String(transaction.currency).toUpperCase()
  ) {
    throw new AppError(
      "PAYMENT_CURRENCY_MISMATCH",
      409,
      "currency",
    );
  }

  if (!verification.merchantTransactionId) {
    throw new AppError(
      "PROVIDER_REFERENCE_MISSING",
      502,
      "paymentReference",
    );
  }

  if (
    transaction.paymentReference &&
    verification.merchantTransactionId !==
      transaction.paymentReference
  ) {
    throw new AppError(
      "PAYMENT_REFERENCE_MISMATCH",
      409,
      "paymentReference",
    );
  }
};

export const buildSafePaymentCompletionResult = ({
  transaction,
  booking = null,
  verificationStatus,
  reused = false,
}) => ({
  transaction: {
    id: transaction._id,
    status: String(
      transaction.status || "",
    ).toUpperCase(),
    paymentReference:
      transaction.paymentReference || "",
    providerReference:
      transaction.providerReference || "",
    amount: transaction.amount,
    currency: transaction.currency,
    paymentMethodCode:
      transaction.methodCode,
    providerCode:
      transaction.providerCode,
    bookingId:
      transaction.booking ||
      booking?._id ||
      null,
  },
  bookingId:
    transaction.booking?._id ||
    transaction.booking ||
    booking?._id ||
    booking ||
    null,
  verificationStatus,
  reused,
});

export const completeProviderPaymentService = async ({
  transactionId,
  paymentReference,
  providerReference,
  checkoutId,
  resourcePath = "",
  req = null,
}) => {
  const identifier =
    resolveTransactionIdentifier({
      transactionId,
      paymentReference,
      providerReference,
      checkoutId,
    });

  let transaction =
    await findPaymentTransactionService({
      ...identifier,
      includeEvents: true,
    });

  const linkedHold =
    await findInventoryHoldByPaymentTransactionService({
      paymentTransaction: transaction._id,
    });

  /*
  تكرار Callback بعد اكتمال العملية يعيد النتيجة
  الحالية ولا ينشئ حجزًا آخر.
  */
  if (
    SUCCESS_STATUSES.has(
      transaction.status,
    ) &&
    transaction.booking
  ) {
    return buildSafePaymentCompletionResult({
      transaction,
      booking: transaction.booking,
      verificationStatus: "SUCCESS",
      reused: true,
    });
  }

  if (!transaction.paymentProvider) {
    throw new AppError(
      "PAYMENT_PROVIDER_LINK_MISSING",
      400,
      "providerId",
    );
  }

  const provider =
    await getPaymentProviderByIdService({
      providerId:
        transaction.paymentProvider,
      exposeCredentials: true,
    });

  const verificationStartedAt = new Date();
  const verificationAttemptId = new mongoose.Types.ObjectId();
  if (!transaction.paymentGroupKey) {
    // Persist an uncertain intent before contacting the provider. If either
    // write fails, do not start a verification whose result could be lost.
    await createAuditLog({ action: AUDIT_ACTIONS.PROVIDER_VERIFICATION_STARTED,
      entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION, entityId: transaction._id,
      metadata: { attemptId: String(verificationAttemptId), status: "UNKNOWN" } });
    await PaymentTransaction.updateOne({ _id: transaction._id,
      $or: [{ "providerVerification.checkedAt": null }, { "providerVerification.checkedAt": { $lt: verificationStartedAt } }] },
    { $set: { "providerVerification.status": "UNKNOWN", "providerVerification.checkedAt": verificationStartedAt } });
  }
  const recordUnresolvedVerification = async (status) => {
    if (transaction.paymentGroupKey) return;
    try {
      await createAuditLog({ action: AUDIT_ACTIONS.PROVIDER_VERIFICATION_OBSERVED,
        entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION, entityId: transaction._id,
        metadata: { attemptId: String(verificationAttemptId), status } });
      if (!["PENDING", "UNKNOWN"].includes(status)) return;
      await PaymentTransaction.updateOne({ _id: transaction._id,
        status: { $in: ["initiated", "pending", "pending_verification", "pending_review", "processing", "authorized"] },
        "providerVerification.checkedAt": verificationStartedAt },
      { $set: { "providerVerification.status": status, "providerVerification.checkedAt": verificationStartedAt } });
    } catch { /* The prewritten UNKNOWN intent remains available for review. */ }
  };
  let verification;
  try {
    verification = await verifyProviderPayment({
      providerCode:
        transaction.providerCode ||
        provider.code,
      checkoutId:
        transaction.checkoutId,
      resourcePath,
      providerConfig:
        buildProviderConfig(provider),
    });
  } catch (error) {
    await recordUnresolvedVerification("UNKNOWN");
    throw error;
  }

  validateVerifiedPayment({
    transaction,
    verification,
  });

  await recordUnresolvedVerification(verification.verificationStatus);

  if (
    ["PENDING", "UNKNOWN"].includes(verification.verificationStatus)
  ) {
    const result = buildSafePaymentCompletionResult({
      transaction,
      verificationStatus: "PENDING",
    });
    if (transaction.paymentGroupKey) result.group = await readGroupedPaymentProgress(transaction);
    return result;
  }

  if (
    verification.verificationStatus !==
    "SUCCESS"
  ) {
    transaction =
      await markPaymentTransactionFailedService({
        transactionId:
          transaction._id,
        reason:
          verification.resultDescription ||
          "Provider payment verification failed",
        source:
          PAYMENT_TRANSACTION_EVENT_SOURCES.PROVIDER,
        providerReference:
          verification.providerReference,
      });

    await sendPaymentFailedNotification({ transaction, req });

    if (!transaction.paymentGroupKey) {
      await releaseDraftCouponClaim({ paymentTransactionId: transaction._id });
    }

    if (linkedHold?._id && !transaction.paymentGroupKey) {
      try {
        await releaseInventoryHoldService({
          holdId: linkedHold._id,
          reason: "Provider payment verification failed",
          req,
        });
      } catch (releaseError) {
        console.error("Inventory hold release failed:", releaseError?.message || String(releaseError));
      }
    }

    const result = buildSafePaymentCompletionResult({
      transaction,
      verificationStatus: "FAILED",
    });
    if (transaction.paymentGroupKey) result.group = await readGroupedPaymentProgress(transaction);
    return result;
  }

  if (
    String(transaction.providerCode || provider.code || "").toUpperCase() ===
    "STRIPE"
  ) {
    transaction = await reconcileVerifiedProviderReferenceService({
      transactionId: transaction._id,
      providerReference: verification.providerReference,
    });
  }

  /*
  نجاح PA يعني أن المبلغ مفوض فقط، وليس محصلًا.
  لا ننشئ الحجز قبل نجاح CP.
  */
  if (
    String(verification.paymentType || "").toUpperCase() === "PA"
  ) {
    if (
      transaction.status !== PAYMENT_TRANSACTION_STATUSES.AUTHORIZED
    ) {
      transaction = await updatePaymentTransactionStatusService({
        transactionId: transaction._id,
        toStatus: PAYMENT_TRANSACTION_STATUSES.AUTHORIZED,
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.PROVIDER,
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_AUTHORIZED,
        message:
          verification.resultDescription || "Provider payment authorized",
        providerReference: verification.providerReference,
        req,
      });
    }

    const result = buildSafePaymentCompletionResult({
      transaction,
      verificationStatus: "AUTHORIZED",
    });
    if (transaction.paymentGroupKey) result.group = await readGroupedPaymentProgress(transaction);
    return result;
  }

  await appendConfirmedFinancialEvent({
    transactionId: transaction._id,
    operationKey: `payment:${String(transaction._id)}:capture`,
    type: FINANCIAL_EVENT_TYPES.CAPTURE,
    amount: verification.amount || transaction.amount,
    currency: verification.currency || transaction.currency,
    occurredAt: verification.timestamp || new Date(),
    evidenceSource: FINANCIAL_EVIDENCE_SOURCES.PROVIDER,
    providerReference: verification.providerReference || transaction.providerReference,
  });

  if (!transaction.paymentGroupKey) {
    await commitCouponClaim({
      userId: transaction.user,
      paymentTransactionId: transaction._id,
      bookingId: transaction.booking || null,
    });
  }

  /*
  طلبا Capture متزامنان قد يثبتان نفس الحدث المالي، ثم يكمل أحدهما
  التحويل إلى Booking قبل أن يحاول الآخر تغيير الحالة. لا نستخدم نسخة
  المعاملة التي قرئت قبل ذلك؛ نعيد قراءتها حتى يبقى الانتقال الذري هو
  مصدر الحقيقة ولا يتحول SUCCESS إلى CAPTURED.
  */
  transaction = await findPaymentTransactionService({
    transactionId: transaction._id,
    includeEvents: true,
  });

  if (SUCCESS_STATUSES.has(transaction.status) && transaction.booking) {
    return buildSafePaymentCompletionResult({
      transaction,
      booking: transaction.booking,
      verificationStatus: "SUCCESS",
      reused: true,
    });
  }

  if (
    !PAYMENT_CONFIRMED_STATUSES.has(
      transaction.status,
    )
  ) {
    transaction =
      await updatePaymentTransactionStatusService({
        transactionId:
          transaction._id,
        toStatus:
          PAYMENT_TRANSACTION_STATUSES.CAPTURED,
        source:
          PAYMENT_TRANSACTION_EVENT_SOURCES.PROVIDER,
        eventCode:
          PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CAPTURED,
        message:
          verification.resultDescription ||
          "Provider payment captured",
        providerReference:
          verification.providerReference,
        req,
      });
  }

  // The grouped checkout/conversion contract remains disabled. Preserve the
  // verified capture without issuing a ticket or booking on one currency.
  if (transaction.paymentGroupKey) {
    const result = buildSafePaymentCompletionResult({ transaction, verificationStatus: "PROCESSING" });
    result.group = await readGroupedPaymentProgress(transaction);
    return result;
  }

  let fulfillmentResult = { required: false, confirmed: true, transaction };
  if (transaction.externalFulfillment?.required) {
    try {
      fulfillmentResult = await fulfillExternalFlight({ transaction });
    } catch (error) {
      transaction = await recordBookingConversionFailureService({
        transactionId: transaction._id,
        reason: error?.code || error?.message || "External flight order failed",
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.PROVIDER,
      });
      await sendPaidPendingBookingNotification({ transaction, req });
      throw error;
    }
  }
  transaction = fulfillmentResult.transaction || transaction;
  if (fulfillmentResult.required && !fulfillmentResult.confirmed) {
    transaction = await recordBookingConversionFailureService({
      transactionId: transaction._id,
      reason: "External flight fulfillment is pending provider confirmation",
      source: PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
    });
    await sendPaidPendingBookingNotification({ transaction, req });
    return buildSafePaymentCompletionResult({
      transaction,
      verificationStatus: "PROCESSING",
      reused: Boolean(fulfillmentResult.locked),
    });
  }

  const conversionLock =
    await acquirePaymentBookingConversionLockService({
      transactionId: transaction._id,
    });

  if (!conversionLock) {
    const currentTransaction =
      await findPaymentTransactionService({
        transactionId: transaction._id,
      });

    if (
      SUCCESS_STATUSES.has(currentTransaction.status) &&
      currentTransaction.booking
    ) {
      return buildSafePaymentCompletionResult({
        transaction: currentTransaction,
        booking: currentTransaction.booking,
        verificationStatus: "SUCCESS",
        reused: true,
      });
    }

    return buildSafePaymentCompletionResult({
      transaction: currentTransaction,
      verificationStatus: "PROCESSING",
      reused: true,
    });
  }

  await recordPaymentTransactionEventService({
    transactionId: transaction._id,
    fromStatus: transaction.status,
    toStatus: transaction.status,
    source:
      PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
    eventCode:
      PAYMENT_TRANSACTION_EVENT_CODES.BOOKING_CONVERSION_STARTED,
    message:
      "Draft booking conversion started",
    providerReference:
      transaction.providerReference,
  });

  let conversionResult;

  try {
    const holdForConversion = linkedHold?._id
      ? await getInventoryHoldForCommitService({
          holdId: linkedHold._id,
          draftBooking: transaction.draftBooking,
          paymentTransaction: transaction._id,
          allowExpired: !transaction.externalFulfillment?.required,
        })
      : null;

    conversionResult =
      await convertDraftToBooking({
        draftId:
          transaction.draftBooking,
        userId:
          transaction.user || null,
        req,
        paymentData: {
          paymentMethod:
            transaction.methodCode,
          paidAmount:
            transaction.amount,
          transactionId:
            verification.providerReference ||
            transaction.providerReference,
          paymentReference:
            transaction.paymentReference,
          gateway:
            transaction.providerCode,
          currency:
            transaction.currency,
          paymentTransactionId:
            transaction._id,
        },
        inventoryHoldId:
          holdForConversion?._id || null,
        allowExpiredInventoryHold: !transaction.externalFulfillment?.required,
        externalFlightOrderSnapshot:
          transaction.externalFulfillment?.orderSnapshot || null,
      });
  } catch (error) {
    await releasePaymentBookingConversionLockService({
      transactionId: transaction._id,
    });

    transaction = await recordBookingConversionFailureService({
      transactionId:
        transaction._id,
      reason:
        error?.message ||
        "Booking conversion failed",
      source:
        PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
    });

    await sendPaidPendingBookingNotification({ transaction, req });

    throw error;
  }

  const booking =
    conversionResult?.booking ||
    conversionResult;

  if (!booking?._id) {
    await releasePaymentBookingConversionLockService({
      transactionId: transaction._id,
    });

    transaction = await recordBookingConversionFailureService({
      transactionId:
        transaction._id,
      reason:
        "Booking conversion returned no booking",
      source:
        PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
    });

    await sendPaidPendingBookingNotification({ transaction, req });

    throw new AppError(
      "BOOKING_NOT_CREATED_AFTER_PAYMENT",
      500,
      "booking",
    );
  }

  transaction =
    await updatePaymentTransactionStatusService({
      transactionId:
        transaction._id,
      toStatus:
        PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      source:
        PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
      eventCode:
        PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_SUCCEEDED,
      message:
        "Payment completed and booking created",
      providerReference:
        verification.providerReference,
      extraUpdates: {
        booking: booking._id,
        notificationDeliveryIntent: buildPaymentReceivedNotificationIntent({
          transactionId: transaction._id,
          recipientEmail: booking.customer?.email || "",
        }),
      },
    });

  await releasePaymentBookingConversionLockService({
    transactionId: transaction._id,
  });

  await sendPaymentReceivedNotification({
    transaction,
    booking,
    req,
  });

  return buildSafePaymentCompletionResult({
    transaction,
    booking,
    verificationStatus: "SUCCESS",
    reused:
      Boolean(conversionResult?.reused),
  });
};
