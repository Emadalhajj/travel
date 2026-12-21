/*
=====================================================
Payment Transaction Admin Service
=====================================================

خدمات الإدارة الخاصة بمعاملات الدفع.

المسؤوليات:
-----------------------------------------------------
- جلب قائمة المعاملات مع البحث والفلترة.
- جلب تفاصيل معاملة مع Timeline آمن.
- Capture للمعاملات التي لا تحتاج اتصالًا بمزود.
- Refund الإداري للطرق البنكية واليدوية.
- Cancel للمعاملات غير النهائية.

مهم:
-----------------------------------------------------
لا تنفذ هذه الخدمة أي عملية Provider وهمية.
المعاملة الإلكترونية لا تصبح Captured أو Refunded
محليًا قبل نجاح العملية لدى مزود الدفع.
=====================================================
*/

import mongoose from "mongoose";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Booking from "../../models/booking/booking-model.js";

import AppError from "../../utils/AppError.js";
import {
  operationalLogger,
  safeErrorContext,
} from "../../utils/operational-logger.js";

import {
  PAYMENT_TRANSACTION_STATUSES,
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";

import {
  PAYMENT_TRANSACTION_EVENT_CODES,
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";

import {
  findPaymentTransactionService,
  updatePaymentTransactionStatusService,
  applyPaymentSummaryToBooking,
} from "./paymentTransaction-service.js";
import { getPaymentProviderByIdService } from "./payment-provider-service.js";
import { completeProviderPaymentService } from "./complete-provider-payment-service.js";
import { recoverCapturedPaymentTransactionService } from "./payment-recovery-service.js";
import { appendConfirmedFinancialEvent, normalizeFinancialEvent, buildFinancialOperationTransition } from "./payment-financial-event-service.js";
import {
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCES,
} from "../../constants/payments/payment-financial-events.js";
import {
  cancelProviderPayment,
  captureProviderPayment,
  refundProviderPayment,
} from "./providers/payment-provider-factory.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import {
  DEFAULT_INVENTORY_HOLD_DURATION_MS,
  findInventoryHoldByPaymentTransactionService,
  updateInventoryHoldExpiryService,
} from "../booking/inventory-hold-service.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import { buildInventoryRequirementsFromDraft } from "../draft-bookings/draft-inventory-builder.js";
import { calculateCancellationEntitlement, allocateApprovedFxRefund } from "../booking/cancellation-entitlement-service.js";

const draftRequiresInventoryHold = async (draftBooking) => {
  const draft = await DraftBooking.findById(draftBooking?._id || draftBooking);
  if (!draft) return true;
  const requirements = buildInventoryRequirementsFromDraft({ draft });
  return Boolean(
    requirements.programReservation ||
    requirements.inventoryReservations.length,
  );
};

const validateObjectId = (value, field = "transactionId") => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, field);
  }
};

const normalizeCode = (value = "") =>
  String(value || "")
    .trim()
    .toUpperCase();

const normalizeStatus = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase();

const escapeRegExp = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const protectDraftInventoryHoldBeforeCapture = async ({
  transaction,
  findHold = findInventoryHoldByPaymentTransactionService,
  extendHold = updateInventoryHoldExpiryService,
  requiresHold = draftRequiresInventoryHold,
  now = () => new Date(),
}) => {
  if (!hasExternalProvider(transaction) || !transaction?.draftBooking) {
    return null;
  }
  const linkedHold = await findHold({
    paymentTransaction: transaction._id,
  });
  if (!linkedHold?._id) {
    // Drafts with nothing reservable (visa, extras, flights) never get a hold.
    if (!(await requiresHold(transaction.draftBooking))) return null;
    throw new AppError("PAYMENT_HOLD_MISMATCH", 409, "inventoryHold");
  }
  return extendHold({
    holdId: linkedHold._id,
    expiresAt: new Date(now().getTime() + DEFAULT_INVENTORY_HOLD_DURATION_MS),
  });
};

const hasExternalProvider = (transaction) =>
  Boolean(
    transaction?.paymentProvider ||
    String(transaction?.providerCode || "").trim(),
  );

export const canCaptureManualPaymentTransaction = (transaction) =>
  !hasExternalProvider(transaction) &&
  normalizeCode(transaction?.methodCode) === "CASH" &&
  transaction?.status === PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL;

const ACTIVE_OPERATION_STATUSES = ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"];

const buildOperationKey = (type, transactionId) =>
  `payment:${String(transactionId)}:${String(type).toLowerCase()}`;

