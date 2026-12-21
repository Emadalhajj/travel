import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import AppError from "../../utils/AppError.js";
import {
  FINANCIAL_EVENT_TYPE_VALUES,
  FINANCIAL_EVENT_TYPES,
  FINANCIAL_EVIDENCE_SOURCE_VALUES,
} from "../../constants/payments/payment-financial-events.js";

// Mongo evaluates both assignments against the same pre-update document, so
// the audit snapshot and current operation transition are inseparable.
export const buildFinancialOperationTransition = (fields) => [{ $set: {
  financialOperation: { $mergeObjects: ["$financialOperation", { $literal: fields }] },
  refundOperationHistory: { $cond: [
    { $eq: ["$financialOperation.type", "REFUND"] },
    { $concatArrays: [{ $ifNull: ["$refundOperationHistory", []] }, [{ $mergeObjects: ["$financialOperation", { $literal: fields }] }]] },
    { $ifNull: ["$refundOperationHistory", []] },
  ] },
} }];

const normalizeDate = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const summarizeConfirmedFinancialEvents = (transactions = []) => {
  let captured = 0;
  let refunded = 0;
  for (const transaction of transactions) {
    const events = Array.isArray(transaction?.financialEvents) ? transaction.financialEvents : [];
    if (events.length) {
      for (const event of events) {
        if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE) captured += Number(event.amount || 0);
        if (event.type === FINANCIAL_EVENT_TYPES.REFUND) refunded += Number(event.amount || 0);
      }
      continue;
    }

    // Compatibility for legacy paid/refunded rows that predate financialEvents.
    const status = String(transaction?.status || "").toLowerCase();
    const amount = Number(transaction?.amount || 0);
    if (["paid", "captured", "success", "paid_pending_booking"].includes(status)) captured += amount;
    if (status === "refunded") {
      captured += amount;
      refunded += amount;
    }
  }
  const normalizedCaptured = Math.round((captured + Number.EPSILON) * 100) / 100;
  const normalizedRefunded = Math.round((refunded + Number.EPSILON) * 100) / 100;
  return {
    captured: normalizedCaptured,
    refunded: normalizedRefunded,
    netPaid: Math.round((Math.max(0, normalizedCaptured - normalizedRefunded) + Number.EPSILON) * 100) / 100,
  };
};

// Read-only groundwork for a future multi-currency checkout. It deliberately
// does not initiate payments, release holds, or authorize booking creation.
export const summarizeCurrencyPayments = ({ currencyTotals = [], transactions = [] }) => {
  if (!Array.isArray(currencyTotals) || !currencyTotals.length) {
    throw new AppError("PRICING_LINES_REQUIRED", 400, "currencyTotals");
  }
  const currencies = new Set();
  const seen = new Set();
  for (const transaction of transactions) {
    const id = String(transaction._id || "");
    if (!id || seen.has(id)) throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "paymentTransaction");
    seen.add(id);
    const currency = String(transaction.currency || "").trim().toUpperCase();
    if ((transaction.financialEvents || []).some((event) => String(event.currency || "").trim().toUpperCase() !== currency)) {
      throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "currency");
    }
    if ((transaction.financialEvents || []).some((event) =>
      !FINANCIAL_EVENT_TYPE_VALUES.includes(event.type) ||
      !FINANCIAL_EVIDENCE_SOURCE_VALUES.includes(event.evidenceSource) ||
      !Number.isFinite(Number(event.amount)) || Number(event.amount) <= 0)) {
      throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "financialEvents");
    }
  }
  const payments = currencyTotals.map((entry) => {
    const currency = String(entry.currency || "").trim().toUpperCase();
    const amount = Number(entry.total);
    if (!/^[A-Z]{3}$/.test(currency) || currencies.has(currency) || !Number.isFinite(amount) || amount <= 0) {
      throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "currencyTotals");
    }
    currencies.add(currency);
    const matching = transactions.filter((transaction) => String(transaction.currency || "").trim().toUpperCase() === currency);
    // Multi-currency settlement has no legacy rows: a status alone is not
    // evidence of capture. The single-currency compatibility path is unchanged.
    const { captured, refunded, netPaid } = summarizeConfirmedFinancialEvents(
      matching.map((transaction) => ({ ...transaction, status: "" })),
    );
    const statuses = matching.map((transaction) => String(transaction.status || "").toLowerCase());
    const remaining = Math.round((Math.max(0, amount - netPaid) + Number.EPSILON) * 100) / 100;
    const status = netPaid > amount + 0.001 ? "OVERPAID" : remaining === 0 ? "PAID" :
      refunded > 0 && netPaid === 0 ? "REFUNDED" : statuses.includes("authorized") ? "AUTHORIZED" :
        statuses.some((value) => ["initiated", "pending", "processing", "pending_proof", "pending_review", "pending_approval", "pending_verification"].includes(value)) ? "PENDING" :
          statuses.some((value) => ["failed", "rejected", "cancelled", "expired"].includes(value)) ? "FAILED" : "PENDING";
    return { currency, amount, captured, refunded, netPaid, remaining, status };
  });
  if (transactions.some((transaction) => !currencies.has(String(transaction.currency || "").trim().toUpperCase()))) {
    throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "currency");
  }
  return { payments, fullyPaid: payments.every((payment) => payment.status === "PAID") };
};

