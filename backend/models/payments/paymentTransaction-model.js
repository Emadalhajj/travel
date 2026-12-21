/*
=====================================================
Payment Transaction Model
=====================================================

السجل المركزي لجميع محاولات الدفع، سواء كانت:
- مزود دفع إلكتروني.
- تحويلًا بنكيًا.
- طريقة يدوية.

تحتفظ المعاملة بـSnapshots ومراجع الدفع، ولا تحفظ
بيانات اعتماد المزود أو Raw Gateway Payload العام.
=====================================================
*/

import mongoose from "mongoose";
import { buildPaymentProviderReferenceIndexContract } from "../../constants/payments/payment-index-contracts.js";
import {
  DEFAULT_CURRENCY,
  SUPPORTED_CURRENCIES,
} from "../../constants/currencies.js";
import {
  CREDIT_APPROVAL_STATUSES,
  CREDIT_APPROVAL_STATUS_VALUES,
  CREDIT_MAX_TERMS_DAYS,
  CREDIT_RESERVATION_STATUSES,
  CREDIT_RESERVATION_STATUS_VALUES,
} from "../../constants/payments/credit-constants.js";

import { PAYMENT_METHOD_CODE_VALUES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_PROVIDER_CODE_VALUES } from "../../constants/payments/payment-provider-codes.js";
import {
  PAYMENT_TRANSACTION_STORAGE_STATUS_VALUES,
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import {
  PAYMENT_TRANSACTION_EVENT_CODE_VALUES,
  PAYMENT_TRANSACTION_EVENT_SOURCE_VALUES,
} from "../../constants/payments/payment-transaction-events.js";
import {
  EXTERNAL_FULFILLMENT_STATUSES,
  EXTERNAL_FULFILLMENT_STATUS_VALUES,
} from "../../constants/payments/external-fulfillment-statuses.js";
import {
  FINANCIAL_EVENT_TYPE_VALUES,
  FINANCIAL_EVIDENCE_SOURCE_VALUES,
} from "../../constants/payments/payment-financial-events.js";
import {
  PAYMENT_TRANSACTION_PURPOSES,
  PAYMENT_TRANSACTION_PURPOSE_VALUES,
} from "../../constants/payments/payment-transaction-purposes.js";

const externalFulfillmentSchema = new mongoose.Schema(
  {
    required: { type: Boolean, default: false },
    provider: { type: String, uppercase: true, trim: true, default: "" },
    offerId: { type: String, trim: true, default: "" },
    status: {
      type: String,
      enum: EXTERNAL_FULFILLMENT_STATUS_VALUES,
      default: EXTERNAL_FULFILLMENT_STATUSES.NOT_REQUIRED,
    },
    attemptKey: { type: String, trim: true, default: "" },
    providerOrderId: { type: String, trim: true, default: "" },
    providerStatus: { type: String, trim: true, default: "" },
    attemptedAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: null },
    lastErrorCode: { type: String, trim: true, default: "" },
    retryable: { type: Boolean, default: false },
    orderSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    processedEventIds: { type: [String], default: [], select: false },
  },
  { _id: false },
);

const paymentProofSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      default: "",
      trim: true,
    },

    url: {
      type: String,
      default: "",
      trim: true,
    },

    publicId: {
      type: String,
      default: "",
      trim: true,
    },

    mimeType: {
      type: String,
      default: "",
      trim: true,
    },

    size: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    _id: false,
  },
);

const refundComponentAllocationSchema = new mongoose.Schema({
  sourceType: { type: String, required: true, uppercase: true, trim: true },
  sourceId: { type: String, required: true, trim: true },
  amount: { type: Number, required: true, min: 0.01 },
  currency: { type: String, required: true, enum: SUPPORTED_CURRENCIES },
}, { _id: false, strict: true });

const financialOperationSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["CAPTURE", "REFUND", "CANCEL"],
      required: true,
    },
    key: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ["CLAIMED", "PROVIDER_PENDING", "SUCCEEDED", "UNKNOWN", "FAILED"],
      required: true,
    },
    previousStatus: {
      type: String,
      enum: PAYMENT_TRANSACTION_STORAGE_STATUS_VALUES,
      required: true,
    },
    // Optional only for legacy documents; every new claim writes both fields.
    amount: { type: Number, min: 0 },
    currency: { type: String, enum: SUPPORTED_CURRENCIES },
    componentAllocations: { type: [refundComponentAllocationSchema], default: undefined },
    startedAt: { type: Date, required: true },
    completedAt: { type: Date, default: null },
    providerOperationReference: { type: String, default: "", trim: true },
    lastError: { type: String, default: "", trim: true, maxlength: 1000 },
    reconciliationLeaseId: { type: String, default: "", trim: true },
    reconciliationLeaseExpiresAt: { type: Date, default: null },
    reconciliationLastAttemptAt: { type: Date, default: null },
    reconciliationAttempts: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const financialEventSchema = new mongoose.Schema(
  {
    operationKey: { type: String, required: true, trim: true },
    type: { type: String, enum: FINANCIAL_EVENT_TYPE_VALUES, required: true },
    amount: { type: Number, required: true, min: 0.01 },
    currency: { type: String, enum: SUPPORTED_CURRENCIES, required: true },
    occurredAt: { type: Date, required: true },
    evidenceSource: {
      type: String,
      enum: FINANCIAL_EVIDENCE_SOURCE_VALUES,
      required: true,
    },
    providerReference: { type: String, default: "", trim: true },
    componentAllocations: { type: [refundComponentAllocationSchema], default: undefined },
  },
  { _id: true, timestamps: { createdAt: true, updatedAt: false } },
);

/*
=====================================================
Payment Transaction Event
=====================================================

Timeline داخلي لكل انتقال أو حدث مهم.
لا يوضع داخله Raw Provider Payload أو Secrets.
=====================================================
*/

const paymentTransactionEventSchema = new mongoose.Schema(
  {
    fromStatus: {
      type: String,
      enum: [null, ...PAYMENT_TRANSACTION_STORAGE_STATUS_VALUES],
      default: null,
    },

    toStatus: {
      type: String,
      enum: [null, ...PAYMENT_TRANSACTION_STORAGE_STATUS_VALUES],
      default: null,
    },

    source: {
      type: String,
      enum: PAYMENT_TRANSACTION_EVENT_SOURCE_VALUES,
      required: true,
    },

    eventCode: {
      type: String,
      enum: PAYMENT_TRANSACTION_EVENT_CODE_VALUES,
      required: true,
    },

    message: {
      type: String,
      default: "",
      trim: true,
      maxlength: 1000,
    },

    providerReference: {
      type: String,
      default: "",
      trim: true,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    _id: true,
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },
  },
);