export const createFinancialOperationClaim =
  ({ PaymentTransactionModel = PaymentTransaction } = {}) =>
  async ({
    transaction,
    type,
    amount = transaction.amount,
    operationKey = "",
    componentAllocations,
  }) => {
    const key =
      String(operationKey || "").trim() ||
      buildOperationKey(type, transaction._id);
    const normalizedAllocations = componentAllocations === undefined ? undefined : normalizeFinancialEvent({
      operationKey: key, type, amount, currency: transaction.currency, occurredAt: new Date(),
      evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN, componentAllocations,
    }).componentAllocations;
    const operation = {
      type, key, status: "CLAIMED", previousStatus: transaction.status, amount,
      currency: transaction.currency, ...(normalizedAllocations ? { componentAllocations: normalizedAllocations } : {}),
      startedAt: new Date(), completedAt: null, providerOperationReference: "", lastError: "",
    };
    const previousOperation = transaction.financialOperation?.toObject?.() || transaction.financialOperation;
    const alreadyRecorded = (transaction.refundOperationHistory || []).some((item) =>
      item.key === previousOperation?.key && item.status === previousOperation?.status);
    const history = [
      ...(previousOperation?.type === "REFUND" && !alreadyRecorded ? [previousOperation] : []),
      ...(type === "REFUND" ? [operation] : []),
    ];
    const claimed = await PaymentTransactionModel.findOneAndUpdate(
      {
        _id: transaction._id,
        isDeleted: false,
        status: transaction.status,
        ...(previousOperation ? { "financialOperation.key": previousOperation.key, "financialOperation.status": previousOperation.status } : {}),
        $or: [
          { financialOperation: { $exists: false } },
          { "financialOperation.status": { $in: ["FAILED"] },
            ...(type === "REFUND" ? { "financialOperation.key": { $ne: key } } : {}) },
          {
            "financialOperation.status": "SUCCEEDED",
            "financialOperation.type": { $ne: type },
          },
          ...(type === "REFUND" && operationKey ? [{
            "financialOperation.status": "SUCCEEDED",
            "financialOperation.key": { $ne: key },
          }] : []),
        ],
      },
      {
        $set: {
          financialOperation: operation,
        },
        ...(history.length ? { $push: { refundOperationHistory: { $each: history } } } : {}),
      },
      { new: true, runValidators: true },
    ).select("+financialOperation");

    if (claimed) return { transaction: claimed, key, resume: false };

    const current = await PaymentTransactionModel.findOne({
      _id: transaction._id,
      isDeleted: false,
    }).select("+financialOperation");

    if (
      current?.financialOperation?.key === key &&
      Math.abs(
        Number(current.financialOperation.amount || 0) - Number(amount || 0),
      ) >= 0.01
    ) {
      throw new AppError(
        "FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT",
        409,
        "operationKey",
      );
    }

    if (current?.financialOperation?.key === key && normalizedAllocations &&
        JSON.stringify((current.financialOperation.componentAllocations || []).map((item) => ({ sourceType: item.sourceType, sourceId: item.sourceId, amount: item.amount, currency: item.currency }))) !== JSON.stringify(normalizedAllocations)) {
      throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "operationKey");
    }

    if (
      current?.financialOperation?.key === key &&
      current.financialOperation.status === "SUCCEEDED"
    ) {
      return { transaction: current, key, resume: true };
    }

    if (
      current?.financialOperation?.key === key &&
      current.financialOperation.status === "PROVIDER_PENDING"
    ) {
      return { transaction: current, key, providerPending: true };
    }

    const operationStatus = current?.financialOperation?.status;
    if (ACTIVE_OPERATION_STATUSES.includes(operationStatus)) {
      throw new AppError(
        "PAYMENT_OPERATION_IN_PROGRESS",
        409,
        "financialOperation",
      );
    }
    throw new AppError("PAYMENT_CONCURRENT_CHANGE", 409, "financialOperation");
  };

const claimFinancialOperation = createFinancialOperationClaim();

const updateFinancialOperation = async ({
  transactionId,
  key,
  status,
  providerResult = null,
  error = null,
}) =>
  PaymentTransaction.findOneAndUpdate(
    {
      _id: transactionId,
      "financialOperation.key": key,
      "financialOperation.status": { $in: ACTIVE_OPERATION_STATUSES },
    },
    buildFinancialOperationTransition({
        status,
        completedAt: ["SUCCEEDED", "FAILED"].includes(
          status,
        )
          ? new Date()
          : null,
        ...((providerResult?.operationReference || providerResult?.providerReference) ? {
          providerOperationReference: providerResult.operationReference || providerResult.providerReference,
        } : {}),
        lastError: error
          ? String(error?.code || error?.message || error).slice(0, 1000)
          : "",
    }),
    { new: true },
  ).select("+financialOperation");

export const resolveAdminPaymentReference = (transaction = {}) =>
  transaction.paymentReference ||
  transaction.providerReference ||
  transaction.transferReference ||
  "";

const executeExternalProviderOperation = async ({
  transaction,
  operation,
  operationKey,
  amount = transaction.amount,
}) => {
  if (!hasExternalProvider(transaction)) return null;

  if (!transaction.paymentProvider) {
    throw new AppError("PROVIDER_REFERENCE_ABSENT", 409, "providerId");
  }

  const provider = await getPaymentProviderByIdService({
    providerId: transaction.paymentProvider,
    exposeCredentials: true,
  });
  const providerConfig = {
    environment: provider.environment,
    baseUrl: provider.baseUrl,
    credentials: provider.credentials || {},
  };
  const payload = {
    providerCode: transaction.providerCode || provider.code,
    referencedPaymentId: transaction.providerReference,
    amount,
    currency: transaction.currency,
    providerConfig,
    operationKey,
    paymentReference: transaction.paymentReference,
  };
  const operations = {
    capture: captureProviderPayment,
    refund: refundProviderPayment,
    cancel: cancelProviderPayment,
  };
  return operations[operation](payload);
};