export const normalizeFinancialEvent = ({
  operationKey,
  type,
  amount,
  currency,
  occurredAt,
  evidenceSource,
  providerReference = "",
  componentAllocations,
}) => {
  const normalizedAmount = Number(amount);
  const normalizedCurrency = String(currency || "").trim().toUpperCase();
  const normalizedType = String(type || "").trim().toUpperCase();
  const normalizedSource = String(evidenceSource || "").trim().toUpperCase();
  const normalizedOccurredAt = normalizeDate(occurredAt);
  const normalizedKey = String(operationKey || "").trim();

  if (!normalizedKey) throw new AppError("FINANCIAL_EVENT_KEY_REQUIRED", 400, "operationKey");
  if (!FINANCIAL_EVENT_TYPE_VALUES.includes(normalizedType)) {
    throw new AppError("FINANCIAL_EVENT_TYPE_INVALID", 400, "type");
  }
  if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
    throw new AppError("PAYMENT_AMOUNT_INVALID", 400, "amount");
  }
  if (!normalizedCurrency) throw new AppError("PAYMENT_CURRENCY_REQUIRED", 400, "currency");
  if (!normalizedOccurredAt) throw new AppError("FINANCIAL_EVENT_DATE_INVALID", 400, "occurredAt");
  if (!FINANCIAL_EVIDENCE_SOURCE_VALUES.includes(normalizedSource)) {
    throw new AppError("FINANCIAL_EVIDENCE_SOURCE_INVALID", 400, "evidenceSource");
  }

  let allocations;
  if (componentAllocations !== undefined) {
    if (normalizedType !== FINANCIAL_EVENT_TYPES.REFUND || !Array.isArray(componentAllocations) || !componentAllocations.length) {
      throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
    }
    const seen = new Set();
    allocations = componentAllocations.map((item) => {
      const sourceType = String(item.sourceType || "").trim().toUpperCase();
      const sourceId = String(item.sourceId || "").trim();
      const currency = String(item.currency || "").trim().toUpperCase();
      const amount = Number(item.amount);
      const cents = Math.round(amount * 100);
      const key = `${sourceType}:${sourceId}`;
      if (!sourceType || !sourceId || seen.has(key) || currency !== normalizedCurrency || !Number.isSafeInteger(cents) || cents <= 0 || Math.abs(amount - cents / 100) > 1e-8) {
        throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
      }
      seen.add(key);
      return { sourceType, sourceId, amount: cents / 100, currency };
    });
    if (allocations.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) !== Math.round(normalizedAmount * 100)) {
      throw new AppError("CANCELLATION_SNAPSHOT_INCOMPLETE", 409, "refundComponentAllocations");
    }
  }

  return {
    operationKey: normalizedKey,
    type: normalizedType,
    amount: normalizedAmount,
    currency: normalizedCurrency,
    occurredAt: normalizedOccurredAt,
    evidenceSource: normalizedSource,
    providerReference: String(providerReference || "").trim(),
    ...(allocations ? { componentAllocations: allocations } : {}),
  };
};

