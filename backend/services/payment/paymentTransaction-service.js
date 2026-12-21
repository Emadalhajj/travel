/*
=====================================================
Payment Transaction Service
=====================================================

الطبقة المركزية المشتركة لجميع طرق الدفع.

المسؤوليات:
-----------------------------------------------------
- إنشاء المعاملة ومنع التكرار.
- البحث بالمراجع المختلفة.
- التحقق من انتقالات الحالة.
- تسجيل Timeline داخلي.
- إرفاق نتيجة Checkout المنقحة.
- تحديث ملخص الدفع داخل Booking.

مهم:
-----------------------------------------------------
لا يتصل هذا الملف بأي Provider Adapter.
ولا يحفظ Raw Gateway Payload أو Credentials.
=====================================================
*/

import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";

import AppError from "../../utils/AppError.js";
import { roundPrice } from "../../utils/roundPrice.js";

import {
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
  REUSABLE_PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";

import {
  PAYMENT_TRANSACTION_EVENT_CODES,
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";
import {
  sendPartialRefundCompletedNotification,
  sendRefundCompletedNotification,
  sendRefundPendingNotification,
} from "../notifications/payment-notification-service.js";
import { PAYMENT_TRANSACTION_STATUS_TRANSITIONS } from "../../constants/payments/payment-transaction-transitions.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { recordPaymentTransactionAuditService } from "../audit/payment-transaction-audit-service.js";
import { EXTERNAL_FULFILLMENT_STATUSES } from "../../constants/payments/external-fulfillment-statuses.js";
import {
  operationalLogger,
  safeErrorContext,
} from "../../utils/operational-logger.js";
import { summarizeConfirmedFinancialEvents } from "./payment-financial-event-service.js";
import {
  buildBookingConfirmationDocumentGenerationIntent,
  captureBookingConfirmationBrandingSnapshot,
} from "../booking/booking-confirmation-document-service.js";
import { buildBookingConfirmedNotificationIntent } from "../notifications/notification-service.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";

// Payment proof files are stored privately. Keep their persisted shape and
// download URL identical wherever a bank-transfer proof is attached.
export const normalizeUploadedPaymentProofs = (files = [], transactionId) =>
  files.map((file) => ({
    name: file.originalname || file.name || "",
    url: `/api/private-files/payment-proofs/${transactionId}/${file.filename}`,
    publicId: file.filename || file.publicId || "",
    mimeType: file.mimetype || file.mimeType || "",
    size: Number(file.size) || 0,
  }));

// الحالات التي تمنع الدفع العام من الاستمرار.
const BLOCKING_PUBLIC_PAYMENT_STATUSES = Object.freeze([
  ...REUSABLE_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
  PAYMENT_TRANSACTION_STATUSES.AUTHORIZED,
  PAYMENT_TRANSACTION_STATUSES.CAPTURED,
  PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
  LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
]);
// الحالات النهائية للمعاملات التي لا يمكن تعديلها بعد ذلك.

const TERMINAL_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.SUCCESS,
  PAYMENT_TRANSACTION_STATUSES.FAILED,
  PAYMENT_TRANSACTION_STATUSES.REJECTED,
  PAYMENT_TRANSACTION_STATUSES.CANCELED,
  PAYMENT_TRANSACTION_STATUSES.EXPIRED,
  PAYMENT_TRANSACTION_STATUSES.REFUNDED,
]);

const notifyRefundTransitionBestEffort = async ({ transaction, req }) => {
  const senders = {
    [PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING]:
      sendRefundPendingNotification,
    [PAYMENT_TRANSACTION_STATUSES.REFUNDED]: sendRefundCompletedNotification,
    [PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED]:
      sendPartialRefundCompletedNotification,
  };
  const sender = senders[transaction?.status];
  if (!sender) return;
  try {
    await sender({ transaction, req });
  } catch (error) {
    operationalLogger.error(
      "refund_notification_failed",
      safeErrorContext(error, {
        operation: "refund_notification",
        paymentTransactionId: transaction?._id,
      }),
    );
  }
};

export const initializeExternalFulfillmentService = async ({
  transactionId,
  provider,
  offerId,
}) =>
  PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      isDeleted: { $ne: true },
      "externalFulfillment.required": { $ne: true },
    },
    {
      $set: {
        "externalFulfillment.required": true,
        "externalFulfillment.provider": String(provider || "").toUpperCase(),
        "externalFulfillment.offerId": offerId,
        "externalFulfillment.attemptKey": `external-flight:${transactionId}`,
        "externalFulfillment.status": EXTERNAL_FULFILLMENT_STATUSES.PENDING,
      },
    },
    { new: true },
  ).select("+externalFulfillment.processedEventIds");

export const acquireExternalFulfillmentLockService = async ({
  transactionId,
}) =>
  PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      "externalFulfillment.required": true,
      "externalFulfillment.status": {
        $in: [
          EXTERNAL_FULFILLMENT_STATUSES.PENDING,
          EXTERNAL_FULFILLMENT_STATUSES.FAILED_RETRYABLE,
        ],
      },
    },
    {
      $set: {
        "externalFulfillment.status": EXTERNAL_FULFILLMENT_STATUSES.PROCESSING,
        "externalFulfillment.attemptedAt": new Date(),
        "externalFulfillment.lastCheckedAt": new Date(),
        "externalFulfillment.retryable": false,
        "externalFulfillment.lastErrorCode": "",
      },
    },
    { new: true },
  ).select("+externalFulfillment.processedEventIds");