const buildAdminTransactionItem = (transaction) => ({
  transactionId: transaction._id,
  purpose: transaction.purpose || "BOOKING_PAYMENT",
  draftBookingId:
    transaction.draftBooking?._id || transaction.draftBooking || null,
  bookingId: transaction.booking?._id || transaction.booking || null,
  bookingNumber: transaction.booking?.bookingNumber || "",
  customer: transaction.booking?.customer || null,
  paymentConfigurationId:
    transaction.paymentConfigurationId?._id ||
    transaction.paymentConfigurationId ||
    null,
  paymentMethodCode: transaction.methodCode,
  paymentMethodNameAr: transaction.methodNameAr || "",
  paymentMethodNameEn: transaction.methodNameEn || "",
  providerCode: transaction.providerCode || "",
  bankAccount: transaction.bankAccount || null,
  amount: transaction.amount,
  currency: transaction.currency,
  status: normalizeCode(transaction.status),
  paymentReference: transaction.paymentReference || "",
  displayReference: resolveAdminPaymentReference(transaction),
  providerReference: transaction.providerReference || "",
  checkoutId: transaction.checkoutId || "",
  transferReference: transaction.transferReference || "",
  transferDate: transaction.transferDate || null,
  failureReason: transaction.failureReason || "",
  rejectionReason: transaction.rejectionReason || "",
  verifiedBy: transaction.verifiedBy || null,
  verifiedAt: transaction.verifiedAt || null,
  createdBy: transaction.createdBy || null,
  updatedBy: transaction.updatedBy || null,
  createdAt: transaction.createdAt,
  updatedAt: transaction.updatedAt,
});

/*
=====================================================
List Payment Transactions
=====================================================
*/

export const listPaymentTransactionsAdminService = async ({
  page = 1,
  limit = 20,
  search = "",
  status = "",
  paymentMethodCode = "",
  collectionOnly = false,
  providerCode = "",
  bookingNumber = "",
  bookingId = "",
  draftBookingId = "",
  dateFrom = "",
  dateTo = "",
  sortBy = "createdAt",
  sortDirection = "desc",
} = {}) => {
  const safePage = Math.max(1, Number(page) || 1);

  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));

  const filter = {
    isDeleted: false,
  };

  if (status) {
    filter.status = normalizeStatus(status);
  }

  if (paymentMethodCode) {
    filter.methodCode = normalizeCode(paymentMethodCode);
  } else if (collectionOnly) {
    filter.methodCode = {
      $in: [PAYMENT_METHOD_CODES.CASH, PAYMENT_METHOD_CODES.BANK_TRANSFER],
    };
  }

  if (providerCode) {
    filter.providerCode = normalizeCode(providerCode);
  }

  if (bookingId) {
    validateObjectId(bookingId, "bookingId");
    filter.booking = bookingId;
  } else if (String(bookingNumber || "").trim()) {
    const booking = await Booking.findOne({
      bookingNumber: String(bookingNumber).trim(),
      isDeleted: false,
    })
      .select("_id")
      .lean();
    filter.booking = booking?._id ? booking._id : { $in: [] };
  }

  if (draftBookingId) {
    validateObjectId(draftBookingId, "draftBookingId");
    filter.draftBooking = draftBookingId;
  }

  if (dateFrom || dateTo) {
    filter.createdAt = {};

    if (dateFrom) {
      const start = new Date(dateFrom);

      if (Number.isNaN(start.getTime())) {
        throw new AppError("START_DATE_INVALID", 400, "dateFrom");
      }

      filter.createdAt.$gte = start;
    }

    if (dateTo) {
      const end = new Date(dateTo);

      if (Number.isNaN(end.getTime())) {
        throw new AppError("END_DATE_INVALID", 400, "dateTo");
      }

      end.setHours(23, 59, 59, 999);
      filter.createdAt.$lte = end;
    }
  }

  const normalizedSearch = String(search || "").trim();

  if (normalizedSearch) {
    const safeSearch = escapeRegExp(normalizedSearch);

    filter.$or = [
      {
        paymentReference: {
          $regex: safeSearch,
          $options: "i",
        },
      },
      {
        providerReference: {
          $regex: safeSearch,
          $options: "i",
        },
      },
      {
        checkoutId: {
          $regex: safeSearch,
          $options: "i",
        },
      },
      {
        transferReference: {
          $regex: safeSearch,
          $options: "i",
        },
      },
      {
        methodCode: {
          $regex: safeSearch,
          $options: "i",
        },
      },
      {
        providerCode: {
          $regex: safeSearch,
          $options: "i",
        },
      },
    ];
  }

  const allowedSortFields = new Set([
    "createdAt",
    "updatedAt",
    "amount",
    "status",
    "methodCode",
    "providerCode",
  ]);

  const safeSortBy = allowedSortFields.has(sortBy) ? sortBy : "createdAt";

  const safeSortDirection =
    String(sortDirection).toLowerCase() === "asc" ? 1 : -1;

  const skip = (safePage - 1) * safeLimit;

  const [items, total] = await Promise.all([
    PaymentTransaction.find(filter)
      .populate({
        path: "booking",
        select: "bookingNumber customer bookingStatus paymentStatus pricing",
      })
      .populate({
        path: "draftBooking",
        select: "customer status finalBooking",
      })
      .populate({
        path: "bankAccount",
        select:
          "bankNameAr bankNameEn accountNameAr accountNameEn iban currency",
      })
      .populate({
        path: "createdBy",
        select: "name firstName lastName username email",
      })
      .populate({
        path: "updatedBy",
        select: "name firstName lastName username email",
      })
      .sort({
        [safeSortBy]: safeSortDirection,
        _id: -1,
      })
      .skip(skip)
      .limit(safeLimit)
      .lean(),

    PaymentTransaction.countDocuments(filter),
  ]);

  return {
    items: items.map(buildAdminTransactionItem),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
      hasNextPage: safePage * safeLimit < total,
      hasPreviousPage: safePage > 1,
    },
  };
};