const sumEventsExpression = (type) => ({
  $sum: {
    $map: {
      input: {
        $filter: {
          input: { $ifNull: ["$financialEvents", []] },
          as: "event",
          cond: { $eq: ["$$event.type", type] },
        },
      },
      as: "event",
      in: "$$event.amount",
    },
  },
});

export const buildFinancialEventAppendFilter = ({ transactionId, event }) => {
  const conditions = [
    { $eq: ["$currency", event.currency] },
    {
      $not: [{
        $in: [
          event.operationKey,
          {
            $map: {
              input: { $ifNull: ["$financialEvents", []] },
              as: "event",
              in: "$$event.operationKey",
            },
          },
        ],
      }],
    },
  ];
  if (event.type === FINANCIAL_EVENT_TYPES.REFUND) {
    conditions.push({
      $lte: [
        { $add: [sumEventsExpression(FINANCIAL_EVENT_TYPES.REFUND), event.amount] },
        sumEventsExpression(FINANCIAL_EVENT_TYPES.CAPTURE),
      ],
    });
  } else if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE) {
    conditions.push({
      $lte: [
        { $add: [sumEventsExpression(FINANCIAL_EVENT_TYPES.CAPTURE), event.amount] },
        "$amount",
      ],
    });
  }
  return {
    _id: transactionId,
    isDeleted: false,
    $expr: { $and: conditions },
  };
};

export const createFinancialEventServiceLayer = ({
  PaymentTransactionModel = PaymentTransaction,
  now = () => new Date(),
} = {}) => {
  const appendConfirmedFinancialEventWithResult = async ({
    transactionId,
    session = null,
    ...input
  }) => {
    const event = { ...normalizeFinancialEvent(input), createdAt: now() };
    const updated = await PaymentTransactionModel.findOneAndUpdate(
      buildFinancialEventAppendFilter({ transactionId, event }),
      { $push: { financialEvents: event } },
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    ).select("+financialEvents");

    if (updated) {
      return {
        event: updated.financialEvents.find((item) => item.operationKey === event.operationKey),
        appended: true,
      };
    }

    let currentQuery = PaymentTransactionModel.findOne({
      _id: transactionId,
      isDeleted: false,
    }).select("currency +financialEvents");
    if (session) currentQuery = currentQuery.session(session);
    const current = await currentQuery;
    if (!current) throw new AppError("PAYMENT_TRANSACTION_NOT_FOUND", 404, "transactionId");
    const existing = current.financialEvents?.find(
      (item) => item.operationKey === event.operationKey,
    );
    if (existing) {
      const sameEvidence = existing.type === event.type &&
        Number(existing.amount) === event.amount &&
        String(existing.currency).toUpperCase() === event.currency &&
        JSON.stringify((existing.componentAllocations || []).map((item) => ({ sourceType: item.sourceType, sourceId: item.sourceId, amount: item.amount, currency: item.currency }))) === JSON.stringify(event.componentAllocations || []);
      if (!sameEvidence) {
        throw new AppError("FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT", 409, "operationKey");
      }
      return { event: existing, appended: false };
    }
    if (String(current.currency || "").toUpperCase() !== event.currency) {
      throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "currency");
    }
    if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE) {
      throw new AppError("PAYMENT_CAPTURE_EXCEEDS_TRANSACTION", 409, "amount");
    }
    throw new AppError("PAYMENT_REFUND_EXCEEDS_CAPTURED", 409, "amount");
  };

  const appendConfirmedFinancialEvent = async (input) => {
    const result = await appendConfirmedFinancialEventWithResult(input);
    return result.event;
  };

  return { appendConfirmedFinancialEvent, appendConfirmedFinancialEventWithResult };
};

const financialEventService = createFinancialEventServiceLayer();
export const appendConfirmedFinancialEvent =
  financialEventService.appendConfirmedFinancialEvent;
export const appendConfirmedFinancialEventWithResult =
  financialEventService.appendConfirmedFinancialEventWithResult;