export const updateExternalFulfillmentService = async ({
  transactionId,
  status,
  updates = {},
  expectedStatuses = null,
}) =>
  PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      "externalFulfillment.required": true,
      ...(Array.isArray(expectedStatuses) && expectedStatuses.length
        ? { "externalFulfillment.status": { $in: expectedStatuses } }
        : {}),
    },
    {
      $set: {
        "externalFulfillment.status": status,
        "externalFulfillment.lastCheckedAt": new Date(),
        ...Object.fromEntries(
          Object.entries(updates).map(([key, value]) => [
            `externalFulfillment.${key}`,
            value,
          ]),
        ),
      },
    },
    { new: true },
  ).select("+externalFulfillment.processedEventIds");

export const findPaymentTransactionByExternalOrderService = async ({
  provider,
  providerOrderId,
  offerId = "",
}) => {
  const identities = [
    ...(providerOrderId
      ? [{ "externalFulfillment.providerOrderId": providerOrderId }]
      : []),
    ...(offerId ? [{ "externalFulfillment.offerId": offerId }] : []),
  ];
  if (!identities.length) return null;
  return PaymentTransaction.findOne({
    "externalFulfillment.required": true,
    "externalFulfillment.provider": String(provider || "").toUpperCase(),
    $or: identities,
    isDeleted: false,
  }).select("+externalFulfillment.processedEventIds");
};

export const claimExternalFulfillmentEventService = async ({
  transactionId,
  eventId,
}) =>
  PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      "externalFulfillment.processedEventIds": { $ne: eventId },
    },
    {
      $push: {
        "externalFulfillment.processedEventIds": {
          $each: [eventId],
          $slice: -50,
        },
      },
    },
    { new: true },
  ).select("+externalFulfillment.processedEventIds");

/*
=====================================================
Find Blocking Public Payment For Draft
=====================================================

يمنع بدء معاملة جديدة لمسودة لديها دفع قائم أو مدفوع،
حتى عند تغيير PaymentConfiguration أو طريقة الدفع.
=====================================================
*/

export const findBlockingPublicPaymentForDraftService = async ({
  draftBookingId,
  session = null,
}) => {
  if (!mongoose.Types.ObjectId.isValid(draftBookingId)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, "draftId");
  }

  const query = PaymentTransaction.findOne({
    draftBooking: draftBookingId,
    status: { $in: BLOCKING_PUBLIC_PAYMENT_STATUSES },
    isDeleted: { $ne: true },
  })
    .select(
      "status methodCode providerCode paymentConfigurationId bankAccount bankAccountSnapshot booking updatedAt",
    )
    .sort({ updatedAt: -1 });
  if (session) query.session(session);
  return query.lean();
};

export const findPublicPaymentReviewTransactionsService = async ({
  userId,
  draftBookingIds = [],
}) => {
  const validUserId = mongoose.Types.ObjectId.isValid(userId) ? userId : null;

  const validDraftBookingIds = draftBookingIds.filter((draftId) =>
    mongoose.Types.ObjectId.isValid(draftId),
  );

  if (!validUserId && !validDraftBookingIds.length) return [];

  const ownershipFilter = [];

  if (validUserId) {
    ownershipFilter.push({ user: validUserId });
  }

  if (validDraftBookingIds.length) {
    ownershipFilter.push({
      draftBooking: { $in: validDraftBookingIds },
    });
  }

  return PaymentTransaction.find({
    $or: ownershipFilter,
    status: {
      $in: [
        PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
        PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
      ],
    },
    draftBooking: { $ne: null },
    isDeleted: { $ne: true },
  })
    .select("draftBooking status methodCode paymentReference updatedAt")
    .sort({ updatedAt: -1 })
    .lean();
};

/*
=====================================================
Validation
=====================================================
*/

const validateObjectId = (value, field) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, field);
  }
};

const normalizeCode = (value = "") => String(value).trim().toUpperCase();
const normalizeCurrency = (value = "SAR") => normalizeCode(value || "SAR");

const validateAmount = (value) => {
  const amount = Number(value);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
  }

  return roundPrice(amount);
};

const ensurePaymentTarget = ({
  draftBooking,
  booking,
  purpose,
  advanceBalanceAccountId,
  user,
}) => {
  if (
    [
      PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
      PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL,
    ].includes(purpose) &&
    advanceBalanceAccountId &&
    user
  )
    return;
  if (!draftBooking && !booking) {
    throw new AppError("PAYMENT_RELATION_REQUIRED", 400, "paymentTransaction");
  }
};

/*
=====================================================
Idempotency
=====================================================
*/

const buildIdempotencyKey = ({
  draftBooking,
  booking,
  paymentConfigurationId,
  methodCode,
  customKey,
}) => {
  if (customKey) {
    return String(customKey).trim();
  }

  if (!paymentConfigurationId || (!draftBooking && !booking)) {
    return undefined;
  }

  const target = draftBooking ? `draft:${draftBooking}` : `booking:${booking}`;

  return [target, paymentConfigurationId, methodCode].join(":");
};

export const findReusablePaymentTransactionService = async ({
  draftBooking,
  booking,
  paymentConfigurationId,
  methodCode,
  idempotencyKey,
  session = null,
}) => {
  const reusableKey = buildIdempotencyKey({
    draftBooking,
    booking,
    paymentConfigurationId,
    methodCode,
    customKey: idempotencyKey,
  });

  const filter = {
    isDeleted: false,
    status: { $in: REUSABLE_PAYMENT_TRANSACTION_STATUSES },
  };

  if (reusableKey) {
    filter.idempotencyKey = reusableKey;
  } else {
    if (draftBooking) filter.draftBooking = draftBooking;
    if (booking) filter.booking = booking;
    if (paymentConfigurationId) {
      filter.paymentConfigurationId = paymentConfigurationId;
    }
    if (methodCode) filter.methodCode = normalizeCode(methodCode);
  }

  const query = PaymentTransaction.findOne(filter)
    .select("+events")
    .sort({ createdAt: -1 });
  if (session) query.session(session);
  return query;
};

/*
=====================================================
Event History
=====================================================
*/