/*
=====================================================
Get Payment Transaction Details
=====================================================

تعيد Timeline والبيانات الإدارية الآمنة فقط.
لا تعيد metadata الداخلية أو raw gateway payload.
=====================================================
*/

export const getPaymentTransactionDetailsAdminService = async ({
  transactionId,
}) => {
  validateObjectId(transactionId, "transactionId");

  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  })
    .select("+events +financialOperation +metadata")
    .populate({
      path: "booking",
      select:
        "bookingNumber customer bookingStatus paymentStatus paidAmount remainingAmount pricing cancellationDecision",
    })
    .populate({
      path: "draftBooking",
      select: "customer status finalBooking currentStep",
    })
    .populate({
      // The transaction owner is the authoritative payer for standalone
      // top-ups and withdrawals, where no booking customer exists.
      path: "user",
      select:
        "name firstName lastName username email role commercialProfile.accountType",
    })
    .populate({
      path: "paymentConfigurationId",
      select:
        "sectionCode paymentMethodCode configurationType displayNameAr displayNameEn",
    })
    .populate({
      path: "paymentMethod",
      select: "code nameAr nameEn type",
    })
    .populate({
      path: "paymentProvider",
      select: "code nameAr nameEn environment",
    })
    .populate({
      path: "bankAccount",
      select:
        "bankNameAr bankNameEn accountNameAr accountNameEn beneficiaryName iban accountNumber swiftCode currency",
    })
    .populate({
      path: "createdBy updatedBy verifiedBy events.createdBy",
      select: "name firstName lastName username email role",
    })
    .lean();

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  // This bounded read is deliberately separate from the parent payment
  // summary. Pending bank requests are visible for review but never counted
  // as collected until their child transaction is captured.
  const creditCollectionLimit = 20;
  const collectionRows =
    transaction.methodCode === "CREDIT"
      ? await PaymentTransaction.find({
          creditCollectionOf: transaction._id,
          isDeleted: false,
        })
          .select(
            "amount currency methodCode status paymentReference transferReference transferDate verifiedAt rejectionReason createdAt",
          )
          .sort({ createdAt: -1, _id: -1 })
          .limit(creditCollectionLimit + 1)
          .lean()
      : [];
  const hasMoreCreditCollections =
    collectionRows.length > creditCollectionLimit;
  const creditCollections = collectionRows
    .slice(0, creditCollectionLimit)
    .map((item) => ({
      transactionId: item._id,
      amount: item.amount,
      currency: item.currency,
      paymentMethodCode: item.methodCode,
      status: normalizeCode(item.status),
      paymentReference: item.paymentReference || "",
      transferReference: item.transferReference || "",
      transferDate: item.transferDate || null,
      verifiedAt: item.verifiedAt || null,
      rejectionReason: item.rejectionReason || "",
      createdAt: item.createdAt,
    }));

  return {
    ...buildAdminTransactionItem(transaction),
    payer: transaction.user || null,
    advanceBalanceAccountId: transaction.advanceBalanceAccount || null,
    draftBooking: transaction.draftBooking || null,
    booking: transaction.booking || null,
    paymentConfiguration: transaction.paymentConfigurationId || null,
    paymentMethod: transaction.paymentMethod || null,
    paymentProvider: transaction.paymentProvider || null,
    bankAccountSnapshot: transaction.bankAccountSnapshot || {},
    proofAttachments: transaction.proofAttachments || [],
    payoutAttachments: transaction.payoutAttachments || [],
    payoutProofRequired: Boolean(transaction.metadata?.payoutProofRequired),
    notes: transaction.notes || "",
    credit: transaction.credit || null,
    creditCollections: {
      items: creditCollections,
      limit: creditCollectionLimit,
      hasMore: hasMoreCreditCollections,
    },
    operationState: transaction.financialOperation
      ? {
          type: transaction.financialOperation.type,
          status: transaction.financialOperation.status,
          startedAt: transaction.financialOperation.startedAt,
          completedAt: transaction.financialOperation.completedAt,
        }
      : null,
    timeline: Array.isArray(transaction.events)
      ? transaction.events.map((event) => ({
          fromStatus: event.fromStatus ? normalizeCode(event.fromStatus) : null,
          toStatus: event.toStatus ? normalizeCode(event.toStatus) : null,
          source: event.source,
          eventCode: event.eventCode,
          message: event.message || "",
          providerReference: event.providerReference || "",
          createdAt: event.createdAt,
          createdBy: event.createdBy || null,
        }))
      : [],
  };
};