/*
طلب الائتمان (الدفع الآجل). حالة الموافقة هنا منفصلة عن status المالي،
وتوجد فقط في معاملات CREDIT.
*/
const creditRequestSchema = new mongoose.Schema(
  {
    approvalStatus: {
      type: String,
      enum: CREDIT_APPROVAL_STATUS_VALUES,
      default: CREDIT_APPROVAL_STATUSES.PENDING,
      required: true,
    },
    requestedAt: { type: Date, required: true },
    approvalExpiresAt: { type: Date, required: true },
    termsDays: {
      type: Number,
      required: true,
      min: 1,
      max: CREDIT_MAX_TERMS_DAYS,
    },
    dueDate: { type: Date, default: null },
    decidedAt: { type: Date, default: null },
    decidedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedAt: { type: Date, default: null },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    // Frozen commercial terms for the debt created by an approval. It is
    // deliberately separate from the mutable User credit-account settings.
    approvedTermsSnapshot: {
      termsDays: { type: Number, min: 1, max: CREDIT_MAX_TERMS_DAYS },
      amount: { type: Number, min: 0 },
      currency: { type: String, enum: SUPPORTED_CURRENCIES },
      sectionCode: { type: String, default: "", trim: true, uppercase: true },
      grantSource: { type: String, default: "", trim: true },
      approvedAt: { type: Date, default: null },
    },
    // Captures why this new request was eligible. It is deliberately a
    // request/decision snapshot, not a substitute for the policy recheck at
    // approval time.
    eligibilitySnapshot: {
      sectionCode: { type: String, default: "", trim: true, uppercase: true },
      accountType: { type: String, default: "", trim: true, uppercase: true },
      grantSource: { type: String, default: "", trim: true },
      sectionLimit: { type: Number, default: 0, min: 0 },
      sectionLimitMode: { type: String, enum: ["LIMITED", "UNLIMITED"], default: "LIMITED" },
      globalLimitMode: { type: String, enum: ["LIMITED", "UNLIMITED", null], default: null },
      termsDays: { type: Number, default: null, min: 1, max: CREDIT_MAX_TERMS_DAYS },
      currency: { type: String, enum: SUPPORTED_CURRENCIES, default: null },
      createdAt: { type: Date, default: null },
    },
    reservation: {
      status: {
        type: String,
        enum: CREDIT_RESERVATION_STATUS_VALUES,
        default: CREDIT_RESERVATION_STATUSES.NONE,
      },
      amount: { type: Number, default: 0, min: 0 },
      sectionCode: { type: String, default: "", trim: true, uppercase: true },
      reservedAt: { type: Date, default: null },
      releasedAt: { type: Date, default: null },
    },
    // This is a per-approved-CREDIT-operation fence, not a second ledger.
    // It serializes a cancellation settlement with a collection/reversal so
    // the parent reservation and the account counter cannot drift apart.
    cancellationSettlement: {
      status: {
        type: String,
        enum: ["NONE", "PROCESSING", "SETTLED", "REFUND_PENDING"],
        default: "NONE",
      },
      operationKey: { type: String, default: "", trim: true },
      retainedAmount: { type: Number, min: 0, default: 0 },
      refundDue: { type: Number, min: 0, default: 0 },
      refundConfirmed: { type: Number, min: 0, default: 0 },
      remainingDebt: { type: Number, min: 0, default: 0 },
      claimedAt: { type: Date, default: null },
      settledAt: { type: Date, default: null },
    },
  },
  { _id: false },
);

const notificationDeliveryIntentSchema = new mongoose.Schema(
  {
    event: { type: String, enum: ["payment_received"], required: true },
    eventId: { type: String, required: true, trim: true },
    deduplicationBase: { type: String, required: true, trim: true },
    recipientEmail: { type: String, default: "", trim: true, lowercase: true },
    status: {
      type: String,
      enum: ["pending", "recording", "recorded"],
      default: "pending",
    },
    claimId: { type: String, default: "", trim: true },
    claimedAt: { type: Date, default: null },
    recordedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

const providerWebhookEventSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, trim: true, maxlength: 255 },
    eventType: { type: String, required: true, trim: true, maxlength: 128 },
    status: {
      type: String,
      enum: ["PROCESSING", "PROCESSED", "FAILED"],
      default: "PROCESSING",
    },
    receivedAt: { type: Date, required: true },
    processedAt: { type: Date, default: null },
  },
  { _id: false },
);