export const recordPaymentTransactionEventService = async ({
  transaction,
  transactionId,
  fromStatus = null,
  toStatus = null,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
  eventCode = PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
  message = "",
  providerReference = "",
  createdBy = null,
  save = true,
  session = null,
}) => {
  let target = transaction;
  if (!target) {
    let query = PaymentTransaction.findOne({
      _id: transactionId,
      isDeleted: false,
    }).select("+events");
    if (session) query = query.session(session);
    target = await query;
  }

  if (!target) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  target.events.push({
    fromStatus,
    toStatus,
    source,
    eventCode,
    message: String(message || "").trim(),
    providerReference: String(providerReference || "").trim(),
    createdBy: createdBy || null,
  });

  if (save) {
    await target.save(session ? { session } : undefined);
  }

  return target;
};

/*
=====================================================
Create Transaction
=====================================================
*/

export const createPaymentTransactionService = async ({
  transactionId = null,
  draftBooking = null,
  booking = null,
  user = null,
  paymentConfigurationId = null,
  paymentMethodId = null,
  paymentMethodCode,
  providerId = null,
  bankAccountId = null,
  bankAccountSnapshot = {},
  providerCode = "",
  providerEnvironment = "",
  amount,
  currency = "SAR",
  status = PAYMENT_TRANSACTION_STATUSES.INITIATED,
  paymentReference = "",
  transferReference = "",
  proofAttachments = [],
  metadata = {},
  credit = undefined,
  creditCollectionOf = null,
  purpose = PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
  advanceBalanceAccountId = null,
  createdBy = null,
  idempotencyKey,
  reuseExisting = true,
  paymentGroupKey = null,
  eventSource = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
  req = null,
  session = null,
}) => {
  ensurePaymentTarget({
    draftBooking,
    booking,
    purpose,
    advanceBalanceAccountId,
    user,
  });

  const normalizedMethodCode = normalizeCode(paymentMethodCode);
  const normalizedAmount = validateAmount(amount);
  const normalizedCurrency = normalizeCurrency(currency);

  if (!normalizedMethodCode) {
    throw new AppError("PAYMENT_METHOD_REQUIRED", 400, "paymentMethodCode");
  }

  let paymentMethodQuery = paymentMethodId
    ? PaymentMethod.findOne({
        _id: paymentMethodId,
        code: normalizedMethodCode,
        isDeleted: false,
      })
    : PaymentMethod.findOne({
        code: normalizedMethodCode,
        isActive: true,
        isDeleted: false,
      });
  if (session) paymentMethodQuery = paymentMethodQuery.session(session);
  const paymentMethod = await paymentMethodQuery;

  if (!paymentMethod) {
    throw new AppError("PAYMENT_METHOD_UNAVAILABLE", 400, "paymentMethodCode");
  }

  const reusableKey = buildIdempotencyKey({
    draftBooking,
    booking,
    paymentConfigurationId,
    methodCode: normalizedMethodCode,
    customKey: idempotencyKey,
  });

  if (reuseExisting) {
    const existing = await findReusablePaymentTransactionService({
      draftBooking,
      booking,
      paymentConfigurationId,
      methodCode: normalizedMethodCode,
      idempotencyKey: reusableKey,
      session,
    });

    if (existing) {
      if (String(existing.currency || "").toUpperCase() !== normalizedCurrency || Number(existing.amount) !== normalizedAmount) {
        throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "paymentTransaction");
      }
      /*
      إعدادات BANK_TRANSFER القديمة كانت تُنشئ المعاملة كدفع يدوي
      بحالة pending_approval وبدون حساب بنكي. بعد تصحيح الإعداد إلى
      BANK_ACCOUNT يجب تجهيز نفس المعاملة بدل إرجاعها بحالة لا تقبل
      رفع الإثبات، حفاظًا على Idempotency وعدم إنشاء معاملة مكررة.
      */
      const shouldRepairLegacyBankTransfer =
        normalizedMethodCode === "BANK_TRANSFER" &&
        status === PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF &&
        existing.status === PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL &&
        bankAccountId;

      if (shouldRepairLegacyBankTransfer) {
        return updatePaymentTransactionStatusService({
          transactionId: existing._id,
          toStatus: PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
          source: eventSource,
          eventCode: PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
          message:
            "Legacy bank transfer transaction prepared for proof submission",
          updatedBy: createdBy,
          extraUpdates: {
            bankAccount: bankAccountId,
            bankAccountSnapshot:
              bankAccountSnapshot && typeof bankAccountSnapshot === "object"
                ? bankAccountSnapshot
                : {},
          },
          req,
          session,
        });
      }

      return existing;
    }
  }

  const transactionData = {
    ...(transactionId ? { _id: transactionId } : {}),
    purpose,
    draftBooking,
    booking,
    paymentGroupKey,
    advanceBalanceAccount: advanceBalanceAccountId,
    user,
    paymentMethod: paymentMethod._id,
    paymentConfigurationId,
    methodCode: paymentMethod.code,
    methodNameAr: paymentMethod.nameAr,
    methodNameEn: paymentMethod.nameEn,
    paymentProvider: providerId,
    bankAccount: bankAccountId,
    bankAccountSnapshot:
      bankAccountSnapshot && typeof bankAccountSnapshot === "object"
        ? bankAccountSnapshot
        : {},
    providerCode: normalizeCode(providerCode),
    providerEnvironment: String(providerEnvironment || "").trim(),
    amount: normalizedAmount,
    currency: normalizedCurrency,
    status,
    paymentReference: String(paymentReference || "").trim(),
    transferReference: String(transferReference || "").trim(),
    proofAttachments: Array.isArray(proofAttachments) ? proofAttachments : [],
    metadata: metadata && typeof metadata === "object" ? metadata : {},
    ...(credit ? { credit } : {}),
    creditCollectionOf,
    idempotencyKey: reusableKey,
    createdBy,
    updatedBy: createdBy,
    events: [
      {
        fromStatus: null,
        toStatus: status,
        source: eventSource,
        eventCode: PAYMENT_TRANSACTION_EVENT_CODES.TRANSACTION_CREATED,
        message: "Payment transaction created",
        createdBy,
      },
    ],
  };

  try {
    const created = session
      ? await PaymentTransaction.create([transactionData], { session })
      : await PaymentTransaction.create(transactionData);
    const transaction = Array.isArray(created) ? created[0] : created;
    await recordPaymentTransactionAuditService({
      req,
      action: AUDIT_ACTIONS.CREATE,
      transaction,
      session,
    });
    return transaction;
  } catch (error) {
    if (error?.code === 11000 && reusableKey) {
      const existing = await findReusablePaymentTransactionService({
        idempotencyKey: reusableKey,
        session,
      });

      if (existing) {
        if (String(existing.currency || "").toUpperCase() !== normalizedCurrency || Number(existing.amount) !== normalizedAmount) {
          throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "paymentTransaction");
        }
        return existing;
      }
    }

    throw error;
  }
};