// Read-only allocation quote.  It never moves money; execution rechecks all
// values in the transaction in allocateAdvanceTopUpToCreditService.
export const getAdvanceTopUpAllocationQuoteAdminService = async ({
  transactionId,
}) => {
  validateObjectId(transactionId, "transactionId");
  const topUp = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  })
    .select("purpose status amount currency user +advanceBalanceAllocation")
    .lean();
  if (!topUp || topUp.purpose !== PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }
  const allocation = topUp.advanceBalanceAllocation || null;
  const allocatedCreditAmount = Number(allocation?.creditAmount || 0);
  const allocatedBalanceAmount = Number(allocation?.balanceAmount || 0);
  const totalAmount = Number(topUp.amount || 0);
  const remainingAllocatableAmount = allocation ? 0 : totalAmount;
  const eligible =
    topUp.status === PAYMENT_TRANSACTION_STATUSES.CAPTURED && !allocation;
  const debtRows = eligible
    ? await PaymentTransaction.find({
        user: topUp.user,
        currency: topUp.currency,
        methodCode: "CREDIT",
        status: PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
        isDeleted: false,
        "credit.reservation.amount": { $gt: 0 },
      })
        .select("amount currency booking credit.reservation.amount")
      .populate({ path: "booking", select: "bookingNumber" })
        .sort({ createdAt: 1, _id: 1 })
        .limit(50)
        .lean()
    : [];
  const outstandingCredit = debtRows
    .map((row) => ({
      transactionId: row._id,
      bookingId: row.booking?._id || row.booking || null,
      bookingNumber: row.booking?.bookingNumber || "",
      remainingAmount: Number(row.credit?.reservation?.amount || 0),
      currency: row.currency,
    }))
    .filter((row) => row.remainingAmount > 0);
  const totalOutstandingCredit = outstandingCredit.reduce(
    (sum, row) => sum + row.remainingAmount,
    0,
  );
  return {
    transactionId: topUp._id,
    status: String(topUp.status || "").toUpperCase(),
    currency: topUp.currency,
    receivedAmount: totalAmount,
    allocatedCreditAmount,
    allocatedBalanceAmount,
    remainingAllocatableAmount,
    maxCreditAllocation: Math.min(
      remainingAllocatableAmount,
      totalOutstandingCredit,
    ),
    maxBalanceAllocation: remainingAllocatableAmount,
    eligible,
    outstandingCredit,
  };
};

/*
=====================================================
Capture Payment Transaction
=====================================================

تستخدم للطرق اليدوية أو نتيجة مزود تم تنفيذها خارجيًا
عبر Adapter موثوق. لا تنفذ Capture وهميًا للمزود.
=====================================================
*/

export const capturePaymentTransactionAdminService = async ({
  transactionId,
  notes = "",
  userId = null,
  req = null,
}) => {
  const transaction = await findPaymentTransactionService({
    transactionId,
  });
  const isProviderPayment = hasExternalProvider(transaction);

  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.CAPTURED) {
    if (
      !isProviderPayment &&
      normalizeCode(transaction.methodCode) === "CASH" &&
      transaction.draftBooking &&
      !transaction.booking
    ) {
      try {
        await recoverCapturedPaymentTransactionService({ transactionId, req });
        return await findPaymentTransactionService({ transactionId });
      } catch (error) {
        operationalLogger.error(
          "manual_cash_booking_recovery_failed",
          safeErrorContext(error, {
            transactionId: String(transactionId),
            operation: "manual_cash_booking_recovery",
          }),
        );
      }
    }
    return transaction;
  }

  if (!isProviderPayment && !canCaptureManualPaymentTransaction(transaction)) {
    throw new AppError("PAYMENT_CAPTURE_NOT_AUTHORIZED", 409, "status");
  }

  /*
    معاملات المزود لا تُحصّل قبل أن يؤكد التحقق الخارجي
    أنها AUTHORIZED. PROCESSING تعني أن التحقق لم يكتمل بعد.
    */
  if (
    isProviderPayment &&
    transaction.status !== PAYMENT_TRANSACTION_STATUSES.AUTHORIZED
  ) {
    throw new AppError("PAYMENT_CAPTURE_NOT_AUTHORIZED", 409, "status");
  }

  if (
    isProviderPayment &&
    !String(transaction.providerReference || "").trim()
  ) {
    throw new AppError("PROVIDER_REFERENCE_ABSENT", 409, "providerReference");
  }

  await protectDraftInventoryHoldBeforeCapture({ transaction });

  const claim = await claimFinancialOperation({
    transaction,
    type: "CAPTURE",
  });
  let providerResult = null;

  if (!claim.resume) {
    try {
      providerResult = await executeExternalProviderOperation({
        transaction: claim.transaction,
        operation: "capture",
        operationKey: claim.key,
      });
    } catch (error) {
      await updateFinancialOperation({
        transactionId,
        key: claim.key,
        status: "UNKNOWN",
        error,
      });
      throw error;
    }
  }

  await appendConfirmedFinancialEvent({
    transactionId,
    operationKey: claim.key,
    type: FINANCIAL_EVENT_TYPES.CAPTURE,
    amount: providerResult?.amount || transaction.amount,
    currency: providerResult?.currency || transaction.currency,
    occurredAt: providerResult?.timestamp || new Date(),
    evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN,
    providerReference:
      providerResult?.providerReference || transaction.providerReference,
  });

  let updated = await updatePaymentTransactionStatusService({
    transactionId,
    toStatus: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CAPTURED,
    message: String(notes || "").trim() || "Payment captured by administrator",
    updatedBy: userId,
    req,
    auditAction: AUDIT_ACTIONS.CAPTURE,
    providerResult,
    providerReference: providerResult?.providerReference || undefined,
    extraUpdates: {
      notes: String(notes || "").trim(),
    },
  });

  await updateFinancialOperation({
    transactionId,
    key: claim.key,
    status: "SUCCEEDED",
    providerResult,
  });

  if (providerResult && updated.draftBooking) {
    await completeProviderPaymentService({ transactionId, req });
    updated = await findPaymentTransactionService({ transactionId });
  } else if (!isProviderPayment && updated.draftBooking) {
    try {
      await recoverCapturedPaymentTransactionService({ transactionId, req });
      updated = await findPaymentTransactionService({ transactionId });
    } catch (error) {
      // The cash collection is already immutable at this point. Periodic
      // recovery remains the safe fallback if the immediate booking step is
      // temporarily unavailable.
      operationalLogger.error(
        "manual_cash_booking_recovery_failed",
        safeErrorContext(error, {
          transactionId: String(transactionId),
          operation: "manual_cash_booking_recovery",
        }),
      );
    }
  }

  return updated;
};