const paymentTransactionSchema = new mongoose.Schema(
  {
    purpose: {
      type: String,
      enum: PAYMENT_TRANSACTION_PURPOSE_VALUES,
      default: PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
      required: true,
      index: true,
    },
    /*
    قبل إتمام الدفع قد ترتبط المعاملة بالمسودة فقط.
    بعد التحويل إلى Booking يتم تعبئة booking أيضًا.
    */
    draftBooking: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DraftBooking",
      default: null,
      index: true,
    },
    paymentGroupKey: { type: String, trim: true, default: null, index: true },

    booking: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      default: null,
      index: true,
    },

    // Present only for a verified standalone prepaid top-up. It lets us
    // retain the established bank-proof/review evidence on PaymentTransaction
    // without manufacturing a DraftBooking or Booking.
    advanceBalanceAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AdvanceBalanceAccount",
      default: null,
      index: true,
    },

    // A confirmed standalone top-up may be allocated once between a CREDIT
    // debt and the prepaid balance. Keeping the immutable allocation marker
    // on its source transaction fences duplicate admin requests.
    advanceBalanceAllocation: {
      operationKey: { type: String, default: "", trim: true, select: false },
      creditTransaction: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentTransaction", default: null, select: false },
      creditAmount: { type: Number, default: 0, min: 0, select: false },
      balanceAmount: { type: Number, default: 0, min: 0, select: false },
      allocatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, select: false },
      allocatedAt: { type: Date, default: null, select: false },
    },

    // Actual collection rows remain separate from the CREDIT approval row.
    // This preserves the immutable approval decision while providing a
    // durable, auditable parent relation for every collected amount.
    creditCollectionOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PaymentTransaction",
      default: null,
      index: true,
    },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    paymentMethod: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PaymentMethod",
      default: null,
    },

    paymentConfigurationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PaymentConfiguration",
      default: null,
      index: true,
    },

    /*
    نحتفظ باسم methodCode الحالي لتجنب كسر المشروع.
    وهو يمثل paymentMethodCode المطلوب في طبقة الدفع.
    */
    methodCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      enum: PAYMENT_METHOD_CODE_VALUES,
      index: true,
    },

    methodNameAr: {
      type: String,
      default: "",
      trim: true,
    },

    methodNameEn: {
      type: String,
      default: "",
      trim: true,
    },

    amount: {
      type: Number,
      required: true,
      min: 0,
    },

    currency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      default: DEFAULT_CURRENCY,
      uppercase: true,
      trim: true,
    },

    status: {
      type: String,
      enum: PAYMENT_TRANSACTION_STORAGE_STATUS_VALUES,
      default: PAYMENT_TRANSACTION_STATUSES.PENDING,
      index: true,
    },

    /*
    يمنع إنشاء معاملتين نشطتين لنفس محاولة الدفع.
    تتم إزالته تلقائيًا عند الانتقال إلى حالة نهائية.
    */
    idempotencyKey: {
      type: String,
      default: undefined,
      trim: true,
    },

    bankAccount: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BankAccount",
      default: null,
    },

    bankAccountSnapshot: {
      bankNameAr: { type: String, default: "" },
      bankNameEn: { type: String, default: "" },
      accountNameAr: { type: String, default: "" },
      accountNameEn: { type: String, default: "" },
      beneficiaryName: { type: String, default: "" },
      iban: { type: String, default: "" },
      accountNumber: { type: String, default: "" },
      swiftCode: { type: String, default: "" },
      notesAr: { type: String, default: "" },
      notesEn: { type: String, default: "" },
      currency: { type: String, default: "" },
    },

    credit: { type: creditRequestSchema, default: undefined },

    transferReference: {
      type: String,
      default: "",
      trim: true,
    },

    transferDate: {
      type: Date,
      default: null,
    },

    proofAttachments: {
      type: [paymentProofSchema],
      default: [],
    },

    // Outgoing withdrawal evidence is deliberately distinct from the
    // customer's incoming-transfer proof. It is never exposed to the owner.
    payoutAttachments: {
      type: [paymentProofSchema],
      default: [],
    },

    payoutProofRequired: {
      type: Boolean,
      default: false,
    },

    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },

    rejectionReason: {
      type: String,
      default: "",
      trim: true,
    },

    paymentProvider: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PaymentProvider",
      default: null,
    },

    providerCode: {
      type: String,
      enum: ["", ...PAYMENT_PROVIDER_CODE_VALUES],
      default: "",
      uppercase: true,
      trim: true,
      index: true,
    },

    providerEnvironment: {
      type: String,
      enum: ["", "TEST", "LIVE", "test", "live"],
      default: "",
      trim: true,
    },

    /*
    مرجع داخلي يولده النظام قبل الاتصال بالمزود.
    */
    paymentReference: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    /*
    المرجع الذي يعيده مزود الدفع للعملية.
    */
    providerReference: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    checkoutId: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    redirectUrl: {
      type: String,
      default: "",
      trim: true,
      select: false,
    },

    invoiceNumber: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    expiresAt: {
      type: Date,
      default: null,
    },

    failureReason: {
      type: String,
      default: "",
      trim: true,
      maxlength: 2000,
    },

    /*
    Metadata داخلية منقحة فقط.
    لا تعاد تلقائيًا عبر API ولا تحفظ Secrets.
    */
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
      select: false,
    },

    events: {
      type: [paymentTransactionEventSchema],
      default: [],
      select: false,
    },

    notificationDeliveryIntent: {
      type: notificationDeliveryIntentSchema,
      default: undefined,
      select: false,
    },
    /*
    هوية وحالة أحداث Webhook فقط. لا نحفظ payload المزود.
    تبقى المصفوفة محدودة داخل خدمة الحجز الذري للأحداث.
    */
    providerWebhookEvents: {
      type: [providerWebhookEventSchema],
      default: [],
      select: false,
    },
    providerHandoffStartedAt: {
      type: Date,
      default: null,
    },
    // Monitoring only; never use this field as collection evidence.
    providerVerification: {
      status: { type: String, enum: ["PENDING", "UNKNOWN"], default: null },
      checkedAt: { type: Date, default: null },
    },

    financialOperation: {
      type: financialOperationSchema,
      default: undefined,
      select: false,
    },

    // State transitions, not financial evidence; confirmed refunds remain
    // exclusively in financialEvents.
    refundOperationHistory: {
      type: [financialOperationSchema],
      default: [],
      select: false,
    },

    financialEvents: {
      type: [financialEventSchema],
      default: [],
      select: false,
    },

    externalFulfillment: {
      type: externalFulfillmentSchema,
      default: () => ({
        required: false,
        status: EXTERNAL_FULFILLMENT_STATUSES.NOT_REQUIRED,
      }),
    },

    notes: {
      type: String,
      default: "",
      trim: true,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },

    deletedAt: {
      type: Date,
      default: null,
    },

    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    /*
    حقول توافق مؤقتة مع البيانات القديمة.
    لا تستخدم في أي كتابة جديدة ويجب نقلها لاحقًا.
    */
    transactionId: {
      type: String,
      default: "",
      trim: true,
      select: false,
    },

    gatewayReference: {
      type: String,
      default: "",
      trim: true,
      select: false,
    },

    gatewayResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
      select: false,
    },
  },
  {
    timestamps: true,
  },
);