/*
=====================================================
Find Transaction
=====================================================
*/

export const findPaymentTransactionService = async ({
  transactionId,
  paymentReference,
  providerReference,
  checkoutId,
  includeEvents = false,
  includeFinancialOperation = false,
  includeFinancialEvents = false,
  includeMetadata = false,
  includeRedirectUrl = false,
  session = null,
}) => {
  const identifiers = [
    transactionId,
    paymentReference,
    providerReference,
    checkoutId,
  ].filter(Boolean);

  if (identifiers.length !== 1) {
    throw new AppError("PAYMENT_LOOKUP_AMBIGUOUS", 400, "paymentTransaction");
  }

  const filter = { isDeleted: false };

  if (transactionId) {
    validateObjectId(transactionId, "transactionId");
    filter._id = transactionId;
  }

  if (paymentReference) filter.paymentReference = paymentReference;
  if (providerReference) filter.providerReference = providerReference;
  if (checkoutId) filter.checkoutId = checkoutId;

  let query = PaymentTransaction.findOne(filter);

  if (includeEvents) query = query.select("+events");
  if (includeFinancialOperation) query = query.select("+financialOperation");
  if (includeFinancialEvents) query = query.select("+financialEvents");
  if (includeMetadata) query = query.select("+metadata");
  if (includeRedirectUrl) query = query.select("+redirectUrl");
  if (session) query = query.session(session);

  const transaction = await query;

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  return transaction;
};

export const findPaymentTransactionsForRecoveryService = async ({
  statuses,
  bookingIsNull = false,
  requireDraft = false,
  limit = 100,
} = {}) => {
  const filter = { isDeleted: false };
  if (Array.isArray(statuses) && statuses.length) {
    filter.status = { $in: statuses };
  }
  if (bookingIsNull) filter.booking = null;
  if (requireDraft) filter.draftBooking = { $ne: null };

  return PaymentTransaction.find(filter)
    .sort({ updatedAt: 1, _id: 1 })
    .limit(Math.max(1, Math.min(Number(limit) || 100, 500)));
};

/*
=====================================================
Status Transition
=====================================================
*/

const validateStatusTransition = ({ fromStatus, toStatus }) => {
  if (fromStatus === toStatus) {
    return false;
  }

  const allowedStatuses =
    PAYMENT_TRANSACTION_STATUS_TRANSITIONS[fromStatus] || [];

  if (!allowedStatuses.includes(toStatus)) {
    throw new AppError("PAYMENT_STATUS_TRANSITION_INVALID", 409, "status", {
      from: fromStatus,
      to: toStatus,
    });
  }

  return true;
};

export const updatePaymentTransactionStatusService = async ({
  transactionId,
  toStatus,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
  eventCode = PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
  message = "",
  providerReference,
  failureReason,
  updatedBy = null,
  extraUpdates = {},
  req = null,
  auditAction = AUDIT_ACTIONS.PAYMENT_STATUS_CHANGE,
  providerResult = null,
  failIfAlreadyTransitioned = false,
  session = null,
}) => {
  validateObjectId(transactionId, "transactionId");

  let transactionQuery = PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  }).select("+events +metadata");
  if (session) transactionQuery = transactionQuery.session(session);
  const transaction = await transactionQuery;

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  const fromStatus = transaction.status;
  const before = transaction.toObject();
  const changed = validateStatusTransition({ fromStatus, toStatus });

  if (!changed) {
    return transaction;
  }

  const setUpdates = {
    status: toStatus,
    updatedBy: updatedBy || null,
  };

  const effectiveProviderReference =
    providerReference !== undefined
      ? String(providerReference || "").trim()
      : transaction.providerReference;

  if (providerReference !== undefined) {
    setUpdates.providerReference = effectiveProviderReference;
  }

  if (failureReason !== undefined) {
    setUpdates.failureReason = String(failureReason || "").trim();
  }

  const allowedExtraFields = [
    "booking",
    "verifiedBy",
    "verifiedAt",
    "rejectionReason",
    "transferReference",
    "transferDate",
    "expiresAt",
    "notes",
    "bankAccount",
    "bankAccountSnapshot",
    "notificationDeliveryIntent",
    "credit",
  ];

  allowedExtraFields.forEach((field) => {
    if (extraUpdates[field] !== undefined) {
      setUpdates[field] = extraUpdates[field];
    }
  });

  /*
  تحديث الحالة والـTimeline في عملية ذرية واحدة.

  شرط status يمنع Webhooks المتزامنة من تسجيل الانتقال
  نفسه مرتين بعد أن تقرأ كلتاهما الحالة القديمة.
  */
  const atomicUpdate = {
    $set: setUpdates,
    $push: {
      events: {
        fromStatus,
        toStatus,
        source,
        eventCode,
        message: String(message || "").trim(),
        providerReference: String(effectiveProviderReference || "").trim(),
        createdBy: updatedBy || null,
      },
    },
  };

  if (TERMINAL_STATUSES.has(toStatus)) {
    atomicUpdate.$unset = {
      idempotencyKey: 1,
    };
  }

  const updatedTransaction = await PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      isDeleted: false,
      status: fromStatus,
    },
    atomicUpdate,
    {
      new: true,
      runValidators: true,
      ...(session ? { session } : {}),
    },
  ).select("+events +metadata");

  if (!updatedTransaction) {
    let currentQuery = PaymentTransaction.findOne({
      _id: transactionId,
      isDeleted: false,
    }).select("+events +metadata");
    if (session) currentQuery = currentQuery.session(session);
    const currentTransaction = await currentQuery;

    if (currentTransaction?.status === toStatus) {
      if (failIfAlreadyTransitioned) {
        throw new AppError("PAYMENT_CONCURRENT_CHANGE", 409, "status");
      }
      return currentTransaction;
    }

    throw new AppError("PAYMENT_CONCURRENT_CHANGE", 409, "status");
  }

  await recordPaymentTransactionAuditService({
    req,
    action: auditAction,
    transaction: updatedTransaction,
    before,
    providerResult,
    session,
  });

  if (updatedTransaction.booking) {
    await applyPaymentSummaryToBooking({
      bookingId: updatedTransaction.booking,
      session,
    });
  }

  if (!session) {
    await notifyRefundTransitionBestEffort({
      transaction: updatedTransaction,
      req,
    });
  }

  return updatedTransaction;
};