/*
=====================================================
Refund Payment Transaction
=====================================================

النسخة الحالية تدعم Full Refund للطرق اليدوية
والتحويل البنكي. معاملات المزود تتطلب Refund Adapter.
=====================================================
*/

export const refundPaymentTransactionAdminService = async ({
  transactionId,
  reason = "",
  amount = null,
  operationKey = "",
  userId = null,
  req = null,
}) => {
  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  }).select("+financialEvents +financialOperation +refundOperationHistory");
  if (!transaction)
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");

  // A conclusively failed operation needs a new provider idempotency key.
  // Deriving it from the prior key makes concurrent retries converge.
  const previousOperation = transaction.financialOperation;
  if (operationKey && previousOperation?.type === "REFUND" && previousOperation.status === "FAILED" &&
      (previousOperation.key === operationKey || previousOperation.key.startsWith(`${operationKey}:retry`))) {
    operationKey = `${previousOperation.key}:retry`;
  }

  if (operationKey) {
    const previous = (transaction.financialEvents || []).find((event) => event.operationKey === operationKey);
    if (previous) {
      if (previous.type !== FINANCIAL_EVENT_TYPES.REFUND ||
          (amount != null && Math.abs(Number(previous.amount) - Number(amount)) >= 0.01)) {
        throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "operationKey");
      }
      if (transaction.booking) await applyPaymentSummaryToBooking({ bookingId: transaction.booking });
      return transaction;
    }
  }

  // A child CREDIT collection changes the debt reservation as well as its
  // own financial evidence. The generic refund endpoint has no booking
  // cancellation fence, so it must never be allowed to mutate it directly.
  if (transaction.creditCollectionOf) {
    throw new AppError(
      "CREDIT_CANCELLATION_REFUND_REQUIRED",
      409,
      "transactionId",
    );
  }

  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.REFUNDED)
    return transaction;
  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING)
    return transaction;

  const captured = (transaction.financialEvents || [])
    .filter((event) => event.type === FINANCIAL_EVENT_TYPES.CAPTURE)
    .reduce((sum, event) => sum + Number(event.amount || 0), 0);
  const refunded = (transaction.financialEvents || [])
    .filter((event) => event.type === FINANCIAL_EVENT_TYPES.REFUND)
    .reduce((sum, event) => sum + Number(event.amount || 0), 0);
  const remainingCaptured =
    Math.round(Math.max(0, captured - refunded) * 100) / 100;
  const requestedAmount =
    amount == null ? remainingCaptured : Math.round(Number(amount) * 100) / 100;
  if (!(requestedAmount > 0) || requestedAmount > remainingCaptured) {
    throw new AppError("PAYMENT_REFUND_EXCEEDS_CAPTURED", 409, "amount");
  }

  const allowedStatuses = new Set([
    PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    PAYMENT_TRANSACTION_STATUSES.SUCCESS,
    PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
    LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
  ]);

  if (!allowedStatuses.has(transaction.status)) {
    throw new AppError("PAYMENT_REFUND_NOT_PAID", 409, "status");
  }

  let componentAllocations;
  if (transaction.booking) {
    const booking = await Booking.findOne({ _id: transaction.booking, isDeleted: false });
    if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "booking");
    if (booking.paymentCurrencyQuote?.paymentCurrency) {
      const decision = booking.cancellationDecision;
      const expectedKey = `cancellation:${booking._id}:refund:${transaction._id}`;
      if (!decision || decision.reviewStatus !== "APPROVED" || !decision.eligible ||
          !(operationKey === expectedKey || operationKey.startsWith(`${expectedKey}:`))) {
        throw new AppError("CANCELLATION_REVIEW_REQUIRED", 409, "cancellationDecision");
      }
      const payments = await PaymentTransaction.find({ booking: booking._id, isDeleted: false })
        .select("currency +financialEvents +financialOperation");
      const capturedPayments = payments.filter((item) => (item.financialEvents || []).some((event) => event.type === FINANCIAL_EVENT_TYPES.CAPTURE));
      if (capturedPayments.length > 1) {
        throw new AppError("CANCELLATION_MULTIPLE_CAPTURE_REVIEW_REQUIRED", 409, "paymentTransaction");
      }
      if (capturedPayments.length !== 1 || String(capturedPayments[0]._id) !== String(transaction._id)) {
        throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "paymentTransaction");
      }
      const recalculated = calculateCancellationEntitlement({ booking, paymentTransactions: payments,
        requestedAt: decision.requestedAt, calculatedAt: decision.calculatedAt, origin: decision.origin,
        reason: decision.reason, noShow: decision.noShow, approvedResolution: decision.approvedResolution });
      const shape = (items) => items.map((item) => [item.sourceType, item.sourceId, item.currency,
        item.grossPaid, item.refundableAmount]);
      if (!recalculated.eligible || recalculated.currency !== decision.currency ||
          JSON.stringify(shape(recalculated.breakdown)) !== JSON.stringify(shape(decision.breakdown))) {
        throw new AppError("CANCELLATION_ENTITLEMENT_CHANGED", 409, "cancellationDecision");
      }
      const approvedAllocation = allocateApprovedFxRefund({ breakdown: decision.breakdown,
        amount: decision.approvedRefundAmount, currency: recalculated.currency });
      const approvedMap = new Map(approvedAllocation.map((row) => [`${row.sourceType}:${row.sourceId}`, Math.round(row.amount * 100)]));
      const remainingAllocation = recalculated.breakdown.map((item, index) => {
        const previous = Math.round(Number(decision.breakdown[index].alreadyRefundedAmount) * 100);
        const current = Math.round(Number(item.alreadyRefundedAmount) * 100);
        const remaining = (approvedMap.get(`${item.sourceType}:${item.sourceId}`) || 0) - (current - previous);
        if (!Number.isSafeInteger(previous) || !Number.isSafeInteger(current) || current < previous || remaining < 0) {
          throw new AppError("CANCELLATION_ENTITLEMENT_CHANGED", 409, "refundComponentAllocations");
        }
        return { ...item, remainingRefundableAmount: remaining / 100 };
      });
      componentAllocations = allocateApprovedFxRefund({ breakdown: remainingAllocation,
        amount: requestedAmount, currency: recalculated.currency });
    }
  }

  const claim = await claimFinancialOperation({
    transaction,
    type: "REFUND",
    amount: requestedAmount,
    operationKey,
    componentAllocations,
  });

  if (claim.providerPending) return claim.transaction;
  if (claim.resume) return claim.transaction;

  let providerResult = null;
  if (!claim.resume) {
    try {
      providerResult = await executeExternalProviderOperation({
        transaction: claim.transaction,
        operation: "refund",
        operationKey: claim.key,
        amount: requestedAmount,
      });
    } catch (error) {
      await updateFinancialOperation({
        transactionId,
        key: claim.key,
        status: "UNKNOWN",
        error,
      });
      throw error;
    }
  }

  if (providerResult?.operationStatus === "PENDING") {
    await updateFinancialOperation({
      transactionId,
      key: claim.key,
      status: "PROVIDER_PENDING",
      providerResult,
    });

    return updatePaymentTransactionStatusService({
      transactionId,
      toStatus: PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
      source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
      eventCode: PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
      message: "Provider refund is pending confirmation",
      updatedBy: userId,
      req,
      providerResult,
      extraUpdates: { notes: String(reason || "").trim() },
    });
  }

  if (hasExternalProvider(transaction) && (providerResult?.operationStatus !== "SUCCESS" ||
      String(providerResult.currency || "").toUpperCase() !== String(transaction.currency).toUpperCase() ||
      Math.abs(Number(providerResult.amount) - requestedAmount) >= 0.01 || !Number.isFinite(Number(providerResult.amount)))) {
    await updateFinancialOperation({ transactionId, key: claim.key, status: "UNKNOWN", error: "Unconfirmed or mismatched provider refund" });
    throw new AppError("PAYMENT_REFUND_CONFIRMATION_INVALID", 409, "providerOperation");
  }

  await appendConfirmedFinancialEvent({
    transactionId,
    operationKey: claim.key,
    type: FINANCIAL_EVENT_TYPES.REFUND,
    amount: providerResult?.amount || requestedAmount,
    currency:
      providerResult?.currency ||
      claim.transaction.financialOperation?.currency ||
      transaction.currency,
    occurredAt: providerResult?.timestamp || new Date(),
    evidenceSource: FINANCIAL_EVIDENCE_SOURCES.ADMIN,
    providerReference:
      providerResult?.operationReference ||
      providerResult?.providerReference ||
      transaction.providerReference,
    componentAllocations: claim.transaction.financialOperation?.componentAllocations,
  });

  const updated = await updatePaymentTransactionStatusService({
    transactionId,
    toStatus:
      requestedAmount < remainingCaptured
        ? PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED
        : PAYMENT_TRANSACTION_STATUSES.REFUNDED,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_REFUNDED,
    message: String(reason || "").trim() || "Payment refunded by administrator",
    updatedBy: userId,
    req,
    auditAction: AUDIT_ACTIONS.REFUND,
    providerResult,
    extraUpdates: {
      notes: String(reason || "").trim(),
    },
  });

  // A second partial refund keeps the same transaction status, so the status
  // transition service intentionally performs no booking summary update.
  if (claim.transaction.status === PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED &&
      updated.status === PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED && transaction.booking) {
    await applyPaymentSummaryToBooking({ bookingId: transaction.booking });
  }

  await updateFinancialOperation({
    transactionId,
    key: claim.key,
    status: "SUCCEEDED",
    providerResult,
  });
  return updated;
};