paymentTransactionSchema.pre("validate", function validatePaymentTarget(next) {
  const isStandaloneAdvanceOperation = [
    PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
    PAYMENT_TRANSACTION_PURPOSES.ADVANCE_WITHDRAWAL,
  ].includes(this.purpose);
  if (isStandaloneAdvanceOperation && this.advanceBalanceAccount && this.user) {
    return next();
  }
  if (!this.draftBooking && !this.booking) {
    return next(
      new Error(
        "Payment transaction must be linked to a draft booking or booking",
      ),
    );
  }

  next();
});

paymentTransactionSchema.index({ booking: 1, createdAt: -1 });
paymentTransactionSchema.index({ purpose: 1, advanceBalanceAccount: 1, createdAt: -1 });
paymentTransactionSchema.index({ creditCollectionOf: 1, createdAt: -1 });
paymentTransactionSchema.index({ draftBooking: 1, createdAt: -1 });
const providerReferenceIndex = buildPaymentProviderReferenceIndexContract();
paymentTransactionSchema.index(
  providerReferenceIndex.keys,
  providerReferenceIndex.options,
);
paymentTransactionSchema.index({ paymentConfigurationId: 1, createdAt: -1 });
paymentTransactionSchema.index({ _id: 1, "financialEvents.operationKey": 1 });
paymentTransactionSchema.index({
  "financialOperation.status": 1,
  "financialOperation.startedAt": 1,
  "financialOperation.reconciliationLeaseExpiresAt": 1,
});
paymentTransactionSchema.index({
  status: 1,
  isDeleted: 1,
  booking: 1,
  updatedAt: 1,
  _id: 1,
});
paymentTransactionSchema.index({
  status: 1,
  isDeleted: 1,
  "notificationDeliveryIntent.status": 1,
  _id: 1,
});
paymentTransactionSchema.index(
  {
    "externalFulfillment.providerOrderId": 1,
    "externalFulfillment.provider": 1,
  },
  {
    partialFilterExpression: {
      "externalFulfillment.providerOrderId": { $type: "string", $gt: "" },
    },
  },
);
paymentTransactionSchema.index({
  draftBooking: 1,
  status: 1,
  isDeleted: 1,
  updatedAt: -1,
});
paymentTransactionSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    sparse: true,
  },
);

export default mongoose.model("PaymentTransaction", paymentTransactionSchema);