export const classifyVerifiedProviderReference = ({
  currentReference = "",
  verifiedReference = "",
  checkoutId = "",
} = {}) => {
  const current = String(currentReference || "").trim();
  const verified = String(verifiedReference || "").trim();
  const checkout = String(checkoutId || "").trim();

  if (!verified) return "MISSING_VERIFIED_REFERENCE";
  if (!current) return "SET";
  if (current === verified) return "NOOP";
  if (checkout && current === checkout) return "PROMOTE";
  return "CONFLICT";
};

/*
يحفظ المرجع المالي الموثق مستقلاً عن انتقال الحالة. هذا ضروري عند
إعادة التحقق من معاملة AUTHORIZED، ويمنع إنشاء Timeline مكرر لمجرد
إثراء المرجع.
*/
export const reconcileVerifiedProviderReferenceService = async ({
  transactionId,
  providerReference,
}) => {
  validateObjectId(transactionId, "transactionId");

  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  });

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  const classification = classifyVerifiedProviderReference({
    currentReference: transaction.providerReference,
    verifiedReference: providerReference,
    checkoutId: transaction.checkoutId,
  });

  if (classification === "MISSING_VERIFIED_REFERENCE") {
    throw new AppError("PROVIDER_REFERENCE_ABSENT", 502, "providerReference");
  }

  if (classification === "CONFLICT") {
    throw new AppError(
      "PAYMENT_PROVIDER_REFERENCE_CONFLICT",
      409,
      "providerReference",
    );
  }

  if (classification === "NOOP") return transaction;

  const currentReference = String(transaction.providerReference || "").trim();
  const verifiedReference = String(providerReference).trim();
  const referenceFilter = currentReference
    ? { providerReference: currentReference }
    : {
        $or: [
          { providerReference: "" },
          { providerReference: null },
          { providerReference: { $exists: false } },
        ],
      };
  const updated = await PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      isDeleted: false,
      ...referenceFilter,
    },
    { $set: { providerReference: verifiedReference } },
    { new: true, runValidators: true },
  );

  if (updated) return updated;

  const current = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  });
  const concurrentClassification = classifyVerifiedProviderReference({
    currentReference: current?.providerReference,
    verifiedReference,
    checkoutId: current?.checkoutId,
  });

  if (concurrentClassification === "NOOP") return current;

  throw new AppError(
    "PAYMENT_PROVIDER_REFERENCE_CONFLICT",
    409,
    "providerReference",
  );
};

export const markProviderHandoffStartedService = ({
  transactionId,
  now = new Date(),
  validUntil = null,
}) => {
  if (validUntil && (!Number.isFinite(new Date(validUntil).getTime()) || now >= new Date(validUntil))) return Promise.resolve(null);
  return PaymentTransaction.findOneAndUpdate(
    { _id: transactionId, providerHandoffStartedAt: null },
    { $set: { providerHandoffStartedAt: now } },
    { new: true },
  );
};

/*
=====================================================
Booking Conversion Lock
=====================================================

قفل ذري قصير يمنع Webhook وطلب Capture متزامنين من
تحويل المسودة نفسها إلى حجز مرتين. يُعد القفل منتهيًا
بعد خمس دقائق للتعافي من توقف العملية.
=====================================================
*/

export const acquirePaymentBookingConversionLockService = async ({
  transactionId,
}) => {
  validateObjectId(transactionId, "transactionId");

  const staleBefore = new Date(Date.now() - 5 * 60 * 1000);

  return PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      isDeleted: false,
      booking: null,
      $or: [
        { "metadata.bookingConversionInProgress": { $ne: true } },
        { "metadata.bookingConversionLockedAt": { $lte: staleBefore } },
      ],
    },
    {
      $set: {
        "metadata.bookingConversionInProgress": true,
        "metadata.bookingConversionLockedAt": new Date(),
      },
    },
    { new: true },
  ).select("+metadata +events");
};

export const releasePaymentBookingConversionLockService = async ({
  transactionId,
}) => {
  validateObjectId(transactionId, "transactionId");

  await PaymentTransaction.updateOne(
    { _id: transactionId },
    {
      $unset: {
        "metadata.bookingConversionInProgress": 1,
        "metadata.bookingConversionLockedAt": 1,
      },
    },
  );
};

/*
=====================================================
Attach Provider Checkout
=====================================================
*/