/*
=====================================================
Cancel Payment Transaction
=====================================================
*/

export const cancelPaymentTransactionAdminService = async ({
  transactionId,
  reason = "",
  userId = null,
  req = null,
}) => {
  const transaction = await findPaymentTransactionService({
    transactionId,
  });

  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.CANCELED) {
    return transaction;
  }

  if (
    [
      PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
      PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
      LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
    ].includes(transaction.status)
  ) {
    throw new AppError("PAID_PAYMENT_CANCEL_FORBIDDEN", 409, "status");
  }

  const claim = await claimFinancialOperation({
    transaction,
    type: "CANCEL",
  });
  let providerResult = null;

  if (!claim.resume) {
    try {
      providerResult = await executeExternalProviderOperation({
        transaction: claim.transaction,
        operation: "cancel",
        operationKey: claim.key,
      });
    } catch (error) {
      await updateFinancialOperation({
        transactionId,
        key: claim.key,
        status: "UNKNOWN",
        error,
      });
      throw error;
    }
  }

  const updated = await updatePaymentTransactionStatusService({
    transactionId,
    toStatus: PAYMENT_TRANSACTION_STATUSES.CANCELED,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
    eventCode: PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_CANCELED,
    message: String(reason || "").trim() || "Payment canceled by administrator",
    updatedBy: userId,
    req,
    auditAction: AUDIT_ACTIONS.CANCEL,
    providerResult,
    providerReference: providerResult?.providerReference || undefined,
    extraUpdates: {
      notes: String(reason || "").trim(),
    },
  });

  await updateFinancialOperation({
    transactionId,
    key: claim.key,
    status: "SUCCEEDED",
    providerResult,
  });
  return updated;
};