export const attachProviderCheckoutService = async ({
  transactionId,
  checkoutId,
  providerReference = "",
  redirectUrl = "",
  expiresAt = null,
  metadata = {},
  updatedBy = null,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.PROVIDER,
}) => {
  validateObjectId(transactionId, "transactionId");

  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  }).select("+events +metadata +redirectUrl");

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  if (checkoutId) transaction.checkoutId = String(checkoutId).trim();
  if (providerReference) {
    transaction.providerReference = String(providerReference).trim();
  }
  if (redirectUrl) transaction.redirectUrl = String(redirectUrl).trim();
  if (expiresAt) transaction.expiresAt = expiresAt;

  transaction.metadata = {
    ...(transaction.metadata || {}),
    ...(metadata && typeof metadata === "object" ? metadata : {}),
  };
  transaction.updatedBy = updatedBy || null;

  await recordPaymentTransactionEventService({
    transaction,
    fromStatus: transaction.status,
    toStatus: transaction.status,
    source,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.CHECKOUT_CREATED,
    message: "Provider checkout created",
    providerReference: transaction.providerReference,
    createdBy: updatedBy,
    save: false,
  });

  await transaction.save();

  return transaction;
};

/*
=====================================================
Mark Failed
=====================================================
*/

export const markPaymentTransactionFailedService = async ({
  transactionId,
  reason,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
  providerReference = "",
  updatedBy = null,
}) =>
  updatePaymentTransactionStatusService({
    transactionId,
    toStatus: PAYMENT_TRANSACTION_STATUSES.FAILED,
    source,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_FAILED,
    message: String(reason || "Payment transaction failed"),
    failureReason: reason,
    providerReference,
    updatedBy,
  });

/*
=====================================================
Booking Payment Summary
=====================================================
*/

export const calculateBookingPaymentSummary = async ({
  booking,
  session = null,
}) => {
  const query = PaymentTransaction.find({
    booking: booking._id,
    isDeleted: false,
  })
    .select("amount currency status +financialEvents")
    .lean();
  if (session) query.session(session);
  const transactions = await query;

  const { captured, refunded, netPaid } =
    summarizeConfirmedFinancialEvents(transactions);

  const quote = booking.paymentCurrencyQuote;
  if (quote?.paymentCurrency && transactions.some((transaction) =>
    String(transaction.currency || "").toUpperCase() !== String(quote.paymentCurrency).toUpperCase())) {
    throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "currency");
  }
  const frozenMinor = String(quote?.totalMinorUnits ?? "");
  if (quote?.paymentCurrency && (!/^\d+$/.test(frozenMinor) || !Number.isSafeInteger(Number(frozenMinor)))) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "paymentCurrencyQuote");
  }
  const totalPrice = quote?.paymentCurrency ? Number(frozenMinor) / 100 :
    Number(booking.pricing?.total ?? booking.pricing?.totalPrice) || 0;
  const remainingAmount = Math.max(0, roundPrice(totalPrice - netPaid));

  let paymentStatus = "pending";

  if (captured > 0 && refunded >= captured) {
    paymentStatus = "refunded";
  } else if (netPaid >= totalPrice && totalPrice > 0) {
    paymentStatus = "paid";
  } else if (netPaid > 0) {
    paymentStatus = "partial";
  }

  return {
    paidAmount: roundPrice(netPaid),
    remainingAmount,
    paymentStatus,
  };
};

export const applyPaymentSummaryToBooking = async ({
  bookingId,
  booking,
  dependencies = {},
  session = null,
}) => {
  const captureConfirmationBrandingSnapshot =
    dependencies.captureConfirmationBrandingSnapshot ||
    captureBookingConfirmationBrandingSnapshot;
  let targetBooking = booking;
  if (!targetBooking) {
    const query = Booking.findById(bookingId);
    if (session) query.session(session);
    targetBooking = await query;
  }

  if (!targetBooking) {
    throw new AppError("BOOKING_NOT_FOUND", 404, "booking");
  }

  const summary = await calculateBookingPaymentSummary({
    booking: targetBooking,
    session,
  });

  targetBooking.paidAmount = summary.paidAmount;
  targetBooking.remainingAmount = summary.remainingAmount;
  targetBooking.paymentStatus = summary.paymentStatus;

  const wasConfirmed = targetBooking.bookingStatus === "confirmed";
  if (
    targetBooking.bookingStatus !== "cancelled" &&
    summary.paymentStatus === "paid"
  ) {
    targetBooking.bookingStatus = "confirmed";
    targetBooking.confirmedAt = targetBooking.confirmedAt || new Date();
  } else if (
    targetBooking.bookingStatus !== "cancelled" &&
    !wasConfirmed &&
    summary.paymentStatus === "partial"
  ) {
    targetBooking.bookingStatus = "pending";
  }

  if (!wasConfirmed && targetBooking.bookingStatus === "confirmed") {
    const confirmationBrandingSnapshot =
      await captureConfirmationBrandingSnapshot();
    targetBooking.notificationDeliveryIntent =
      buildBookingConfirmedNotificationIntent({
        bookingId: targetBooking._id,
        recipientEmail: targetBooking.customer?.email || "",
        now: targetBooking.confirmedAt,
      });
    targetBooking.confirmationDocumentGenerationIntent =
      buildBookingConfirmationDocumentGenerationIntent({
        bookingId: targetBooking._id,
        now: targetBooking.confirmedAt,
        brandingSnapshot: confirmationBrandingSnapshot,
      });
  }

  await targetBooking.save(session ? { session } : undefined);

  return targetBooking;
};

/*
=====================================================
Public Transaction Status
=====================================================

يعيد البيانات الآمنة فقط لصفحة العميل.
لا يعيد Metadata أو Timeline أو Checkout URL أو Raw Payload.
=====================================================
*/

const normalizePublicTransactionStatus = (status) =>
  String(status || "").toUpperCase();