export const finalizePendingRefundService = async ({
  transactionId,
  succeeded,
  providerResult = null,
  req = null,
}) => {
  const transaction = await PaymentTransaction.findOne({
    _id: transactionId,
    isDeleted: false,
  }).select("+financialOperation +financialEvents");

  if (!transaction) {
    throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
  }

  if (transaction.status === PAYMENT_TRANSACTION_STATUSES.REFUNDED) {
    return transaction;
  }

  if (
    transaction.status !== PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING ||
    transaction.financialOperation?.type !== "REFUND" ||
    transaction.financialOperation?.status !== "PROVIDER_PENDING"
  ) {
    throw new AppError("PAYMENT_REFUND_CONFIRMATION_INVALID", 409, "status");
  }

  const key = transaction.financialOperation.key;
  if (hasExternalProvider(transaction) && (
    (transaction.financialOperation.providerOperationReference &&
      String(providerResult?.operationReference || "") !== transaction.financialOperation.providerOperationReference) ||
    (succeeded && (!providerResult || !Number.isFinite(Number(providerResult.amount)) ||
      Math.abs(Number(providerResult.amount) - Number(transaction.financialOperation.amount)) >= 0.01 ||
      String(providerResult.currency || "").toUpperCase() !== String(transaction.financialOperation.currency).toUpperCase()))
  )) throw new AppError("PAYMENT_REFUND_CONFIRMATION_INVALID", 409, "providerOperation");
  const captured = (transaction.financialEvents || [])
    .filter((event) => event.type === FINANCIAL_EVENT_TYPES.CAPTURE)
    .reduce((sum, event) => sum + Number(event.amount || 0), 0);
  const refunded = (transaction.financialEvents || [])
    .filter((event) => event.type === FINANCIAL_EVENT_TYPES.REFUND)
    .reduce((sum, event) => sum + Number(event.amount || 0), 0);
  const completesRefund =
    Number(transaction.financialOperation.amount || 0) >= captured - refunded;
  const targetStatus = succeeded
    ? completesRefund
      ? PAYMENT_TRANSACTION_STATUSES.REFUNDED
      : PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED
    : transaction.financialOperation.previousStatus;

  if (succeeded) {
    await appendConfirmedFinancialEvent({
      transactionId,
      operationKey: key,
      type: FINANCIAL_EVENT_TYPES.REFUND,
      amount: providerResult?.amount || transaction.financialOperation.amount,
      currency:
        providerResult?.currency || transaction.financialOperation.currency,
      occurredAt: providerResult?.timestamp || new Date(),
      evidenceSource: FINANCIAL_EVIDENCE_SOURCES.WEBHOOK,
      providerReference:
        providerResult?.operationReference ||
        providerResult?.providerReference ||
        transaction.providerReference,
      componentAllocations: transaction.financialOperation.componentAllocations,
    });
  }

  const updated = await updatePaymentTransactionStatusService({
    transactionId,
    toStatus: targetStatus,
    source: PAYMENT_TRANSACTION_EVENT_SOURCES.PROVIDER,
    eventCode: succeeded
      ? PAYMENT_TRANSACTION_EVENT_CODES.PAYMENT_REFUNDED
      : PAYMENT_TRANSACTION_EVENT_CODES.STATUS_CHANGED,
    message: succeeded
      ? "Provider refund confirmed"
      : "Provider refund failed; captured payment state restored",
    req,
    providerResult,
  });

  await updateFinancialOperation({
    transactionId,
    key,
    status: succeeded ? "SUCCEEDED" : "FAILED",
    providerResult,
    error: succeeded ? null : "Provider refund failed",
  });
  return updated;
};