export const getPublicPaymentTransactionStatusService = async ({
  transactionId,
  userId,
}) => {
  validateObjectId(transactionId, "transactionId");

  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    user: userId,
    isDeleted: false,
  })
    .select(
      [
        "status",
        "methodCode",
        "providerCode",
        "amount",
        "currency",
        "booking",
        "bankAccount",
        "bankAccountSnapshot",
        "creditCollectionOf",
        "failureReason",
        "updatedAt",
      ].join(" "),
    )
    .lean();

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  return {
    transactionId: transaction._id,
    status: normalizePublicTransactionStatus(transaction.status),
    paymentMethodCode: transaction.methodCode,
    providerCode: transaction.providerCode || "",
    amount: transaction.amount,
    currency: transaction.currency,
    bookingId: transaction.booking || null,
    bankAccount:
      String(transaction.methodCode || "").toUpperCase() === "BANK_TRANSFER"
        ? transaction.bankAccountSnapshot || {}
        : null,
    requiresReference:
      String(transaction.methodCode || "").toUpperCase() === "BANK_TRANSFER",
    requiresAttachment:
      String(transaction.methodCode || "").toUpperCase() === "BANK_TRANSFER",
    instructionsAr: String(
      transaction.bankAccountSnapshot?.notesAr || "",
    ).trim(),
    instructionsEn: String(
      transaction.bankAccountSnapshot?.notesEn || "",
    ).trim(),
    isCreditCollection: Boolean(transaction.creditCollectionOf),
    failureMessage: transaction.failureReason || "",
    updatedAt: transaction.updatedAt,
  };
};

export const getPublicDraftPaymentStatusService = async ({ draftId, userId }) => {
  validateObjectId(draftId, "draftId");
  const draft = await DraftBooking.exists({ _id: draftId, user: userId, isDeleted: { $ne: true } });
  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
  const blocking = await findBlockingPublicPaymentForDraftService({ draftBookingId: draftId });
  const transaction = blocking || await PaymentTransaction.findOne({ draftBooking: draftId, user: userId, isDeleted: false })
    .select("_id").sort({ createdAt: -1, _id: -1 }).lean();
  if (!transaction) return null;
  return getPublicPaymentTransactionStatusService({ transactionId: transaction._id, userId });
};

// A booking owner needs a narrow, read-only view of an approved CREDIT debt
// and any bank-transfer collection created for it.  This deliberately exposes
// neither provider metadata nor another customer's financial activity.
export const getPublicBookingCreditDebtService = async ({
  bookingId,
  userId,
}) => {
  validateObjectId(bookingId, "bookingId");

  const creditTransaction = await PaymentTransaction.findOne({
    booking: bookingId,
    user: userId,
    isDeleted: false,
    methodCode: "CREDIT",
    status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
    "credit.approvalStatus": "APPROVED",
  })
    .select("amount currency status credit.dueDate credit.reservation.amount")
    .lean();

  if (!creditTransaction) return null;

  const collections = await PaymentTransaction.find({
    creditCollectionOf: creditTransaction._id,
    user: userId,
    isDeleted: false,
  })
    .select(
      "amount currency status methodCode transferReference createdAt updatedAt",
    )
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  const pendingCollection = collections.find((item) =>
    [
      PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
      PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
    ].includes(item.status),
  );

  return {
    transactionId: creditTransaction._id,
    // Booking payloads keep the canonical persisted status values.  The
    // standalone public transaction endpoint is the only deliberate
    // upper-case presentation contract.
    status: creditTransaction.status,
    amount: creditTransaction.amount,
    currency: creditTransaction.currency,
    remainingAmount: Math.max(
      0,
      roundPrice(creditTransaction.credit?.reservation?.amount || 0),
    ),
    dueDate: creditTransaction.credit?.dueDate || null,
    collections: collections.map((item) => ({
      transactionId: item._id,
      status: item.status,
      amount: item.amount,
      currency: item.currency,
      paymentMethodCode: item.methodCode,
      transferReference: item.transferReference || "",
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    })),
    collection: pendingCollection
      ? {
          transactionId: pendingCollection._id,
          status: pendingCollection.status,
          amount: pendingCollection.amount,
          currency: pendingCollection.currency,
          updatedAt: pendingCollection.updatedAt,
        }
      : null,
  };
};

/*
=====================================================
Attach Booking To Payment Transaction
=====================================================

يربط الحجز النهائي بالمعاملة بعد نجاح تحويل المسودة.
هذه هي الدالة الوحيدة التي يجب استخدامها لربط Booking
بـPaymentTransaction من خارج هذه الخدمة.
=====================================================
*/

export const attachBookingToPaymentTransactionService = async ({
  transactionId,
  bookingId,
  updatedBy = null,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
  message = "Booking attached to payment transaction",
  session = null,
}) => {
  validateObjectId(transactionId, "transactionId");
  validateObjectId(bookingId, "bookingId");

  let transactionQuery = PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  }).select("+events");
  if (session) transactionQuery = transactionQuery.session(session);
  const transaction = await transactionQuery;

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  if (
    transaction.booking &&
    String(transaction.booking) !== String(bookingId)
  ) {
    throw new AppError("PAYMENT_BOOKING_CONFLICT", 409, "bookingId");
  }

  if (transaction.booking) {
    return transaction;
  }

  transaction.booking = bookingId;
  transaction.updatedBy = updatedBy || null;

  await recordPaymentTransactionEventService({
    transaction,
    fromStatus: transaction.status,
    toStatus: transaction.status,
    source,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BOOKING_ATTACHED,
    message,
    providerReference: transaction.providerReference,
    createdBy: updatedBy,
    save: false,
    session,
  });

  await transaction.save(session ? { session } : undefined);

  return transaction;
};

/*
=====================================================
Detach Booking From Payment Transaction
=====================================================

تستخدم فقط ضمن Rollback إذا فشل إنشاء الحجز بعد ربطه
بالمعاملة. لا تحذف المعاملة المالية.
=====================================================
*/

export const detachBookingFromPaymentTransactionService = async ({
  transactionId,
  bookingId = null,
  updatedBy = null,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
  message = "Booking detached during rollback",
  session = null,
}) => {
  validateObjectId(transactionId, "transactionId");

  let transactionQuery = PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  }).select("+events");
  if (session) transactionQuery = transactionQuery.session(session);
  const transaction = await transactionQuery;

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  if (!transaction.booking) {
    return transaction;
  }

  if (bookingId && String(transaction.booking) !== String(bookingId)) {
    return transaction;
  }

  transaction.booking = null;
  transaction.updatedBy = updatedBy || null;

  await recordPaymentTransactionEventService({
    transaction,
    fromStatus: transaction.status,
    toStatus: transaction.status,
    source,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BOOKING_DETACHED,
    message,
    providerReference: transaction.providerReference,
    createdBy: updatedBy,
    save: false,
    session,
  });

  await transaction.save(session ? { session } : undefined);

  return transaction;
};

/*
=====================================================
Record Booking Conversion Failure
=====================================================

فشل إنشاء الحجز لا يعني أن الدفع فشل.
إذا كانت العملية Captured نحولها إلى
paid_pending_booking ونحتفظ بسبب الفشل المنظف.
=====================================================
*/

export const recordBookingConversionFailureService = async ({
  transactionId,
  reason,
  updatedBy = null,
  source = PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
}) => {
  validateObjectId(transactionId, "transactionId");

  const transaction = await findPaymentTransactionService({
    transactionId,
    includeEvents: true,
  });

  const safeReason = String(reason || "Booking conversion failed").trim();

  if (
    transaction.status === PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING
  ) {
    return transaction;
  }

  return updatePaymentTransactionStatusService({
    transactionId,
    toStatus: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    source,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BOOKING_CONVERSION_FAILED,
    message: safeReason,
    updatedBy,
    extraUpdates: {
      notes: safeReason,
    },
  });
};

/*
=====================================================
Attach Bank Transfer Proof
=====================================================

يحفظ إثبات التحويل داخل الطبقة المركزية فقط، ثم
ينقل المعاملة إلى pending_verification ويسجل الحدث.
=====================================================
*/

export const attachBankTransferProofService = async ({
  transactionId,
  transferReference = "",
  proofAttachments = [],
  submittedBy = null,
}) => {
  validateObjectId(transactionId, "transactionId");

  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
    status: {
      $in: [
        PAYMENT_TRANSACTION_STATUSES.PENDING,
        PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
        PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
      ],
    },
  })
    .select("+events")
    .populate({
      path: "paymentConfigurationId",
      select:
        "configurationType requiresAttachment requiresReference isActive isDeleted",
    });

  if (!transaction) {
    throw new AppError("PAYMENT_PROOF_NOT_ALLOWED", 404, "transactionId");
  }

  const configuration = transaction.paymentConfigurationId;
  const isCreditBankCollection =
    transaction.methodCode === "BANK_TRANSFER" &&
    Boolean(transaction.creditCollectionOf);
  const isAdvanceBalanceTopUp =
    transaction.purpose === PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP &&
    transaction.methodCode === "BANK_TRANSFER";

  if (
    !isCreditBankCollection &&
    !isAdvanceBalanceTopUp &&
    (!configuration || configuration.configurationType !== "BANK_ACCOUNT")
  ) {
    throw new AppError("PAYMENT_PROOF_NOT_BANK_TRANSFER", 400, "transactionId");
  }

  // Credit collection requests are created by an administrator for an
  // existing confirmed booking. Only their original debtor may submit the
  // proof; the transaction's stored user is the authority, never a client
  // supplied identifier.
  if (
    (isCreditBankCollection || isAdvanceBalanceTopUp) &&
    (!submittedBy || String(transaction.user || "") !== String(submittedBy))
  ) {
    throw new AppError("PAYMENT_PROOF_NOT_ALLOWED", 404, "transactionId");
  }

  const normalizedReference = String(transferReference || "").trim();

  if (
    (isCreditBankCollection ||
      isAdvanceBalanceTopUp ||
      configuration?.requiresReference) &&
    !normalizedReference
  ) {
    const error = new AppError(
      "PAYMENT_REFERENCE_REQUIRED",
      400,
      "transferReference",
    );

    error.errors = {
      transferReference: "الرقم المرجعي للحوالة مطلوب",
    };

    throw error;
  }

  const attachments = Array.isArray(proofAttachments) ? proofAttachments : [];

  if (
    (isCreditBankCollection ||
      isAdvanceBalanceTopUp ||
      configuration?.requiresAttachment) &&
    attachments.length === 0
  ) {
    const error = new AppError(
      "PAYMENT_PROOF_REQUIRED",
      400,
      "proofAttachments",
    );

    error.errors = {
      proofAttachments: "يرجى إرفاق إيصال التحويل",
    };

    throw error;
  }

  const submittedAt = new Date();
  const fromStatus = transaction.status;

  transaction.transferReference = normalizedReference;
  transaction.proofAttachments = attachments;
  transaction.transferDate = submittedAt;
  transaction.rejectionReason = "";
  transaction.updatedBy = submittedBy || null;

  if (
    transaction.status !== PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION
  ) {
    validateStatusTransition({
      fromStatus,
      toStatus: PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
    });

    transaction.status = PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION;
  }

  await recordPaymentTransactionEventService({
    transaction,
    fromStatus,
    toStatus: PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.PUBLIC_API,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.BANK_TRANSFER_SUBMITTED,
    message: "Bank transfer proof submitted for review",
    createdBy: submittedBy,
    save: false,
  });

  await transaction.save();

  return transaction;
};
