import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import AdvanceBalanceAccount from "../../models/payments/advance-balance-account-model.js";
import AdvanceBalanceLedger from "../../models/payments/advance-balance-ledger-model.js";
import User from "../../models/user-model.js";
import AuditLog from "../../models/audit/audit-log-model.js";
import AppError from "../../utils/AppError.js";
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from "../../constants/currencies.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { BOOKING_STATUS, BOOKING_STATUS_LIST } from "../../constants/booking/booking-status.js";
import { FULFILLMENT_STATUS_VALUES } from "../../constants/booking/booking-fulfillment.js";
import { PAYMENT_STATUS_LIST } from "../../constants/booking/payment-status.js";
import { PAYMENT_METHOD_CODES, PAYMENT_METHOD_CODE_VALUES } from "../../constants/payments/payment-method-codes.js";
import {
  LEGACY_PAYMENT_TRANSACTION_STATUSES,
  PAYMENT_TRANSACTION_STATUSES,
  SETTLED_PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import { deriveAttentionRequired } from "../operations/booking-operations-service.js";
import {
  FINANCIAL_EVENT_TYPES,
} from "../../constants/payments/payment-financial-events.js";
import { PAYMENT_TRANSACTION_PURPOSES } from "../../constants/payments/payment-transaction-purposes.js";
import { ADVANCE_BALANCE_ENTRY_TYPES } from "../../constants/payments/advance-balance-constants.js";
import { COMMERCIAL_ACCOUNT_TYPES } from "../../constants/payments/credit-eligibility-constants.js";
import { SALES_CHANNELS } from "../../constants/booking/sales-attribution.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import { listCreditDebtMonitoringService } from "../payment/credit-account-service.js";
import {
  classifyLegacyFinancialEvidence,
  FINANCIAL_EVIDENCE_CLASSIFICATIONS,
} from "../../scripts/migrations/payments/financial-evidence-migration-lib.js";
import {
  getFinancialEvidenceAffectedPeriod,
} from "../../scripts/migrations/payments/financial-evidence-dry-run-lib.js";
import {
  verifyFinancialLedger,
} from "../../scripts/migrations/payments/financial-evidence-verification-lib.js";

const SUCCESSFUL_TRANSACTION_STATUSES = new Set(SETTLED_PAYMENT_TRANSACTION_STATUSES);
const FAILED_TRANSACTION_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.FAILED,
  PAYMENT_TRANSACTION_STATUSES.REJECTED,
  PAYMENT_TRANSACTION_STATUSES.CANCELED,
  PAYMENT_TRANSACTION_STATUSES.EXPIRED,
]);
const PENDING_TRANSACTION_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.INITIATED,
  PAYMENT_TRANSACTION_STATUSES.PENDING,
  PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF,
  PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  PAYMENT_TRANSACTION_STATUSES.APPROVED_PENDING_COLLECTION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
  PAYMENT_TRANSACTION_STATUSES.PROCESSING,
  PAYMENT_TRANSACTION_STATUSES.AUTHORIZED,
]);
const BANK_REVIEW_STATUSES = new Set([
  PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
  PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
  PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
]);

export const REPORT_BOOKING_SOURCES = Object.freeze([
  "READY_PACKAGE", "CUSTOM_PACKAGE", "SERVICE", "UNKNOWN",
]);
export const REPORT_SERVICE_TYPES = Object.freeze([
  "ACCOMMODATION", "TRIP", "FLIGHT", "TRANSPORT", "VISA",
  "ZIYARAT", "EXTRA_SERVICE", "VEHICLE_RENTAL",
]);
export const CORE_ANALYTICS_CONTRACT_VERSION = "analytics-core-v1";
export const ANALYTICS_GRANULARITIES = Object.freeze({
  DAILY: "DAILY",
  MONTHLY: "MONTHLY",
});
export const EXTENDED_ANALYTICS_DOMAINS = Object.freeze([
  "ADVANCE_BALANCES", "PRODUCTS", "PARTIES", "OPERATIONS", "SALES_ATTRIBUTION",
]);

const PRODUCT_SERVICE_TYPES = Object.freeze({
  room: "ACCOMMODATION", rooms: "ACCOMMODATION", roomtype: "ACCOMMODATION",
  roomtypes: "ACCOMMODATION", hotel: "ACCOMMODATION", hotels: "ACCOMMODATION",
  trip: "TRIP", trips: "TRIP", ticket: "TRIP",
  flight: "FLIGHT", flights: "FLIGHT",
  transport: "TRANSPORT", transports: "TRANSPORT", transfer: "TRANSPORT",
  visa: "VISA", visas: "VISA", ziyarat: "ZIYARAT", ziyarats: "ZIYARAT",
  extras: "EXTRA_SERVICE", extraservice: "EXTRA_SERVICE", extraservices: "EXTRA_SERVICE",
  vehicle: "VEHICLE_RENTAL", vehicles: "VEHICLE_RENTAL",
  vehiclerental: "VEHICLE_RENTAL", vehiclerentals: "VEHICLE_RENTAL",
});
const SERVICE_QUERY_ALIASES = Object.freeze({
  ACCOMMODATION: ["ACCOMMODATION", "HOTEL", "room", "rooms", "roomType", "roomTypes", "hotel", "hotels"],
  TRIP: ["TRIP", "trip", "trips", "ticket"],
  FLIGHT: ["FLIGHT", "flight", "flights"],
  TRANSPORT: ["TRANSPORT", "transport", "transports", "transfer"],
  VISA: ["VISA", "visa", "visas"],
  ZIYARAT: ["ZIYARAT", "ziyarat", "ziyarats"],
  EXTRA_SERVICE: ["EXTRA_SERVICE", "extras", "extraService", "extraServices"],
  VEHICLE_RENTAL: ["VEHICLE_RENTAL", "vehicle", "vehicles", "vehicleRental", "vehicleRentals"],
});

const asNumber = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const money = (value) => Number(asNumber(value).toFixed(2));

// This report never creates evidence or adjusts balances. Settlement data is
// deliberately unknown unless a provider-backed record explicitly supplies it.
export const inspectBookingFinancialReconciliation = ({ booking, draft = null, transactions = [] }) => {
  const findings = [];
  const pendingCodes = new Set(["PAYMENT_PENDING", "REFUND_PENDING"]);
  const missingCodes = new Set(["PROVIDER_SETTLEMENT_EVIDENCE_MISSING", "CAPTURE_EVIDENCE_MISSING", "PROVIDER_EVIDENCE_MISSING", "PAYMENT_SNAPSHOT_MISSING", "COMPONENT_PAYMENT_ALLOCATION_MISSING", "DRAFT_MISSING"]);
  const unknownCodes = new Set(["PAYMENT_OUTCOME_UNKNOWN", "REFUND_OUTCOME_UNKNOWN"]);
  const add = (code, transactionId = null) => findings.push({ code, transactionId: transactionId ? String(transactionId) : null,
    category: pendingCodes.has(code) ? "PENDING" : unknownCodes.has(code) ? "UNKNOWN" : missingCodes.has(code) ? "MISSING_EVIDENCE" : "DISCREPANCY" });
  const quote = booking.paymentCurrencyQuote || null;
  const quoteShape = (value) => JSON.stringify({ paymentCurrency: value?.paymentCurrency, totalMinorUnits: value?.totalMinorUnits,
    conversions: value?.conversions, pricingFingerprint: value?.pricingFingerprint, pricingVersion: value?.pricingVersion, fingerprint: value?.fingerprint });
  const currency = String(quote?.paymentCurrency || booking.pricing?.currency || "").toUpperCase();
  const quotedMinor = quote ? Number(quote.totalMinorUnits) : Math.round(Number(booking.pricing?.total) * 100);
  const serviceCurrencies = [...new Set((booking.pricing?.currencyTotals || []).map((row) => String(row.currency || "").toUpperCase()).filter(Boolean))];
  if (!serviceCurrencies.length && booking.pricing?.currency) serviceCurrencies.push(String(booking.pricing.currency).toUpperCase());
  if (!currency || !Number.isSafeInteger(quotedMinor) || quotedMinor < 0) add("PAYMENT_SNAPSHOT_MISSING");
  if (quote) {
    const conversions = Array.isArray(quote.conversions) ? quote.conversions : [];
    const converted = conversions.map((row) => Number(row.convertedMinorUnits));
    const totals = booking.pricing?.currencyTotals || [];
    if (!conversions.length || converted.some((value) => !Number.isSafeInteger(value) || value < 0) ||
        converted.reduce((sum, value) => sum + value, 0) !== quotedMinor ||
        new Set(conversions.map((row) => String(row.fromCurrency || "").toUpperCase())).size !== conversions.length ||
        conversions.some((row) => String(row.toCurrency || "").toUpperCase() !== currency ||
          (totals.length && !totals.some((total) => String(total.currency || "").toUpperCase() === String(row.fromCurrency || "").toUpperCase() && Number(total.total) === Number(row.sourceTotal)))) ||
        (totals.length && totals.length !== conversions.length)) add("FX_CONVERSION_SNAPSHOT_INVALID");
  }
  if (booking.sourceDraft && !draft) add("DRAFT_MISSING");
  if (quote && (!quote.fingerprint || (draft && quoteShape(quote) !== quoteShape(draft.paymentCurrencyQuote)))) add("FX_SNAPSHOT_MISMATCH");
  if (quote && draft && JSON.stringify(booking.pricing?.currencyTotals || []) !== JSON.stringify(draft.pricing?.currencyTotals || [])) add("SERVICE_TOTALS_MISMATCH");
  let captured = 0; let refunded = 0; let pendingRefund = 0; let captureCount = 0;
  const providerReferences = new Set();
  const components = new Set((booking.componentPricingSnapshots || []).map((item) => `${String(item.sourceType || "").toUpperCase()}:${String(item.sourceId || "")}`));
  const componentRefunds = new Map();
  const componentLimits = new Map((booking.cancellationDecision?.breakdown || []).map((item) => [`${String(item.sourceType || "").toUpperCase()}:${String(item.sourceId || "")}`, Math.round(Number(item.grossPaid) * 100)]));
  const serviceAllocations = (booking.componentPricingSnapshots || []).map((item) => {
    const key = `${String(item.sourceType || "").toUpperCase()}:${String(item.sourceId || "")}`;
    const paid = componentLimits.get(key);
    return { sourceType: item.sourceType, sourceId: String(item.sourceId || ""), serviceCurrency: item.currency,
      serviceAmount: Number(item.finalAllocated), paymentCurrency: currency, paymentAllocation: Number.isSafeInteger(paid) ? paid / 100 : null };
  });
  if (quote && (!serviceAllocations.length || serviceAllocations.some((item) => item.paymentAllocation == null))) {
    add("COMPONENT_PAYMENT_ALLOCATION_MISSING");
  }
  const payments = transactions.map((transaction) => {
    const txId = transaction._id; const txCurrency = String(transaction.currency || "").toUpperCase();
    if (String(transaction.booking || "") !== String(booking._id)) add("PAYMENT_BOOKING_LINK_MISMATCH", txId);
    if (booking.sourceDraft && String(transaction.draftBooking || "") !== String(booking.sourceDraft)) add("PAYMENT_DRAFT_LINK_MISMATCH", txId);
    const events = transaction.financialEvents || []; let txCaptured = 0; let txRefunded = 0; const refundAllocations = [];
    const seenKeys = new Set();
    if (txCurrency !== currency && events.length) add("PAYMENT_CURRENCY_MISMATCH", txId);
    if (quote && events.some((event) => event.type === "CAPTURE") && quoteShape(transaction.metadata?.paymentCurrencyQuote) !== quoteShape(quote)) add("PAYMENT_FX_SNAPSHOT_MISMATCH", txId);
    for (const event of events) {
      const cents = Math.round(Number(event.amount) * 100);
      if (!Number.isSafeInteger(cents) || cents <= 0 || String(event.currency || "").toUpperCase() !== txCurrency || !event.operationKey || !event.evidenceSource || !event.occurredAt || Number.isNaN(new Date(event.occurredAt).getTime())) { add("FINANCIAL_EVIDENCE_INVALID", txId); continue; }
      if (seenKeys.has(event.operationKey)) add("DUPLICATE_OPERATION_KEY", txId);
      seenKeys.add(event.operationKey);
      if (transaction.providerCode && !event.providerReference) add("PROVIDER_EVIDENCE_MISSING", txId);
      if (event.type === "CAPTURE") { txCaptured += cents; captureCount++; }
      if (event.type === "REFUND") {
        txRefunded += cents;
        refundAllocations.push({ operationKey: event.operationKey, status: "CONFIRMED", amount: cents / 100, currency: txCurrency,
          components: (event.componentAllocations || []).map((part) => ({ sourceType: part.sourceType, sourceId: part.sourceId, amount: part.amount, currency: part.currency })) });
        if (quote) {
          const allocations = event.componentAllocations || []; const used = new Set(); let sum = 0; let valid = allocations.length > 0;
          for (const part of allocations) {
            const key = `${String(part.sourceType || "").toUpperCase()}:${String(part.sourceId || "")}`;
            const amount = Math.round(Number(part.amount) * 100);
            if (!components.has(key) || used.has(key) || !Number.isSafeInteger(amount) || amount <= 0 || String(part.currency || "").toUpperCase() !== txCurrency) valid = false;
            used.add(key); sum += amount;
            if (Number.isSafeInteger(amount) && amount > 0) componentRefunds.set(key, (componentRefunds.get(key) || 0) + amount);
          }
          if (!valid || sum !== cents) add("REFUND_ALLOCATION_MISSING_OR_INVALID", txId);
        }
      }
    }
    if (txRefunded > txCaptured) add("REFUND_EXCEEDS_CAPTURE", txId);
    if (txCaptured > Math.round(Number(transaction.amount) * 100)) add("CAPTURE_EXCEEDS_TRANSACTION", txId);
    const paymentStatus = String(transaction.status || "").toLowerCase();
    if (!txCaptured && ["initiated", "pending", "pending_verification", "pending_review", "processing", "authorized"].includes(paymentStatus)) {
      add(transaction.providerVerification?.status === "UNKNOWN" || (transaction.providerHandoffStartedAt && !transaction.checkoutId) ? "PAYMENT_OUTCOME_UNKNOWN" : "PAYMENT_PENDING", txId);
    }
    if (["captured", "success", "paid", "partially_refunded", "refunded"].includes(String(transaction.status || "").toLowerCase()) && !txCaptured) add("CAPTURE_EVIDENCE_MISSING", txId);
    if (txCaptured && transaction.providerReference) {
      const ref = `${transaction.providerCode || ""}:${transaction.providerReference}`;
      if (providerReferences.has(ref)) add("DUPLICATE_PROVIDER_REFERENCE", txId); else providerReferences.add(ref);
    }
    const operation = transaction.financialOperation;
    const pending = operation?.type === "REFUND" && ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(operation.status);
    const pendingAlreadyConfirmed = pending && events.some((event) => event.type === "REFUND" && event.operationKey === operation.key);
    if (pendingAlreadyConfirmed) add("CONFIRMED_REFUND_OPERATION_UNFINALIZED", txId);
    if (pending && !pendingAlreadyConfirmed) {
      const pendingCents = Math.round(Number(operation.amount || 0) * 100);
      if (!Number.isSafeInteger(pendingCents) || pendingCents <= 0 || pendingCents > txCaptured - txRefunded || String(operation.currency || "").toUpperCase() !== txCurrency) add("PENDING_REFUND_EVIDENCE_INVALID", txId);
      if (quote) {
        const parts = operation.componentAllocations || []; const seen = new Set(); let valid = parts.length > 0; let sum = 0;
        for (const row of parts) {
          const key = `${String(row.sourceType || "").toUpperCase()}:${String(row.sourceId || "")}`;
          const amount = Math.round(Number(row.amount) * 100);
          if (!components.has(key) || seen.has(key) || !Number.isSafeInteger(amount) || amount <= 0 || String(row.currency || "").toUpperCase() !== txCurrency) valid = false;
          seen.add(key); sum += amount;
        }
        if (!valid || sum !== pendingCents) add("REFUND_ALLOCATION_MISSING_OR_INVALID", txId);
      }
      if (txCurrency === currency && Number.isSafeInteger(pendingCents) && pendingCents > 0) pendingRefund += pendingCents;
      add(operation.status === "UNKNOWN" ? "REFUND_OUTCOME_UNKNOWN" : "REFUND_PENDING", txId);
    }
    if (txCurrency === currency) { captured += txCaptured; refunded += txRefunded; }
    // Current adapters do not persist authenticated merchant-settlement data;
    // generic metadata is not proof and must not be presented as such.
    if (transaction.providerCode && txCaptured) add("PROVIDER_SETTLEMENT_EVIDENCE_MISSING", txId);
    return { transactionId: String(txId), paymentCurrency: txCurrency, captured: txCaptured / 100, refunded: txRefunded / 100,
      pendingRefund: pending && !pendingAlreadyConfirmed ? Number(operation.amount || 0) : 0, refundStatus: pending ? operation.status : null,
      refundAllocations, pendingAllocations: pending ? (operation.componentAllocations || []).map((part) => ({ sourceType: part.sourceType, sourceId: part.sourceId, amount: part.amount, currency: part.currency })) : [], providerSettlement: null, providerSettlementStatus: transaction.providerCode ? "UNKNOWN" : "NOT_APPLICABLE" };
  });
  if (captureCount > 1) add("MULTIPLE_CONFIRMED_CAPTURES");
  for (const [key, amount] of componentRefunds) {
    const limit = componentLimits.get(key);
    if (!Number.isSafeInteger(limit)) add("COMPONENT_PAYMENT_ALLOCATION_MISSING");
    else if (amount > limit) add("COMPONENT_REFUND_EXCEEDS_ALLOCATION");
  }
  if (Number.isSafeInteger(quotedMinor) && captured > quotedMinor) add("CAPTURE_EXCEEDS_QUOTE");
  if (String(booking.paymentStatus || "").toLowerCase() === "paid" && Number.isSafeInteger(quotedMinor) && captured !== quotedMinor) add("CAPTURE_QUOTE_MISMATCH");
  if (refunded > captured) add("REFUND_EXCEEDS_CAPTURE");
  if (!captured && String(booking.paymentStatus || "").toLowerCase() === "paid") add("CAPTURE_EVIDENCE_MISSING");
  return { bookingId: String(booking._id), status: findings.length ? "REVIEW_REQUIRED" : "MATCHED", serviceCurrencies, paymentCurrency: currency,
    quoteAmount: Number.isSafeInteger(quotedMinor) ? quotedMinor / 100 : null, captured: captured / 100, refunded: refunded / 100,
    pendingRefund: pendingRefund / 100, serviceAllocations, payments, findings };
};

export const getPaymentReconciliationReportService = async ({ bookingId }) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) throw new AppError("INVALID_BOOKING_ID", 400, "bookingId");
  const session = await mongoose.startSession(); let result;
  try {
    await session.withTransaction(async () => {
      const booking = await Booking.findOne({ _id: bookingId, isDeleted: false }).session(session).lean();
      if (!booking) throw new AppError("BOOKING_NOT_FOUND", 404, "bookingId");
      const draft = booking.sourceDraft ? await DraftBooking.findById(booking.sourceDraft).session(session).lean() : null;
      const transactions = await PaymentTransaction.find({ isDeleted: false, $or: [
        { booking: booking._id }, ...(booking.sourceDraft ? [{ draftBooking: booking.sourceDraft }] : []),
      ] })
        .select("+financialEvents +financialOperation +metadata").session(session).lean();
      result = inspectBookingFinancialReconciliation({ booking, draft, transactions });
    }, { readConcern: { level: "snapshot" }, readPreference: "primary" });
    return result;
  } finally { await session.endSession(); }
};

// Bounded, cursor-based operational scan. Results contain identifiers and
// classifications only, never provider payloads or customer/payment secrets.
export const getPaymentMonitoringReportService = async ({ cursor = null, limit = 100, now = new Date(), assertLease = null } = {}) => {
  const size = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 100));
  if (cursor && !mongoose.Types.ObjectId.isValid(cursor)) throw new AppError("INVALID_FILTER_FIELD", 400, "cursor");
  const filter = { isDeleted: { $ne: true }, createdAt: { $lte: new Date(now.getTime() - 5 * 60 * 1000) },
    $or: [{ paymentGroupKey: null }, { paymentGroupKey: "" }, { paymentGroupKey: { $exists: false } }],
    ...(cursor ? { _id: { $gt: new mongoose.Types.ObjectId(cursor) } } : {}) };
  const rows = await PaymentTransaction.find(filter).sort({ _id: 1 }).limit(size)
    .select("_id booking draftBooking status amount currency providerCode checkoutId providerHandoffStartedAt providerVerification createdAt +financialEvents +financialOperation").lean();
  const cases = [];
  for (const tx of rows) {
    if (assertLease) await assertLease();
    const codes = new Set();
    const captures = (tx.financialEvents || []).filter((event) => event.type === "CAPTURE");
    if (captures.some((event) => !event.evidenceSource || (tx.providerCode && !event.providerReference) || String(event.currency || "").toUpperCase() !== String(tx.currency || "").toUpperCase())) codes.add("CAPTURE_EVIDENCE_INVALID");
    if (captures.reduce((sum, event) => sum + Math.round(Number(event.amount) * 100), 0) > Math.round(Number(tx.amount) * 100)) codes.add("CAPTURE_EXCEEDS_TRANSACTION");
    if (!captures.length && ["captured", "success", "paid", "paid_pending_booking", "refunded", "partially_refunded"].includes(tx.status)) codes.add("CAPTURE_EVIDENCE_MISSING");
    if (!tx.booking && captures.length) codes.add("CONFIRMED_CAPTURE_WITHOUT_BOOKING");
    else if (!tx.booking && !["failed", "cancelled", "rejected", "expired"].includes(tx.status)) codes.add("TRANSACTION_WITHOUT_BOOKING");
    if (["initiated", "pending", "pending_verification", "pending_review", "processing", "authorized"].includes(tx.status)) {
      if (tx.providerVerification?.status === "UNKNOWN" || (tx.providerHandoffStartedAt && !tx.checkoutId)) codes.add("PAYMENT_OUTCOME_UNKNOWN");
      else codes.add("PAYMENT_PENDING");
    }
    const op = tx.financialOperation;
    if (op?.type === "REFUND" && ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(op.status)) codes.add(op.status === "UNKNOWN" ? "REFUND_OUTCOME_UNKNOWN" : "REFUND_PENDING");
    if (!tx.booking && captures.length && tx.draftBooking) {
      const siblings = await PaymentTransaction.find({ draftBooking: tx.draftBooking, isDeleted: { $ne: true }, "financialEvents.type": "CAPTURE", $or: [{ paymentGroupKey: null }, { paymentGroupKey: "" }, { paymentGroupKey: { $exists: false } }] }).select("_id").limit(2).lean();
      if (siblings.length > 1 || captures.length > 1) codes.add("MULTIPLE_CONFIRMED_CAPTURES");
    }
    if (tx.booking) {
      try {
        const report = await getPaymentReconciliationReportService({ bookingId: String(tx.booking) });
        for (const finding of report.findings) if (finding.category === "DISCREPANCY") codes.add(finding.code);
      } catch (error) {
        if (error.code === "BOOKING_NOT_FOUND") codes.add("BOOKING_LINK_MISSING");
        else throw error;
      }
    }
    if (codes.size) cases.push({ transactionId: String(tx._id), bookingId: tx.booking ? String(tx.booking) : null,
      draftId: tx.draftBooking ? String(tx.draftBooking) : null, codes: [...codes] });
  }
  return { cases, nextCursor: rows.length === size ? String(rows.at(-1)._id) : null, scanned: rows.length };
};
const normalizeCurrency = (value, fallback = "UNKNOWN") => {
  const currency = String(value || "").trim().toUpperCase();
  return SUPPORTED_CURRENCIES.includes(currency) ? currency : fallback;
};
const createCurrencyMap = () => new Map();
const addCurrencyAmount = (map, currency, amount) => {
  const normalizedCurrency = normalizeCurrency(currency);
  map.set(normalizedCurrency, money((map.get(normalizedCurrency) || 0) + asNumber(amount)));
};
const currencyRows = (map) => [...map.entries()]
  .map(([currency, amount]) => ({ currency, amount: money(amount) }))
  .sort((left, right) => left.currency.localeCompare(right.currency));
const compatibleScalar = (rows) => rows.length === 1 ? rows[0].amount : null;
const eventWithinPeriod = (occurredAt, filters = {}) => {
  const date = occurredAt instanceof Date ? occurredAt : new Date(occurredAt);
  if (!occurredAt || Number.isNaN(date.getTime())) return false;
  if (filters.dateFrom && date < filters.dateFrom) return false;
  if (filters.dateTo && date > filters.dateTo) return false;
  return true;
};
const affectedPeriodIntersects = (affectedPeriod, filters = {}) => {
  if (affectedPeriod === "UNKNOWN") return true;
  if (!filters.dateFrom && !filters.dateTo) return true;
  const [fromMonth, toMonth = fromMonth] = String(affectedPeriod).split("..");
  const scopeFrom = filters.dateFrom?.toISOString().slice(0, 7) || "0000-00";
  const scopeTo = filters.dateTo?.toISOString().slice(0, 7) || "9999-99";
  return toMonth >= scopeFrom && fromMonth <= scopeTo;
};
const id = (value) => {
  if (value?._bsontype === "ObjectId") return value;
  return value && typeof value === "object" ? value._id || null : value || null;
};

const parseDate = (value, field, endOfDay = false) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new AppError("INVALID_FILTER_FIELD", 400, field);
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    date.setUTCHours(23, 59, 59, 999);
  }
  return date;
};

export const normalizeReportFilters = ({
  dateFrom,
  dateTo,
  currency,
  bookingStatus,
  paymentStatus,
  paymentMethod,
  programId,
  bookingSource,
  serviceType,
  fulfillmentStatus,
  salesAgentId,
  salesChannel,
} = {}) => {
  const normalizedCurrency = String(currency || "").trim().toUpperCase();
  if (normalizedCurrency && !SUPPORTED_CURRENCIES.includes(normalizedCurrency)) {
    throw new AppError("INVALID_CURRENCY", 400, "currency");
  }
  if (bookingStatus && !BOOKING_STATUS_LIST.includes(bookingStatus)) {
    throw new AppError("INVALID_BOOKING_STATUS", 400, "bookingStatus");
  }
  if (paymentStatus && !PAYMENT_STATUS_LIST.includes(paymentStatus)) {
    throw new AppError("INVALID_PAYMENT_STATUS", 400, "paymentStatus");
  }
  const normalizedMethod = String(paymentMethod || "").trim().toUpperCase();
  if (normalizedMethod && !PAYMENT_METHOD_CODE_VALUES.includes(normalizedMethod)) {
    throw new AppError("INVALID_PAYMENT_METHOD", 400, "paymentMethod");
  }
  if (programId && !mongoose.Types.ObjectId.isValid(programId)) {
    throw new AppError("INVALID_PROGRAM_ID", 400, "programId");
  }
  if (salesAgentId && !mongoose.Types.ObjectId.isValid(salesAgentId)) {
    throw new AppError("INVALID_SALES_AGENT_ID", 400, "salesAgentId");
  }
  const normalizedSalesChannel = String(salesChannel || "").trim().toUpperCase();
  if (normalizedSalesChannel && ![...Object.values(SALES_CHANNELS), "UNATTRIBUTED"].includes(normalizedSalesChannel)) {
    throw new AppError("INVALID_SALES_CHANNEL", 400, "salesChannel");
  }
  const normalizedBookingSource = String(bookingSource || "").trim().toUpperCase();
  if (normalizedBookingSource && !REPORT_BOOKING_SOURCES.includes(normalizedBookingSource)) {
    throw new AppError("INVALID_BOOKING_SOURCE", 400, "bookingSource");
  }
  const normalizedServiceType = normalizeReportServiceType(serviceType);
  if (serviceType && !normalizedServiceType) {
    throw new AppError("INVALID_SERVICE_TYPE", 400, "serviceType");
  }
  const normalizedFulfillmentStatus = String(fulfillmentStatus || "").trim().toLowerCase();
  if (normalizedFulfillmentStatus && !FULFILLMENT_STATUS_VALUES.includes(normalizedFulfillmentStatus)) {
    throw new AppError("INVALID_FULFILLMENT_STATUS", 400, "fulfillmentStatus");
  }
  const from = parseDate(dateFrom, "dateFrom");
  const to = parseDate(dateTo, "dateTo", true);
  if (from && to && from > to) {
    throw new AppError("DATE_FROM_AFTER_DATE_TO", 400, "dateFrom");
  }
  return {
    dateFrom: from,
    dateTo: to,
    currency: normalizedCurrency,
    bookingStatus: bookingStatus || "",
    paymentStatus: paymentStatus || "",
    paymentMethod: normalizedMethod,
    programId: programId || "",
    bookingSource: normalizedBookingSource,
    serviceType: normalizedServiceType,
    fulfillmentStatus: normalizedFulfillmentStatus,
    salesAgentId: salesAgentId || "",
    salesChannel: normalizedSalesChannel,
  };
};

// Analytics is intentionally date-bounded. Booking indicators use Booking.createdAt,
// while cash indicators use financialEvents.occurredAt; the response documents that
// distinction instead of presenting the two as one historical timeline.
export const normalizeCoreAnalyticsFilters = (rawFilters = {}, { now = new Date() } = {}) => {
  const filters = normalizeReportFilters(rawFilters);
  const granularity = String(rawFilters.granularity || ANALYTICS_GRANULARITIES.DAILY).trim().toUpperCase();
  if (!Object.values(ANALYTICS_GRANULARITIES).includes(granularity)) {
    throw new AppError("INVALID_ANALYTICS_GRANULARITY", 400, "granularity");
  }
  const end = filters.dateTo || new Date(now);
  const start = filters.dateFrom || new Date(Date.UTC(
    end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - 29,
  ));
  const maxDays = granularity === ANALYTICS_GRANULARITIES.DAILY ? 93 : 1095;
  if (end.getTime() - start.getTime() > maxDays * 24 * 60 * 60 * 1000) {
    throw new AppError("ANALYTICS_DATE_RANGE_TOO_LARGE", 400, "dateFrom", { maxDays });
  }
  return {
    ...filters,
    dateFrom: start,
    dateTo: end,
    granularity,
    comparePrevious: rawFilters.comparePrevious === true ||
      rawFilters.comparePrevious === "true" || rawFilters.comparePrevious === "1",
  };
};

const previousAnalyticsPeriod = (filters) => {
  const previousEnd = new Date(filters.dateFrom.getTime() - 1);
  const previousStart = new Date(previousEnd.getTime() - (filters.dateTo.getTime() - filters.dateFrom.getTime()));
  return { ...filters, dateFrom: previousStart, dateTo: previousEnd, comparePrevious: false };
};

export const normalizeExtendedAnalyticsFilters = (rawFilters = {}, options = {}) => {
  const filters = normalizeCoreAnalyticsFilters(rawFilters, options);
  const domain = String(rawFilters.domain || "").trim().toUpperCase();
  if (!EXTENDED_ANALYTICS_DOMAINS.includes(domain)) {
    throw new AppError("INVALID_ANALYTICS_DOMAIN", 400, "domain", {
      allowed: EXTENDED_ANALYTICS_DOMAINS,
    });
  }
  return { ...filters, domain };
};

export const buildReportBookingFilter = (filters, paymentMethodBookingIds = []) => {
  const filter = { isDeleted: false };
  if (filters.currency) filter["pricing.currency"] = filters.currency;
  if (filters.bookingStatus) filter.bookingStatus = filters.bookingStatus;
  if (filters.paymentStatus) filter.paymentStatus = filters.paymentStatus;
  if (filters.programId) filter["program.programId"] = filters.programId;
  if (filters.bookingSource === "UNKNOWN") {
    filter.bookingContext = { $nin: REPORT_BOOKING_SOURCES.filter((source) => source !== "UNKNOWN") };
  } else if (filters.bookingSource) {
    filter.bookingContext = filters.bookingSource;
  }
  if (filters.fulfillmentStatus) filter["fulfillment.status"] = filters.fulfillmentStatus;
  if (filters.salesAgentId) filter["salesAttribution.salesAgent.userId"] = filters.salesAgentId;
  if (filters.salesChannel === "UNATTRIBUTED") {
    filter.$and = [...(filter.$and || []), { $or: [
      { salesAttribution: { $exists: false } }, { salesAttribution: null },
      { "salesAttribution.channel": { $exists: false } },
    ] }];
  } else if (filters.salesChannel) {
    filter["salesAttribution.channel"] = filters.salesChannel;
  }
  if (filters.serviceType) {
    const aliases = SERVICE_QUERY_ALIASES[filters.serviceType] || [];
    const structured = {
      ACCOMMODATION: [{ "bookingItems.room.roomTypeId": { $ne: null } }],
      TRIP: [{ $and: [
        { $or: [
          { "bookingItems.trip.tripId": { $ne: null } },
          { "bookingItems.trip.departureId": { $ne: null } },
        ] },
        { "bookingItems.trip.external": { $in: [null] } },
      ] }],
      FLIGHT: [{ "bookingItems.trip.external": { $ne: null } }],
      TRANSPORT: [{ "bookingItems.transport.transportId": { $ne: null } }],
      VISA: [{ "bookingItems.visa.visaId": { $ne: null } }],
    }[filters.serviceType] || [];
    filter.$and = [...(filter.$and || []), { $or: [
      ...structured,
      { "data.selectedProducts.category": { $in: aliases } },
      { "data.selectedProducts.type": { $in: aliases } },
      { "data.selectedProductsList.category": { $in: aliases } },
      { "data.selectedProductsList.type": { $in: aliases } },
    ] }];
  }
  if (filters.dateFrom || filters.dateTo) {
    filter.createdAt = {
      ...(filters.dateFrom ? { $gte: filters.dateFrom } : {}),
      ...(filters.dateTo ? { $lte: filters.dateTo } : {}),
    };
  }
  if (filters.paymentMethod) {
    filter.$or = [
      { paymentMethod: { $regex: `^${filters.paymentMethod}$`, $options: "i" } },
      { _id: { $in: paymentMethodBookingIds } },
    ];
  }
  return filter;
};

export const buildReportPaymentFilter = (filters, dimensionBookingIds = null) => {
  const filter = { isDeleted: false };
  if (filters.currency) filter.currency = filters.currency;
  if (filters.paymentMethod) filter.methodCode = filters.paymentMethod;
  if (filters.dateFrom || filters.dateTo) {
    filter.createdAt = {
      ...(filters.dateFrom ? { $gte: filters.dateFrom } : {}),
      ...(filters.dateTo ? { $lte: filters.dateTo } : {}),
    };
  }
  if (dimensionBookingIds) filter.booking = { $in: dimensionBookingIds };
  return filter;
};

const normalizedProductKey = (value) => String(value || "")
  .replace(/[^a-z]/gi, "")
  .toLowerCase();

export const normalizeReportServiceType = (value) => {
  const normalized = String(value || "").trim().toUpperCase();
  if (normalized === "HOTEL") return "ACCOMMODATION";
  return REPORT_SERVICE_TYPES.includes(normalized) ? normalized : "";
};

const productIdentity = (product = {}) => id(
  product.departureId || product.roomTypeId || product.visaId ||
  product.transportId || product.vehicleRentalId || product.extraServiceId ||
  product.ziyaratId || product.refId || product.productId || product._id || product.id,
);

export const extractBookedServices = (booking = {}) => {
  const services = new Map();
  const add = (type, identity, source, fallbackKey = "") => {
    const normalizedType = normalizeReportServiceType(type);
    if (!normalizedType || (!identity && !fallbackKey)) return;
    const key = `${normalizedType}:${String(identity || fallbackKey)}`;
    if (!services.has(key)) {
      services.set(key, { type: normalizedType, identity: identity || null, source });
    }
  };
  const items = booking.bookingItems || {};
  add("ACCOMMODATION", id(items.room?.roomTypeId), "STRUCTURED");
  add("VISA", id(items.visa?.visaId), "STRUCTURED");
  const tripIdentity = id(
    items.trip?.departureId || items.trip?.tripId ||
    items.trip?.external?.providerOrderId || items.trip?.external?.orderId,
  );
  add(items.trip?.external ? "FLIGHT" : "TRIP", tripIdentity, "STRUCTURED");
  add("TRANSPORT", id(items.transport?.transportId), "STRUCTURED");

  const products = booking.data?.selectedProducts || booking.data?.selectedProductsList || [];
  if (Array.isArray(products)) {
    products.forEach((product, index) => {
      const type = PRODUCT_SERVICE_TYPES[normalizedProductKey(
        product.category || product.type || product.productType || product.serviceType,
      )] || "";
      const identity = productIdentity(product);
      add(type, identity, "SELECTED_PRODUCTS", identity ? "" : `index-${index}`);
    });
  }
  return [...services.values()];
};

const countRows = (keys, values) => {
  const counts = new Map(keys.map((key) => [key, 0]));
  values.forEach((value) => {
    if (counts.has(value)) counts.set(value, counts.get(value) + 1);
  });
  return [...counts.entries()].map(([code, count]) => ({ code, count }));
};

export const buildOperationalMetrics = (bookings = []) => {
  const sources = bookings.map((booking) => {
    const source = String(booking.bookingContext || "").trim().toUpperCase();
    return REPORT_BOOKING_SOURCES.includes(source) && source !== "UNKNOWN"
      ? source
      : "UNKNOWN";
  });
  const services = bookings.flatMap(extractBookedServices);
  const fulfillmentStatuses = bookings.map((booking) =>
    String(booking.fulfillment?.status || "").trim().toLowerCase(),
  );
  return {
    bookingMetrics: { bySource: countRows(REPORT_BOOKING_SOURCES, sources) },
    serviceMetrics: {
      totalBookedServices: services.length,
      byServiceType: countRows(REPORT_SERVICE_TYPES, services.map(({ type }) => type)),
    },
    fulfillmentMetrics: {
      byStatus: countRows(FULFILLMENT_STATUS_VALUES, fulfillmentStatuses),
    },
  };
};

export const buildFinancialTransactionFilter = (filters, dimensionBookingIds = null) => {
  const filter = { isDeleted: false };
  if (filters.currency) filter.currency = filters.currency;
  if (filters.paymentMethod) filter.methodCode = filters.paymentMethod;
  if (dimensionBookingIds) filter.booking = { $in: dimensionBookingIds };
  // ADVANCE_BALANCE is an internal settlement movement. It must not be
  // reported as external capture/refund cash flow in the overview or the
  // financial report, matching the core analytics contract.
  if (filters.paymentMethod === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
    filter.methodCode = "__NO_EXTERNAL_CASH_FLOW__";
  } else if (!filters.paymentMethod) {
    filter.methodCode = { $ne: PAYMENT_METHOD_CODES.ADVANCE_BALANCE };
  }
  return filter;
};

const countBy = (values, keys) => {
  const result = Object.fromEntries(keys.map((key) => [key, 0]));
  for (const value of values) {
    const key = String(value || "").toLowerCase();
    if (Object.hasOwn(result, key)) result[key] += 1;
  }
  return result;
};

export const buildBookingReport = ({ bookings = [], paymentStatusesByBooking = new Map() }) => {
  const byStatus = countBy(bookings.map((booking) => booking.bookingStatus), BOOKING_STATUS_LIST);
  const byPaymentStatus = countBy(bookings.map((booking) => booking.paymentStatus), PAYMENT_STATUS_LIST);
  const travelersTotal = bookings.reduce(
    (sum, booking) => sum + asNumber(booking.totalPilgrims ?? booking.pilgrims?.length),
    0,
  );
  const attentionRequired = bookings.reduce((count, booking) => {
    const payments = paymentStatusesByBooking.get(String(id(booking))) || [];
    return count + Number(deriveAttentionRequired({ booking, payments }));
  }, 0);
  const operational = buildOperationalMetrics(bookings);
  return {
    total: bookings.length,
    byStatus,
    byPaymentStatus,
    confirmed: byStatus[BOOKING_STATUS.CONFIRMED] || 0,
    pending: byStatus[BOOKING_STATUS.PENDING] || 0,
    cancelled: byStatus[BOOKING_STATUS.CANCELLED] || 0,
    travelers: { total: travelersTotal },
    attentionRequired,
    ...operational,
  };
};

export const buildBookingFinancialMetrics = ({ bookings = [] } = {}) => {
  const bookingValue = createCurrencyMap();
  const paidBalance = createCurrencyMap();
  const outstandingBalance = createCurrencyMap();

  bookings.forEach((booking) => {
    const currency = normalizeCurrency(booking.pricing?.currency, DEFAULT_CURRENCY);
    const value = asNumber(booking.pricing?.total ?? booking.pricing?.totalPrice);
    const paid = asNumber(booking.paidAmount);
    addCurrencyAmount(bookingValue, currency, value);
    addCurrencyAmount(paidBalance, currency, paid);
    addCurrencyAmount(outstandingBalance, currency, Math.max(value - paid, 0));
  });

  return {
    bookingValue: currencyRows(bookingValue),
    paidBalance: currencyRows(paidBalance),
    outstandingBalance: currencyRows(outstandingBalance),
  };
};

const createCashAccumulator = () => ({
  grossCaptured: createCurrencyMap(),
  confirmedRefunded: createCurrencyMap(),
  refundPending: createCurrencyMap(),
});

const finalizeCashAccumulator = (accumulator) => {
  const currencies = new Set([
    ...accumulator.grossCaptured.keys(),
    ...accumulator.confirmedRefunded.keys(),
    ...accumulator.refundPending.keys(),
  ]);
  const netCollected = new Map();
  currencies.forEach((currency) => netCollected.set(
    currency,
    money(
      (accumulator.grossCaptured.get(currency) || 0) -
      (accumulator.confirmedRefunded.get(currency) || 0),
    ),
  ));
  const rowsFor = (map) => [...currencies]
    .sort((left, right) => left.localeCompare(right))
    .map((currency) => ({ currency, amount: money(map.get(currency) || 0) }));
  return {
    grossCaptured: rowsFor(accumulator.grossCaptured),
    confirmedRefunded: rowsFor(accumulator.confirmedRefunded),
    netCollected: rowsFor(netCollected),
    refundPending: rowsFor(accumulator.refundPending),
  };
};

const addFinancialEvents = (accumulator, transaction, filters) => {
  (transaction.financialEvents || []).forEach((event) => {
    if (!eventWithinPeriod(event.occurredAt, filters)) return;
    if (event.type === FINANCIAL_EVENT_TYPES.CAPTURE) {
      addCurrencyAmount(accumulator.grossCaptured, event.currency, event.amount);
    } else if (event.type === FINANCIAL_EVENT_TYPES.REFUND) {
      addCurrencyAmount(accumulator.confirmedRefunded, event.currency, event.amount);
    }
  });
  const operation = transaction.financialOperation;
  if (
    operation?.type === FINANCIAL_EVENT_TYPES.REFUND &&
    ["CLAIMED", "PROVIDER_PENDING", "UNKNOWN"].includes(operation.status) &&
    eventWithinPeriod(operation.startedAt, filters)
  ) {
    addCurrencyAmount(accumulator.refundPending, operation.currency, operation.amount);
  }
};

const finalizeBreakdown = (groups) => [...groups.entries()]
  .map(([code, accumulator]) => ({ code, ...finalizeCashAccumulator(accumulator) }))
  .sort((left, right) => left.code.localeCompare(right.code));

export const buildCashFlowMetrics = ({ payments = [], filters = {} } = {}) => {
  const totals = createCashAccumulator();
  const byMethod = new Map();
  const byProvider = new Map();
  payments.forEach((payment) => {
    if (verifyFinancialLedger(payment).failures.length) return;
    addFinancialEvents(totals, payment, filters);
    const method = String(payment.methodCode || "UNSPECIFIED");
    const provider = String(payment.providerCode || "NONE");
    if (!byMethod.has(method)) byMethod.set(method, createCashAccumulator());
    if (!byProvider.has(provider)) byProvider.set(provider, createCashAccumulator());
    addFinancialEvents(byMethod.get(method), payment, filters);
    addFinancialEvents(byProvider.get(provider), payment, filters);
  });
  return {
    ...finalizeCashAccumulator(totals),
    byMethod: finalizeBreakdown(byMethod),
    byProvider: finalizeBreakdown(byProvider),
  };
};

export const buildFinancialDataQuality = ({
  payments = [],
  auditLogs = [],
  filters = {},
} = {}) => {
  const auditByTransaction = new Map();
  auditLogs.forEach((audit) => {
    const key = String(audit.entityId || "");
    auditByTransaction.set(key, [...(auditByTransaction.get(key) || []), audit]);
  });
  const result = {
    complete: true,
    pendingProvableCount: 0,
    manualReviewCount: 0,
    invalidEvidenceCount: 0,
    unknownPeriodEvidenceCount: 0,
  };
  payments.forEach((transaction) => {
    const classification = classifyLegacyFinancialEvidence({
      transaction,
      auditLogs: auditByTransaction.get(String(transaction._id || "")) || [],
    });
    if (![FINANCIAL_EVIDENCE_CLASSIFICATIONS.PROVABLE,
      FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW,
      FINANCIAL_EVIDENCE_CLASSIFICATIONS.INVALID].includes(classification.classification)) return;
    const affectedPeriod = getFinancialEvidenceAffectedPeriod(transaction, classification);
    if (!affectedPeriodIntersects(affectedPeriod, filters)) return;
    result.complete = false;
    if (classification.classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.PROVABLE) {
      result.pendingProvableCount += 1;
    } else if (classification.classification === FINANCIAL_EVIDENCE_CLASSIFICATIONS.MANUAL_REVIEW) {
      result.manualReviewCount += 1;
    } else {
      result.invalidEvidenceCount += 1;
    }
    if (affectedPeriod === "UNKNOWN") result.unknownPeriodEvidenceCount += 1;
  });
  return result;
};

export const buildFinancialReportingContract = ({
  bookings = [],
  payments = [],
  auditLogs = [],
  filters = {},
} = {}) => ({
  bookingMetrics: buildBookingFinancialMetrics({ bookings }),
  cashFlowMetrics: buildCashFlowMetrics({ payments, filters }),
  dataQuality: buildFinancialDataQuality({ payments, auditLogs, filters }),
});

const groupPaymentMetadata = (payments, field, emptyKey) => {
  const groups = new Map();
  for (const payment of payments) {
    const key = String(payment[field] || emptyKey);
    const current = groups.get(key) || {
      code: key,
      transactionsCount: 0,
      amounts: createCurrencyMap(),
    };
    current.transactionsCount += 1;
    addCurrencyAmount(current.amounts, payment.currency, payment.amount);
    groups.set(key, current);
  }
  return new Map([...groups].map(([key, group]) => [key, {
    transactionsCount: group.transactionsCount,
    totalAmount: compatibleScalar(currencyRows(group.amounts)),
  }]));
};

export const buildPaymentReport = ({
  bookings = [],
  payments = [],
  operationalPayments = payments,
  auditLogs = [],
  filters = {},
}) => {
  const statuses = operationalPayments.map((payment) => String(payment.status || "").toLowerCase());
  const successfulTransactions = statuses.filter((status) => SUCCESSFUL_TRANSACTION_STATUSES.has(status)).length;
  const failedTransactions = statuses.filter((status) => FAILED_TRANSACTION_STATUSES.has(status)).length;
  const pendingTransactions = statuses.filter((status) => PENDING_TRANSACTION_STATUSES.has(status)).length;
  const bankTransfers = operationalPayments.filter(
    (payment) => payment.methodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER,
  );
  const financialReporting = buildFinancialReportingContract({
    bookings,
    payments,
    auditLogs,
    filters,
  });
  const { bookingMetrics, cashFlowMetrics } = financialReporting;
  const methodMetadata = groupPaymentMetadata(
    operationalPayments,
    "methodCode",
    "UNSPECIFIED",
  );
  const providerMetadata = groupPaymentMetadata(
    operationalPayments,
    "providerCode",
    "NONE",
  );
  const withLegacyBreakdownFields = (groups, metadata) => groups.map((group) => ({
    ...group,
    ...(metadata.get(group.code) || { transactionsCount: 0, totalAmount: null }),
    settledAmount: compatibleScalar(group.netCollected),
  }));
  return {
    bookingMetrics,
    cashFlowMetrics,
    dataQuality: financialReporting.dataQuality,
    totalBookingValue: compatibleScalar(bookingMetrics.bookingValue),
    paidAmount: compatibleScalar(bookingMetrics.paidBalance),
    remainingAmount: compatibleScalar(bookingMetrics.outstandingBalance),
    transactions: {
      total: operationalPayments.length,
      successful: successfulTransactions,
      failed: failedTransactions,
      pending: pendingTransactions,
      refunded: statuses.filter((status) => [
        PAYMENT_TRANSACTION_STATUSES.REFUNDED,
        PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
      ].includes(status)).length,
      legacyPaid: statuses.filter((status) => status === LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID).length,
    },
    byMethod: withLegacyBreakdownFields(cashFlowMetrics.byMethod, methodMetadata),
    byProvider: withLegacyBreakdownFields(cashFlowMetrics.byProvider, providerMetadata),
    bankTransfers: {
      pendingVerification: bankTransfers.filter(
        (payment) => payment.status === PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
      ).length,
      pendingReview: bankTransfers.filter((payment) => BANK_REVIEW_STATUSES.has(payment.status)).length,
    },
    paidPendingBooking: statuses.filter(
      (status) => status === PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    ).length,
  };
};

export const buildProgramReport = ({ bookings = [] }) => {
  const groups = new Map();
  for (const booking of bookings) {
    const programId = id(booking.program?.programId);
    if (!programId) continue;
    const key = String(programId);
    const current = groups.get(key) || {
      programId,
      programNameAr: booking.program?.nameAr || "",
      programNameEn: booking.program?.nameEn || "",
      bookingsCount: 0,
      travelersCount: 0,
      bookingValue: createCurrencyMap(),
      paidBalance: createCurrencyMap(),
    };
    current.bookingsCount += 1;
    current.travelersCount += asNumber(booking.totalPilgrims ?? booking.pilgrims?.length);
    const currency = normalizeCurrency(booking.pricing?.currency, DEFAULT_CURRENCY);
    addCurrencyAmount(
      current.bookingValue,
      currency,
      booking.pricing?.total ?? booking.pricing?.totalPrice,
    );
    addCurrencyAmount(current.paidBalance, currency, booking.paidAmount);
    groups.set(key, current);
  }
  return [...groups.values()].map((program) => {
    const bookingValue = currencyRows(program.bookingValue);
    const paidBalance = currencyRows(program.paidBalance);
    return {
      ...program,
      bookingValue,
      paidBalance,
      grossBookingValue: compatibleScalar(bookingValue),
      paidAmount: compatibleScalar(paidBalance),
    };
  }).sort((left, right) => right.bookingsCount - left.bookingsCount);
};

const statusCountExpression = (statuses) => ({
  $sum: { $cond: [{ $in: ["$status", [...statuses]] }, 1, 0] },
});

export const buildBookingReportAggregation = (filter, { includeAttention = false } = {}) => {
  const pipeline = [{ $match: filter }];
  if (includeAttention) {
    pipeline.push({
      $lookup: {
        from: PaymentTransaction.collection.name,
        let: { bookingId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$booking", "$$bookingId"] }, isDeleted: false } },
          { $project: { _id: 0, status: 1 } },
        ],
        as: "attentionPayments",
      },
    });
  }
  pipeline.push({
    $facet: {
      summary: [{
        $group: {
          _id: null,
          total: { $sum: 1 },
          travelersTotal: {
            $sum: { $ifNull: ["$totalPilgrims", { $size: { $ifNull: ["$pilgrims", []] } }] },
          },
          totalBookingValue: { $sum: { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] } },
          paidAmount: { $sum: { $ifNull: ["$paidAmount", 0] } },
          remainingAmount: { $sum: { $ifNull: ["$remainingAmount", 0] } },
        },
      }],
      bookingMetrics: [{
        $group: {
          _id: { $ifNull: ["$pricing.currency", DEFAULT_CURRENCY] },
          bookingValue: {
            $sum: { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] },
          },
          paidBalance: { $sum: { $ifNull: ["$paidAmount", 0] } },
          outstandingBalance: {
            $sum: {
              $max: [{
                $subtract: [
                  { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] },
                  { $ifNull: ["$paidAmount", 0] },
                ],
              }, 0],
            },
          },
        },
      }, { $sort: { _id: 1 } }],
      byStatus: [{ $group: { _id: "$bookingStatus", count: { $sum: 1 } } }],
      byPaymentStatus: [{ $group: { _id: "$paymentStatus", count: { $sum: 1 } } }],
      operationalRows: [{
        $project: {
          _id: 1,
          bookingContext: 1,
          serviceType: 1,
          bookingItems: 1,
          data: 1,
          fulfillment: 1,
        },
      }],
      programs: [
        { $match: { "program.programId": { $ne: null } } },
        {
          $group: {
            _id: {
              programId: "$program.programId",
              currency: { $ifNull: ["$pricing.currency", DEFAULT_CURRENCY] },
            },
            programNameAr: { $first: "$program.nameAr" },
            programNameEn: { $first: "$program.nameEn" },
            bookingsCount: { $sum: 1 },
            travelersCount: {
              $sum: { $ifNull: ["$totalPilgrims", { $size: { $ifNull: ["$pilgrims", []] } }] },
            },
            grossBookingValue: { $sum: { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] } },
            paidAmount: { $sum: { $ifNull: ["$paidAmount", 0] } },
          },
        },
        {
          $group: {
            _id: "$_id.programId",
            programNameAr: { $first: "$programNameAr" },
            programNameEn: { $first: "$programNameEn" },
            bookingsCount: { $sum: "$bookingsCount" },
            travelersCount: { $sum: "$travelersCount" },
            financials: {
              $push: {
                currency: "$_id.currency",
                bookingValue: "$grossBookingValue",
                paidBalance: "$paidAmount",
              },
            },
          },
        },
        { $sort: { bookingsCount: -1 } },
      ],
      ...(includeAttention ? {
        attentionRows: [{
          $project: {
            _id: 1,
            bookingStatus: 1,
            paymentStatus: 1,
            payments: "$attentionPayments",
          },
        }],
      } : {}),
    },
  });
  return pipeline;
};

export const buildPaymentReportAggregation = (filter) => [{
  $match: filter,
}, {
  $facet: {
    summary: [{
      $group: {
        _id: null,
        total: { $sum: 1 },
        successful: statusCountExpression(SUCCESSFUL_TRANSACTION_STATUSES),
        failed: statusCountExpression(FAILED_TRANSACTION_STATUSES),
        pending: statusCountExpression(PENDING_TRANSACTION_STATUSES),
        refunded: statusCountExpression([
          PAYMENT_TRANSACTION_STATUSES.REFUNDED,
          PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
        ]),
        legacyPaid: statusCountExpression([LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID]),
        paidPendingBooking: statusCountExpression([
          PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
        ]),
        bankPendingVerification: {
          $sum: { $cond: [{
            $and: [
              { $eq: ["$methodCode", PAYMENT_METHOD_CODES.BANK_TRANSFER] },
              { $eq: ["$status", PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION] },
            ],
          }, 1, 0] },
        },
        bankPendingReview: {
          $sum: { $cond: [{
            $and: [
              { $eq: ["$methodCode", PAYMENT_METHOD_CODES.BANK_TRANSFER] },
              { $in: ["$status", [...BANK_REVIEW_STATUSES]] },
            ],
          }, 1, 0] },
        },
      },
    }],
    byMethod: [{
      $group: {
        _id: { $ifNull: ["$methodCode", "UNSPECIFIED"] },
        transactionsCount: { $sum: 1 },
        totalAmount: { $sum: { $ifNull: ["$amount", 0] } },
        settledAmount: {
          $sum: { $cond: [{ $in: ["$status", [...SUCCESSFUL_TRANSACTION_STATUSES]] }, { $ifNull: ["$amount", 0] }, 0] },
        },
      },
    }, { $sort: { settledAmount: -1 } }],
    byProvider: [{
      $group: {
        _id: { $cond: [{ $eq: [{ $ifNull: ["$providerCode", ""] }, ""] }, "NONE", "$providerCode"] },
        transactionsCount: { $sum: 1 },
        totalAmount: { $sum: { $ifNull: ["$amount", 0] } },
        settledAmount: {
          $sum: { $cond: [{ $in: ["$status", [...SUCCESSFUL_TRANSACTION_STATUSES]] }, { $ifNull: ["$amount", 0] }, 0] },
        },
      },
    }, { $sort: { settledAmount: -1 } }],
  },
}];

export const buildFinancialTransactionAggregation = (filter) => [{
  $match: filter,
}, {
  $project: {
    booking: 1,
    methodCode: 1,
    providerCode: 1,
    amount: 1,
    currency: 1,
    status: 1,
    createdAt: 1,
    events: 1,
    financialEvents: 1,
    financialOperation: 1,
  },
}];

const analyticsDateFormat = (granularity) => (
  granularity === ANALYTICS_GRANULARITIES.MONTHLY ? "%Y-%m" : "%Y-%m-%d"
);

// These aggregations return only pre-aggregated buckets.  They deliberately
// do not materialize bookings or payment documents in Node.js.
export const buildBookingAnalyticsTimeSeriesAggregation = (
  filter,
  { granularity = ANALYTICS_GRANULARITIES.DAILY } = {},
) => [{
  $match: filter,
}, {
  $group: {
    _id: {
      period: { $dateToString: { format: analyticsDateFormat(granularity), date: "$createdAt", timezone: "UTC" } },
      currency: { $ifNull: ["$pricing.currency", DEFAULT_CURRENCY] },
    },
    bookingsCount: { $sum: 1 },
    confirmedBookingsCount: {
      $sum: { $cond: [{ $in: ["$bookingStatus", [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED]] }, 1, 0] },
    },
    travelersCount: {
      $sum: { $ifNull: ["$totalPilgrims", { $size: { $ifNull: ["$pilgrims", []] } }] },
    },
    bookingValue: { $sum: { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] } },
    confirmedSales: {
      $sum: {
        $cond: [
          { $in: ["$bookingStatus", [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED]] },
          { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] },
          0,
        ],
      },
    },
    taxAmount: {
      $sum: {
        $cond: [
          { $gte: [{ $ifNull: ["$pricing.version", 0] }, 2] },
          { $ifNull: ["$pricing.taxAmount", 0] },
          { $ifNull: ["$pricing.tax", 0] },
        ],
      },
    },
  },
}, {
  $sort: { "_id.period": 1, "_id.currency": 1 },
}];

export const buildCoreBookingPaymentFilter = (filters, dimensionBookingIds = null) => {
  const filter = buildReportPaymentFilter(filters, dimensionBookingIds);
  // purpose was introduced after some valid booking transactions existed.
  // Missing/null/empty purpose therefore remains a compatibility alias for a
  // booking payment; it is never an alias for a top-up or withdrawal.
  filter.$and = [
    ...(filter.$and || []),
    {
      $or: [
        { purpose: PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT },
        { purpose: { $exists: false } },
        { purpose: null },
        { purpose: "" },
      ],
    },
  ];
  // ADVANCE_BALANCE is an internal settlement method. It is never external
  // collection even where it settles an otherwise valid CREDIT debt.
  if (filters.paymentMethod === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
    filter.methodCode = "__NO_EXTERNAL_CASH_FLOW__";
  } else if (!filters.paymentMethod) {
    filter.methodCode = { $ne: PAYMENT_METHOD_CODES.ADVANCE_BALANCE };
  }
  return filter;
};

export const buildCoreExternalCashFlowFilter = (filters, dimensionBookingIds = null) => {
  const filter = buildFinancialTransactionFilter(filters, dimensionBookingIds);
  filter.$and = [
    ...(filter.$and || []),
    {
      $or: [
        { purpose: PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT },
        { purpose: PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP },
        { purpose: { $exists: false } },
        { purpose: null },
        { purpose: "" },
      ],
    },
  ];
  if (filters.paymentMethod === PAYMENT_METHOD_CODES.ADVANCE_BALANCE) {
    filter.methodCode = "__NO_EXTERNAL_CASH_FLOW__";
  } else if (!filters.paymentMethod) {
    filter.methodCode = { $ne: PAYMENT_METHOD_CODES.ADVANCE_BALANCE };
  }
  return filter;
};

export const buildCashFlowAnalyticsTimeSeriesAggregation = (
  filter,
  { granularity = ANALYTICS_GRANULARITIES.DAILY, dateFrom = null, dateTo = null } = {},
) => [{
  $match: filter,
}, {
  $set: { _analyticsEvents: { $ifNull: ["$financialEvents", []] } },
}, {
  $set: {
    _analyticsOperationKeys: {
      $map: { input: "$_analyticsEvents", as: "event", in: "$$event.operationKey" },
    },
    _analyticsGrossCaptured: {
      $sum: {
        $map: {
          input: "$_analyticsEvents",
          as: "event",
          in: { $cond: [{ $eq: ["$$event.type", FINANCIAL_EVENT_TYPES.CAPTURE] }, "$$event.amount", 0] },
        },
      },
    },
    _analyticsConfirmedRefunded: {
      $sum: {
        $map: {
          input: "$_analyticsEvents",
          as: "event",
          in: { $cond: [{ $eq: ["$$event.type", FINANCIAL_EVENT_TYPES.REFUND] }, "$$event.amount", 0] },
        },
      },
    },
  },
}, {
  // Keep aggregate-only execution while applying the ledger invariants that
  // matter to confirmed money: no duplicate operation key, no cross-currency
  // event, no over-capture and no refund above captured value.
  $match: {
    $expr: {
      $and: [
        { $eq: [{ $size: "$_analyticsOperationKeys" }, { $size: { $setUnion: ["$_analyticsOperationKeys", []] } }] },
        { $lte: ["$_analyticsGrossCaptured", "$amount"] },
        { $lte: ["$_analyticsConfirmedRefunded", "$_analyticsGrossCaptured"] },
        {
          $eq: [{
            $size: {
              $filter: {
                input: "$_analyticsEvents",
                as: "event",
                cond: { $ne: ["$$event.currency", "$currency"] },
              },
            },
          }, 0],
        },
      ],
    },
  },
}, {
  $unwind: "$financialEvents",
}, {
  $match: {
    "financialEvents.type": { $in: [FINANCIAL_EVENT_TYPES.CAPTURE, FINANCIAL_EVENT_TYPES.REFUND] },
    ...(dateFrom || dateTo ? {
      "financialEvents.occurredAt": {
        ...(dateFrom ? { $gte: dateFrom } : {}),
        ...(dateTo ? { $lte: dateTo } : {}),
      },
    } : {}),
  },
}, {
  // Storage validation already constrains the event schema. These checks make
  // legacy malformed events unavailable to Analytics rather than counting
  // them as confirmed money.
  $match: {
    $expr: {
      $and: [
        { $eq: ["$financialEvents.currency", "$currency"] },
        { $gt: ["$financialEvents.amount", 0] },
        { $ne: ["$financialEvents.occurredAt", null] },
      ],
    },
  },
}, {
  $group: {
    _id: {
      period: { $dateToString: { format: analyticsDateFormat(granularity), date: "$financialEvents.occurredAt", timezone: "UTC" } },
      currency: "$financialEvents.currency",
      purpose: { $ifNull: ["$purpose", PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT] },
      methodCode: { $ifNull: ["$methodCode", "UNSPECIFIED"] },
      providerCode: { $ifNull: ["$providerCode", "NONE"] },
    },
    grossCaptured: {
      $sum: { $cond: [{ $eq: ["$financialEvents.type", FINANCIAL_EVENT_TYPES.CAPTURE] }, "$financialEvents.amount", 0] },
    },
    confirmedRefunded: {
      $sum: { $cond: [{ $eq: ["$financialEvents.type", FINANCIAL_EVENT_TYPES.REFUND] }, "$financialEvents.amount", 0] },
    },
  },
}, {
  $sort: { "_id.period": 1, "_id.currency": 1, "_id.methodCode": 1, "_id.providerCode": 1 },
}];

const finalizeCashRows = (rows) => rows.map((row) => ({
  currency: row.currency,
  grossCaptured: money(row.grossCaptured),
  confirmedRefunded: money(row.confirmedRefunded),
  netCollected: money(asNumber(row.grossCaptured) - asNumber(row.confirmedRefunded)),
})).sort((left, right) => left.currency.localeCompare(right.currency));

export const buildCashFlowAnalyticsContract = ({ rows = [] } = {}) => {
  const totals = new Map();
  const byMethod = new Map();
  const byProvider = new Map();
  const byPurpose = new Map();
  const timeSeries = new Map();
  const add = (groups, key, currency, captured, refunded) => {
    const group = groups.get(key) || new Map();
    const current = group.get(currency) || { currency, grossCaptured: 0, confirmedRefunded: 0 };
    current.grossCaptured = money(current.grossCaptured + asNumber(captured));
    current.confirmedRefunded = money(current.confirmedRefunded + asNumber(refunded));
    group.set(currency, current);
    groups.set(key, group);
  };
  const addTotals = (currency, captured, refunded) => {
    const current = totals.get(currency) || { currency, grossCaptured: 0, confirmedRefunded: 0 };
    current.grossCaptured = money(current.grossCaptured + asNumber(captured));
    current.confirmedRefunded = money(current.confirmedRefunded + asNumber(refunded));
    totals.set(currency, current);
  };
  rows.forEach((row) => {
    const currency = normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY);
    const period = String(row?._id?.period || "");
    const methodCode = String(row?._id?.methodCode || "UNSPECIFIED");
    const providerCode = String(row?._id?.providerCode || "NONE");
    const purpose = String(row?._id?.purpose || PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT);
    const captured = asNumber(row.grossCaptured);
    const refunded = asNumber(row.confirmedRefunded);
    addTotals(currency, captured, refunded);
    add(byMethod, methodCode, currency, captured, refunded);
    add(byProvider, providerCode, currency, captured, refunded);
    add(byPurpose, purpose, currency, captured, refunded);
    if (period) add(timeSeries, period, currency, captured, refunded);
  });
  const breakdown = (groups, field) => [...groups.entries()].map(([code, amounts]) => ({
    [field]: code,
    amounts: finalizeCashRows([...amounts.values()]),
  })).sort((left, right) => String(left[field]).localeCompare(String(right[field])));
  return {
    totals: finalizeCashRows([...totals.values()]),
    byMethod: breakdown(byMethod, "methodCode"),
    byProvider: breakdown(byProvider, "providerCode"),
    byPurpose: breakdown(byPurpose, "purpose"),
    timeSeries: breakdown(timeSeries, "period"),
  };
};

export const buildBookingAnalyticsContract = ({
  bookings = {},
  financialMetrics = {},
  timeSeries = [],
} = {}) => ({
  total: bookings.total || 0,
  byStatus: bookings.byStatus || {},
  byPaymentStatus: bookings.byPaymentStatus || {},
  travelers: bookings.travelers || { total: 0 },
  bookingValue: financialMetrics.bookingValue || [],
  paidBalance: financialMetrics.paidBalance || [],
  outstandingBalance: financialMetrics.outstandingBalance || [],
  taxAmount: currencyRows((timeSeries || []).reduce((amounts, row) => {
    addCurrencyAmount(
      amounts,
      normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY),
      row.taxAmount,
    );
    return amounts;
  }, createCurrencyMap())),
  timeSeries: (timeSeries || []).map((row) => ({
    period: row?._id?.period || "",
    currency: normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY),
    bookingsCount: row.bookingsCount || 0,
    confirmedBookingsCount: row.confirmedBookingsCount || 0,
    travelersCount: row.travelersCount || 0,
    bookingValue: money(row.bookingValue),
    confirmedSales: money(row.confirmedSales),
    taxAmount: money(row.taxAmount),
  })),
});

export const buildAdvanceBalanceAnalytics = ({ accounts = [], ledger = [], timeSeries = [] } = {}) => {
  const current = new Map();
  accounts.forEach((row) => {
    const currency = normalizeCurrency(row._id, DEFAULT_CURRENCY);
    current.set(currency, {
      currency,
      accountsCount: row.accountsCount || 0,
      availableAmount: money(row.availableAmount),
      reservedAmount: money(row.reservedAmount),
    });
  });
  const flow = new Map();
  ledger.forEach((row) => {
    const currency = normalizeCurrency(row._id?.currency, DEFAULT_CURRENCY);
    const entryType = String(row._id?.entryType || "UNKNOWN");
    const direction = String(row._id?.direction || "UNKNOWN");
    const key = `${currency}:${entryType}:${direction}`;
    flow.set(key, { currency, entryType, direction, movementsCount: row.movementsCount || 0, amount: money(row.amount) });
  });
  const amountsFor = (entryType, direction = null) => currencyRows([...flow.values()]
    .filter((row) => row.entryType === entryType && (!direction || row.direction === direction))
    .reduce((amounts, row) => {
      addCurrencyAmount(amounts, row.currency, row.amount);
      return amounts;
    }, createCurrencyMap()));
  return {
    currentBalances: [...current.values()].sort((left, right) => left.currency.localeCompare(right.currency)),
    ledgerMovements: [...flow.values()].sort((left, right) =>
      `${left.currency}:${left.entryType}:${left.direction}`.localeCompare(`${right.currency}:${right.entryType}:${right.direction}`)),
    topUps: amountsFor(ADVANCE_BALANCE_ENTRY_TYPES.TOP_UP, "CREDIT"),
    bookingUsage: amountsFor(ADVANCE_BALANCE_ENTRY_TYPES.BOOKING_DEBIT, "DEBIT"),
    creditCollections: amountsFor(ADVANCE_BALANCE_ENTRY_TYPES.CREDIT_COLLECTION_DEBIT, "DEBIT"),
    cancellationRefunds: amountsFor(ADVANCE_BALANCE_ENTRY_TYPES.CANCELLATION_REFUND, "CREDIT"),
    externalRefunds: amountsFor(ADVANCE_BALANCE_ENTRY_TYPES.EXTERNAL_REFUND_DEBIT, "DEBIT"),
    timeSeries: (timeSeries || []).map((row) => ({
      period: row?._id?.period || "",
      currency: normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY),
      entryType: String(row?._id?.entryType || "UNKNOWN"),
      direction: String(row?._id?.direction || "UNKNOWN"),
      movementsCount: row.movementsCount || 0,
      amount: money(row.amount),
    })),
  };
};

export const buildProductAnalyticsAggregation = (filter) => [{
  $match: filter,
}, { $unwind: "$pricing.lines" }, {
  $match: { "pricing.lines.sourceId": { $nin: [null, ""] }, "pricing.lines.sourceType": { $nin: [null, ""] } },
}, {
  $group: {
    _id: {
      sourceType: "$pricing.lines.sourceType",
      sourceId: "$pricing.lines.sourceId",
      currency: { $ifNull: ["$pricing.lines.currency", "$pricing.currency"] },
    },
    bookingIds: { $addToSet: "$_id" },
    units: { $sum: { $ifNull: ["$pricing.lines.quantity", 1] } },
    travelers: { $sum: { $ifNull: ["$totalPilgrims", { $size: { $ifNull: ["$pilgrims", []] } }] } },
    salesValue: { $sum: { $ifNull: ["$pricing.lines.total", 0] } },
    missingValueCount: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$pricing.lines.total", null] }, null] }, 1, 0] } },
  },
}, {
  $project: {
    _id: 0,
    sourceType: "$_id.sourceType",
    sourceId: "$_id.sourceId",
    currency: { $ifNull: ["$_id.currency", DEFAULT_CURRENCY] },
    bookingsCount: { $size: "$bookingIds" },
    units: 1,
    travelers: 1,
    salesValue: 1,
    missingValueCount: 1,
  },
}, { $sort: { salesValue: -1, units: -1 } }, { $limit: 100 }];

export const buildSalesAttributionBookingAnalyticsAggregation = (filter) => [{
  $match: filter,
}, {
  $group: {
    _id: {
      channel: { $ifNull: ["$salesAttribution.channel", "UNATTRIBUTED"] },
      salesAgentUserId: "$salesAttribution.salesAgent.userId",
      salesAgentDisplayName: { $ifNull: ["$salesAttribution.salesAgent.displayName", ""] },
      salesAgentEmail: { $ifNull: ["$salesAttribution.salesAgent.email", ""] },
      currency: { $ifNull: ["$pricing.currency", DEFAULT_CURRENCY] },
    },
    bookingsCount: { $sum: 1 },
    bookingValue: { $sum: { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] } },
    confirmedBookingsCount: { $sum: { $cond: [{ $in: ["$bookingStatus", [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED]] }, 1, 0] } },
    confirmedSales: { $sum: { $cond: [{ $in: ["$bookingStatus", [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED]] }, { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] }, 0] } },
    cancelledBookingsCount: { $sum: { $cond: [{ $eq: ["$bookingStatus", BOOKING_STATUS.CANCELLED] }, 1, 0] } },
    cancelledBookingValue: { $sum: { $cond: [{ $eq: ["$bookingStatus", BOOKING_STATUS.CANCELLED] }, { $ifNull: ["$pricing.total", { $ifNull: ["$pricing.totalPrice", 0] }] }, 0] } },
  },
}, { $sort: { "_id.currency": 1, bookingValue: -1, bookingsCount: -1 } }];

export const buildSalesAttributionCashAnalyticsAggregation = (
  filter,
  { dateFrom = null, dateTo = null } = {},
) => [{
  $match: filter,
}, {
  $lookup: {
    from: Booking.collection.name,
    localField: "booking",
    foreignField: "_id",
    as: "attributedBooking",
  },
}, {
  $unwind: { path: "$attributedBooking", preserveNullAndEmptyArrays: true },
}, { $unwind: "$financialEvents" }, {
  $match: {
    "financialEvents.type": { $in: [FINANCIAL_EVENT_TYPES.CAPTURE, FINANCIAL_EVENT_TYPES.REFUND] },
    ...(dateFrom || dateTo ? { "financialEvents.occurredAt": {
      ...(dateFrom ? { $gte: dateFrom } : {}),
      ...(dateTo ? { $lte: dateTo } : {}),
    } } : {}),
  },
}, {
  $match: {
    $expr: {
      $and: [
        { $eq: ["$financialEvents.currency", "$currency"] },
        { $gt: ["$financialEvents.amount", 0] },
        { $ne: ["$financialEvents.occurredAt", null] },
      ],
    },
  },
}, {
  $group: {
    _id: {
      channel: { $ifNull: ["$attributedBooking.salesAttribution.channel", "UNATTRIBUTED"] },
      salesAgentUserId: "$attributedBooking.salesAttribution.salesAgent.userId",
      salesAgentDisplayName: { $ifNull: ["$attributedBooking.salesAttribution.salesAgent.displayName", ""] },
      salesAgentEmail: { $ifNull: ["$attributedBooking.salesAttribution.salesAgent.email", ""] },
      currency: "$financialEvents.currency",
    },
    grossCaptured: { $sum: { $cond: [{ $eq: ["$financialEvents.type", FINANCIAL_EVENT_TYPES.CAPTURE] }, "$financialEvents.amount", 0] } },
    confirmedRefunded: { $sum: { $cond: [{ $eq: ["$financialEvents.type", FINANCIAL_EVENT_TYPES.REFUND] }, "$financialEvents.amount", 0] } },
  },
}, { $sort: { "_id.currency": 1, grossCaptured: -1, confirmedRefunded: -1 } }];

const salesAgentFromAnalyticsRow = (row = {}) => {
  const agentId = row?._id?.salesAgentUserId;
  return agentId ? {
    userId: String(agentId),
    displayName: row?._id?.salesAgentDisplayName || "",
    email: row?._id?.salesAgentEmail || "",
  } : null;
};

const analyticsSalesChannel = (value) => Object.values(SALES_CHANNELS).includes(value)
  ? value
  : "UNATTRIBUTED";

const summarizeSalesAttributionRows = (rows, fields) => {
  const grouped = new Map();
  rows.forEach((row) => {
    const channel = String(row.channel || "UNATTRIBUTED");
    const key = `${channel}:${row.currency}`;
    const current = grouped.get(key) || { channel, currency: row.currency };
    fields.forEach((field) => { current[field] = money((current[field] || 0) + asNumber(row[field])); });
    grouped.set(key, current);
  });
  return [...grouped.values()].sort((left, right) => `${left.channel}:${left.currency}`.localeCompare(`${right.channel}:${right.currency}`));
};

export const buildSalesAttributionAnalytics = ({ bookingRows = [], cashRows = [] } = {}) => {
  const bookings = bookingRows.map((row) => ({
    channel: analyticsSalesChannel(String(row?._id?.channel || "")),
    salesAgent: salesAgentFromAnalyticsRow(row),
    currency: normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY),
    bookingsCount: row.bookingsCount || 0,
    bookingValue: money(row.bookingValue),
    confirmedBookingsCount: row.confirmedBookingsCount || 0,
    confirmedSales: money(row.confirmedSales),
    cancelledBookingsCount: row.cancelledBookingsCount || 0,
    cancelledBookingValue: money(row.cancelledBookingValue),
  }));
  const cashFlow = cashRows.map((row) => ({
    channel: analyticsSalesChannel(String(row?._id?.channel || "")),
    salesAgent: salesAgentFromAnalyticsRow(row),
    currency: normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY),
    grossCaptured: money(row.grossCaptured),
    confirmedRefunded: money(row.confirmedRefunded),
    netCollected: money(asNumber(row.grossCaptured) - asNumber(row.confirmedRefunded)),
  }));
  const attributed = (rows) => rows.filter((row) => row.channel !== "UNATTRIBUTED");
  const unattributed = (rows) => rows.filter((row) => row.channel === "UNATTRIBUTED");
  return {
    bookings: {
      byChannel: summarizeSalesAttributionRows(bookings, ["bookingsCount", "bookingValue", "confirmedBookingsCount", "confirmedSales", "cancelledBookingsCount", "cancelledBookingValue"]),
      byAgent: attributed(bookings).filter((row) => row.salesAgent)
        .sort((left, right) => right.bookingValue - left.bookingValue || right.bookingsCount - left.bookingsCount),
      unattributed: unattributed(bookings),
    },
    cashFlow: {
      byChannel: summarizeSalesAttributionRows(cashFlow, ["grossCaptured", "confirmedRefunded", "netCollected"]),
      byAgent: attributed(cashFlow).filter((row) => row.salesAgent)
        .sort((left, right) => right.netCollected - left.netCollected || right.grossCaptured - left.grossCaptured),
      unattributed: unattributed(cashFlow),
    },
  };
};

export const buildPartyAnalyticsAggregation = () => [{
  $group: {
    _id: {
      accountType: { $ifNull: ["$commercialProfile.accountType", COMMERCIAL_ACCOUNT_TYPES.CUSTOMER] },
      isActive: "$isActive",
      agentApprovalStatus: { $ifNull: ["$commercialProfile.agentApprovalStatus", "NOT_APPLICABLE"] },
    },
    count: { $sum: 1 },
    creditEnabled: { $sum: { $cond: [{ $eq: ["$creditAccount.enabled", true] }, 1, 0] } },
  },
}];

export const buildCustomerBookingAnalyticsAggregation = (filter, ranking = "VALUE") => [{
  $match: { ...filter, user: { $ne: null } },
}, {
  $group: {
    _id: { user: "$user", currency: { $ifNull: ["$pricing.currency", DEFAULT_CURRENCY] } },
    bookingsCount: { $sum: 1 },
    bookingValue: { $sum: { $ifNull: ["$pricing.total", 0] } },
  },
}, {
  $lookup: {
    from: User.collection.name,
    localField: "_id.user",
    foreignField: "_id",
    as: "party",
  },
}, { $unwind: "$party" }, {
  // Legacy records without commercialProfile are customers; agents are deliberately excluded.
  $match: { "party.commercialProfile.accountType": { $ne: COMMERCIAL_ACCOUNT_TYPES.AGENT } },
}, {
  $project: {
    _id: 0,
    customerId: "$_id.user",
    currency: "$_id.currency",
    bookingsCount: 1,
    bookingValue: 1,
  },
}, { $sort: ranking === "BOOKINGS"
  ? { bookingsCount: -1, bookingValue: -1 }
  : { bookingValue: -1, bookingsCount: -1 } }, { $limit: 100 }];

export const buildNewCustomerAnalyticsAggregation = ({ dateFrom, dateTo } = {}) => [{
  $match: {
    ...(dateFrom || dateTo ? { createdAt: {
      ...(dateFrom ? { $gte: dateFrom } : {}),
      ...(dateTo ? { $lte: dateTo } : {}),
    } } : {}),
    "commercialProfile.accountType": { $ne: COMMERCIAL_ACCOUNT_TYPES.AGENT },
  },
}, { $count: "count" }];

const aggregateTimeSeriesMoney = (rows = [], field) => {
  const amounts = createCurrencyMap();
  rows.forEach((row) => addCurrencyAmount(
    amounts,
    normalizeCurrency(row?._id?.currency, DEFAULT_CURRENCY),
    row?.[field],
  ));
  return currencyRows(amounts);
};

const buildCurrencyComparison = (currentRows = [], previousRows = []) => {
  const current = new Map(currentRows.map((row) => [row.currency, asNumber(row.amount)]));
  const previous = new Map(previousRows.map((row) => [row.currency, asNumber(row.amount)]));
  return [...new Set([...current.keys(), ...previous.keys()])]
    .sort((left, right) => left.localeCompare(right))
    .map((currency) => {
      const currentAmount = money(current.get(currency) || 0);
      const previousAmount = money(previous.get(currency) || 0);
      const difference = money(currentAmount - previousAmount);
      return {
        currency,
        current: currentAmount,
        previous: previousAmount,
        difference,
        percentChange: previousAmount === 0 ? null : money((difference / previousAmount) * 100),
      };
    });
};

const countsFromAggregation = (rows, keys) => ({
  ...Object.fromEntries(keys.map((key) => [key, 0])),
  ...Object.fromEntries((rows || []).map((row) => [String(row._id || "").toLowerCase(), row.count])),
});

const groupsFromAggregation = (rows = []) => rows.map((row) => ({
  code: row._id,
  transactionsCount: row.transactionsCount,
  totalAmount: money(row.totalAmount),
  settledAmount: money(row.settledAmount),
}));

const bookingMetricsFromAggregation = (rows = []) => ({
  bookingValue: rows.map((row) => ({
    currency: normalizeCurrency(row._id, DEFAULT_CURRENCY),
    amount: money(row.bookingValue),
  })),
  paidBalance: rows.map((row) => ({
    currency: normalizeCurrency(row._id, DEFAULT_CURRENCY),
    amount: money(row.paidBalance),
  })),
  outstandingBalance: rows.map((row) => ({
    currency: normalizeCurrency(row._id, DEFAULT_CURRENCY),
    amount: money(row.outstandingBalance),
  })),
});

const reportsFromAggregations = ({
  bookingAggregation = {},
  paymentAggregation = {},
  financialTransactions = [],
  financialAuditLogs = [],
  filters = {},
}) => {
  const bookingSummary = bookingAggregation.summary?.[0] || {};
  const paymentSummary = paymentAggregation.summary?.[0] || {};
  const paymentStatusesByBooking = new Map(
    (bookingAggregation.attentionRows || []).map((row) => [
      String(row._id),
      row.payments || [],
    ]),
  );
  const attentionRequired = (bookingAggregation.attentionRows || []).reduce(
    (count, row) => count + Number(deriveAttentionRequired({
      booking: row,
      payments: paymentStatusesByBooking.get(String(row._id)) || [],
    })),
    0,
  );
  const byStatus = countsFromAggregation(bookingAggregation.byStatus, BOOKING_STATUS_LIST);
  const byPaymentStatus = countsFromAggregation(
    bookingAggregation.byPaymentStatus,
    PAYMENT_STATUS_LIST,
  );
  const bookings = {
    total: bookingSummary.total || 0,
    byStatus,
    byPaymentStatus,
    confirmed: byStatus[BOOKING_STATUS.CONFIRMED] || 0,
    pending: byStatus[BOOKING_STATUS.PENDING] || 0,
    cancelled: byStatus[BOOKING_STATUS.CANCELLED] || 0,
    travelers: { total: bookingSummary.travelersTotal || 0 },
    attentionRequired,
    ...buildOperationalMetrics(bookingAggregation.operationalRows || []),
  };
  const bookingMetrics = bookingMetricsFromAggregation(bookingAggregation.bookingMetrics || []);
  const financialReporting = buildFinancialReportingContract({
    payments: financialTransactions,
    auditLogs: financialAuditLogs,
    filters,
  });
  const methodMetadata = new Map(groupsFromAggregation(paymentAggregation.byMethod)
    .map((group) => [group.code, group]));
  const providerMetadata = new Map(groupsFromAggregation(paymentAggregation.byProvider)
    .map((group) => [group.code, group]));
  const withLegacyBreakdownFields = (groups, metadata) => groups.map((group) => ({
    ...group,
    transactionsCount: metadata.get(group.code)?.transactionsCount || 0,
    totalAmount: null,
    settledAmount: compatibleScalar(group.netCollected),
  }));
  const payments = {
    bookingMetrics,
    cashFlowMetrics: financialReporting.cashFlowMetrics,
    dataQuality: financialReporting.dataQuality,
    totalBookingValue: compatibleScalar(bookingMetrics.bookingValue),
    paidAmount: compatibleScalar(bookingMetrics.paidBalance),
    remainingAmount: compatibleScalar(bookingMetrics.outstandingBalance),
    transactions: {
      total: paymentSummary.total || 0,
      successful: paymentSummary.successful || 0,
      failed: paymentSummary.failed || 0,
      pending: paymentSummary.pending || 0,
      refunded: paymentSummary.refunded || 0,
      legacyPaid: paymentSummary.legacyPaid || 0,
    },
    byMethod: withLegacyBreakdownFields(
      financialReporting.cashFlowMetrics.byMethod,
      methodMetadata,
    ),
    byProvider: withLegacyBreakdownFields(
      financialReporting.cashFlowMetrics.byProvider,
      providerMetadata,
    ),
    bankTransfers: {
      pendingVerification: paymentSummary.bankPendingVerification || 0,
      pendingReview: paymentSummary.bankPendingReview || 0,
    },
    paidPendingBooking: paymentSummary.paidPendingBooking || 0,
  };
  const programs = (bookingAggregation.programs || []).map((row) => {
    const bookingValue = (row.financials || []).map((item) => ({
      currency: normalizeCurrency(item.currency, DEFAULT_CURRENCY),
      amount: money(item.bookingValue),
    })).sort((left, right) => left.currency.localeCompare(right.currency));
    const paidBalance = (row.financials || []).map((item) => ({
      currency: normalizeCurrency(item.currency, DEFAULT_CURRENCY),
      amount: money(item.paidBalance),
    })).sort((left, right) => left.currency.localeCompare(right.currency));
    return {
      programId: row._id,
      programNameAr: row.programNameAr || "",
      programNameEn: row.programNameEn || "",
      bookingsCount: row.bookingsCount || 0,
      travelersCount: row.travelersCount || 0,
      bookingValue,
      paidBalance,
      grossBookingValue: compatibleScalar(bookingValue),
      paidAmount: compatibleScalar(paidBalance),
    };
  });
  return { bookings, payments, programs };
};

const defaultRepository = {
  aggregateBookings: async (filter, options) =>
    (await Booking.aggregate(buildBookingReportAggregation(filter, options)))[0] || {},
  aggregatePayments: async (filter) =>
    (await PaymentTransaction.aggregate(buildPaymentReportAggregation(filter)))[0] || {},
  aggregateFinancialTransactions: (filter) =>
    PaymentTransaction.aggregate(buildFinancialTransactionAggregation(filter)),
  aggregateBookingAnalyticsTimeSeries: (filter, options) =>
    Booking.aggregate(buildBookingAnalyticsTimeSeriesAggregation(filter, options)),
  aggregateCashFlowAnalyticsTimeSeries: (filter, options) =>
    PaymentTransaction.aggregate(buildCashFlowAnalyticsTimeSeriesAggregation(filter, options)),
  aggregateAdvanceBalanceAccounts: (currency = "") => AdvanceBalanceAccount.aggregate([
    ...(currency ? [{ $match: { currency } }] : []),
    { $group: { _id: "$currency", accountsCount: { $sum: 1 }, availableAmount: { $sum: "$availableAmount" }, reservedAmount: { $sum: "$reservedAmount" } } },
  ]),
  aggregateAdvanceBalanceLedger: (filters) => AdvanceBalanceLedger.aggregate([
    { $match: {
      ...(filters.currency ? { currency: filters.currency } : {}),
      ...(filters.dateFrom || filters.dateTo ? { createdAt: {
        ...(filters.dateFrom ? { $gte: filters.dateFrom } : {}),
        ...(filters.dateTo ? { $lte: filters.dateTo } : {}),
      } } : {}),
    } },
    { $group: { _id: { currency: "$currency", entryType: "$entryType", direction: "$direction" }, movementsCount: { $sum: 1 }, amount: { $sum: "$amount" } } },
  ]),
  aggregateAdvanceBalanceLedgerTimeSeries: (filters) => AdvanceBalanceLedger.aggregate([
    { $match: {
      ...(filters.currency ? { currency: filters.currency } : {}),
      createdAt: { $gte: filters.dateFrom, $lte: filters.dateTo },
    } },
    { $group: {
      _id: {
        period: { $dateToString: { format: analyticsDateFormat(filters.granularity), date: "$createdAt", timezone: "UTC" } },
        currency: "$currency",
        entryType: "$entryType",
        direction: "$direction",
      },
      movementsCount: { $sum: 1 },
      amount: { $sum: "$amount" },
    } },
    { $sort: { "_id.period": 1, "_id.currency": 1, "_id.entryType": 1, "_id.direction": 1 } },
  ]),
  aggregateProductsAnalytics: (filter) => Booking.aggregate(buildProductAnalyticsAggregation(filter)),
  aggregateSalesAttributionBookings: (filter) =>
    Booking.aggregate(buildSalesAttributionBookingAnalyticsAggregation(filter)),
  aggregateSalesAttributionCash: (filter, options) =>
    PaymentTransaction.aggregate(buildSalesAttributionCashAnalyticsAggregation(filter, options)),
  aggregatePartiesAnalytics: () => User.aggregate(buildPartyAnalyticsAggregation()),
  aggregateCustomerBookingsAnalytics: (filter, ranking) =>
    Booking.aggregate(buildCustomerBookingAnalyticsAggregation(filter, ranking)),
  aggregateNewCustomersAnalytics: (filters) => User.aggregate(buildNewCustomerAnalyticsAggregation(filters)),
  getCreditDebtMonitoring: () => listCreditDebtMonitoringService({ page: 1, limit: 1 }),
  getFinancialAuditLogs: (transactionIds) => transactionIds.length
    ? AuditLog.find({
      entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: { $in: transactionIds },
    })
      .select("_id action entity entityId after metadata createdAt")
      .lean()
    : [],
  findBookingIds: (filter) => Booking.distinct("_id", filter),
  findBookingIdsByPaymentMethod: (methodCode) => PaymentTransaction.distinct("booking", {
    methodCode,
    booking: { $ne: null },
    isDeleted: false,
  }),
  getBookings: (filter) => Booking.find(filter)
    .select("bookingStatus paymentStatus paymentMethod pricing paidAmount remainingAmount totalPilgrims pilgrims program bookingContext serviceType bookingItems data fulfillment createdAt")
    .lean(),
  getPayments: (filter) => PaymentTransaction.find(filter)
    .select("booking methodCode providerCode amount currency status createdAt")
    .lean(),
  getFinancialTransactions: (filter) => PaymentTransaction.find(filter)
    .select("booking methodCode providerCode amount currency status createdAt +events +financialEvents +financialOperation")
    .lean(),
  getPaymentStatusesForBookings: (bookingIds) => bookingIds.length
    ? PaymentTransaction.find({ booking: { $in: bookingIds }, isDeleted: false })
      .select("booking status")
      .lean()
    : [],
};

export const createReportServiceLayer = (repository = {}) => {
  const repo = { ...defaultRepository, ...repository };

  const loadAggregatedReports = async (
    rawFilters = {},
    { includePayments = true, includeAttention = true } = {},
  ) => {
    const filters = normalizeReportFilters(rawFilters);
    const paymentMethodBookingIds = filters.paymentMethod
      ? await repo.findBookingIdsByPaymentMethod(filters.paymentMethod)
      : [];
    const bookingFilter = buildReportBookingFilter(filters, paymentMethodBookingIds);
    const hasBookingDimensionFilter = Boolean(
      filters.bookingStatus || filters.paymentStatus || filters.programId ||
      filters.bookingSource || filters.serviceType || filters.fulfillmentStatus || filters.salesAgentId || filters.salesChannel,
    );
    const dimensionBookingIds = includePayments && hasBookingDimensionFilter
      ? await repo.findBookingIds(bookingFilter)
      : null;
    const financialFilter = includePayments
      ? buildFinancialTransactionFilter(filters, dimensionBookingIds)
      : null;
    const [bookingAggregation, paymentAggregation, financialTransactions] = await Promise.all([
      repo.aggregateBookings(bookingFilter, { includeAttention }),
      includePayments
        ? repo.aggregatePayments(buildReportPaymentFilter(
          filters,
          dimensionBookingIds,
        ))
        : {},
      includePayments
        ? (repository.aggregateBookings && !repository.aggregateFinancialTransactions
          ? []
          : repo.aggregateFinancialTransactions(financialFilter))
        : [],
    ]);
    const financialAuditLogs = includePayments &&
      (!repository.aggregateBookings || repository.getFinancialAuditLogs)
      ? await repo.getFinancialAuditLogs(financialTransactions.map(({ _id }) => _id))
      : [];
    return reportsFromAggregations({
      bookingAggregation,
      paymentAggregation,
      financialTransactions,
      financialAuditLogs,
      filters,
    });
  };

  const loadReportContext = async (
    rawFilters = {},
    { includePayments = true, includeAttention = true } = {},
  ) => {
    const filters = normalizeReportFilters(rawFilters);
    const paymentMethodBookingIds = filters.paymentMethod
      ? await repo.findBookingIdsByPaymentMethod(filters.paymentMethod)
      : [];
    const bookingFilter = buildReportBookingFilter(filters, paymentMethodBookingIds);
    const bookings = await repo.getBookings(bookingFilter);
    const bookingIds = bookings.map((booking) => id(booking)).filter(Boolean);
    const hasBookingDimensionFilter = Boolean(
      filters.bookingStatus || filters.paymentStatus || filters.programId ||
      filters.bookingSource || filters.serviceType || filters.fulfillmentStatus,
    );
    const paymentFilter = includePayments
      ? buildReportPaymentFilter(filters, hasBookingDimensionFilter ? bookingIds : null)
      : null;
    const financialFilter = includePayments
      ? buildFinancialTransactionFilter(filters, hasBookingDimensionFilter ? bookingIds : null)
      : null;
    const [payments, financialTransactions, attentionPayments] = await Promise.all([
      includePayments ? repo.getPayments(paymentFilter) : [],
      includePayments
        ? (repository.getFinancialTransactions
          ? repo.getFinancialTransactions(financialFilter)
          : repo.getPayments(financialFilter))
        : [],
      includeAttention ? repo.getPaymentStatusesForBookings(bookingIds) : [],
    ]);
    const financialAuditLogs = includePayments &&
      (!repository.getBookings || repository.getFinancialAuditLogs)
      ? await repo.getFinancialAuditLogs(financialTransactions.map(({ _id }) => _id))
      : [];
    const paymentStatusesByBooking = new Map();
    for (const payment of attentionPayments) {
      const key = String(id(payment.booking));
      paymentStatusesByBooking.set(key, [
        ...(paymentStatusesByBooking.get(key) || []),
        { status: payment.status },
      ]);
    }
    return {
      filters,
      bookings,
      payments: financialTransactions,
      operationalPayments: payments,
      auditLogs: financialAuditLogs,
      paymentStatusesByBooking,
    };
  };

  const getBookingsReportService = async (filters) => {
    if (typeof repo.aggregateBookings === "function" && !repository.getBookings) {
      return (await loadAggregatedReports(filters, {
        includePayments: false,
        includeAttention: true,
      })).bookings;
    }
    const context = await loadReportContext(filters, {
      includePayments: false,
      includeAttention: true,
    });
    return buildBookingReport(context);
  };

  const getPaymentsReportService = async (filters) => {
    if (typeof repo.aggregateBookings === "function" && !repository.getBookings) {
      return (await loadAggregatedReports(filters, {
        includePayments: true,
        includeAttention: false,
      })).payments;
    }
    const context = await loadReportContext(filters, {
      includePayments: true,
      includeAttention: false,
    });
    return buildPaymentReport(context);
  };

  const getProgramsReportService = async (filters) => {
    if (typeof repo.aggregateBookings === "function" && !repository.getBookings) {
      return (await loadAggregatedReports(filters, {
        includePayments: false,
        includeAttention: false,
      })).programs;
    }
    const context = await loadReportContext(filters, {
      includePayments: false,
      includeAttention: false,
    });
    return buildProgramReport(context);
  };

  const getSalesAttributionDetailsService = async (rawFilters = {}) => {
    // Use the same bounded default period as SALES_ATTRIBUTION analytics so a
    // drill-down never silently expands a chart's scope to all history.
    const filters = normalizeCoreAnalyticsFilters(rawFilters, { now: repository.now || new Date() });
    const pagination = buildPagination(rawFilters);
    const bookingFilter = buildReportBookingFilter(filters);
    const [total, bookings] = await Promise.all([
      Booking.countDocuments(bookingFilter),
      Booking.find(bookingFilter)
        .select("bookingNumber bookingStatus paymentStatus pricing.total pricing.totalPrice pricing.currency salesAttribution customer.name customer.email createdAt")
        .sort({ createdAt: -1, _id: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
    ]);
    const bookingIds = bookings.map((booking) => booking._id);
    const transactionFilter = {
      booking: { $in: bookingIds },
      isDeleted: false,
      methodCode: { $nin: [PAYMENT_METHOD_CODES.CREDIT, PAYMENT_METHOD_CODES.ADVANCE_BALANCE] },
      ...(filters.currency ? { currency: filters.currency } : {}),
      ...(filters.dateFrom || filters.dateTo ? { financialEvents: { $elemMatch: {
        type: { $in: [FINANCIAL_EVENT_TYPES.CAPTURE, FINANCIAL_EVENT_TYPES.REFUND] },
        occurredAt: { ...(filters.dateFrom ? { $gte: filters.dateFrom } : {}), ...(filters.dateTo ? { $lte: filters.dateTo } : {}) },
      } } } : {}),
    };
    const transactions = bookingIds.length ? await PaymentTransaction.find(transactionFilter)
      .select("booking methodCode providerCode currency financialEvents")
      .lean() : [];
    const visibleTransactions = transactions.map((transaction) => ({
      ...transaction,
      // A transaction may have events outside the selected collection period.
      // Returning only the matching confirmed cash events keeps the drill-down
      // aligned with the aggregate while preserving booking-date filtering above.
      financialEvents: (transaction.financialEvents || []).filter((event) =>
        [FINANCIAL_EVENT_TYPES.CAPTURE, FINANCIAL_EVENT_TYPES.REFUND].includes(event.type) &&
        eventWithinPeriod(event.occurredAt, filters),
      ),
    }));
    return {
      items: bookings,
      transactions: visibleTransactions,
      pagination: { page: pagination.page, limit: pagination.limit, total, pages: Math.ceil(total / pagination.limit) },
      definitions: {
        salesDate: "Booking.createdAt",
        collectionDate: "PaymentTransaction.financialEvents.occurredAt",
        excludedCashMethods: [PAYMENT_METHOD_CODES.CREDIT, PAYMENT_METHOD_CODES.ADVANCE_BALANCE],
      },
    };
  };

  const getCoreAnalyticsService = async (rawFilters = {}) => {
    const filters = normalizeCoreAnalyticsFilters(rawFilters, { now: repository.now || new Date() });
    const paymentMethodBookingIds = filters.paymentMethod
      ? await repo.findBookingIdsByPaymentMethod(filters.paymentMethod)
      : [];
    const bookingFilter = buildReportBookingFilter(filters, paymentMethodBookingIds);
    const hasBookingDimensionFilter = Boolean(
      filters.bookingStatus || filters.paymentStatus || filters.programId ||
      filters.bookingSource || filters.serviceType || filters.fulfillmentStatus ||
      filters.salesAgentId || filters.salesChannel,
    );
    const dimensionBookingIds = hasBookingDimensionFilter
      ? await repo.findBookingIds(bookingFilter)
      : null;
    const paymentFilter = buildCoreBookingPaymentFilter(filters, dimensionBookingIds);
    const cashFlowFilter = buildCoreExternalCashFlowFilter(
      { ...filters, dateFrom: null, dateTo: null },
      dimensionBookingIds,
    );
    const comparisonPromise = filters.comparePrevious ? (async () => {
      const previousFilters = previousAnalyticsPeriod(filters);
      const previousBookingFilter = buildReportBookingFilter(
        previousFilters,
        paymentMethodBookingIds,
      );
      const previousDimensionBookingIds = hasBookingDimensionFilter
        ? await repo.findBookingIds(previousBookingFilter)
        : null;
      const previousCashFlowFilter = buildCoreExternalCashFlowFilter(
        { ...previousFilters, dateFrom: null, dateTo: null },
        previousDimensionBookingIds,
      );
      const [bookingTimeSeries, cashFlowRows] = await Promise.all([
        repo.aggregateBookingAnalyticsTimeSeries(previousBookingFilter, previousFilters),
        repo.aggregateCashFlowAnalyticsTimeSeries(previousCashFlowFilter, previousFilters),
      ]);
      return { period: previousFilters, bookingTimeSeries, cashFlowRows };
    })() : Promise.resolve(null);
    const [bookingAggregation, paymentAggregation, bookingTimeSeries, cashFlowRows, debtMonitoring] = await Promise.all([
      repo.aggregateBookings(bookingFilter, { includeAttention: false }),
      repo.aggregatePayments(paymentFilter),
      repo.aggregateBookingAnalyticsTimeSeries(bookingFilter, filters),
      repo.aggregateCashFlowAnalyticsTimeSeries(cashFlowFilter, filters),
      repo.getCreditDebtMonitoring(),
    ]);
    const comparisonData = await comparisonPromise;
    const reports = reportsFromAggregations({
      bookingAggregation,
      paymentAggregation,
      financialTransactions: [],
      financialAuditLogs: [],
      filters,
    });
    const debtSummary = debtMonitoring?.summary || {};
    const bookingAnalytics = buildBookingAnalyticsContract({
      bookings: reports.bookings,
      financialMetrics: reports.payments.bookingMetrics,
      timeSeries: bookingTimeSeries,
    });
    const cashFlow = buildCashFlowAnalyticsContract({ rows: cashFlowRows });
    const cashFlowByPurpose = (purpose) => cashFlow.byPurpose.find(
      (item) => item.purpose === purpose,
    )?.amounts || [];
    const comparison = comparisonData ? {
      period: {
        dateFrom: comparisonData.period.dateFrom.toISOString(),
        dateTo: comparisonData.period.dateTo.toISOString(),
      },
      bookingValue: buildCurrencyComparison(
        aggregateTimeSeriesMoney(bookingTimeSeries, "bookingValue"),
        aggregateTimeSeriesMoney(comparisonData.bookingTimeSeries, "bookingValue"),
      ),
      confirmedSales: buildCurrencyComparison(
        aggregateTimeSeriesMoney(bookingTimeSeries, "confirmedSales"),
        aggregateTimeSeriesMoney(comparisonData.bookingTimeSeries, "confirmedSales"),
      ),
      netCollected: buildCurrencyComparison(
        cashFlow.totals.map(({ currency, netCollected }) => ({ currency, amount: netCollected })),
        buildCashFlowAnalyticsContract({ rows: comparisonData.cashFlowRows }).totals
          .map(({ currency, netCollected }) => ({ currency, amount: netCollected })),
      ),
    } : { status: "NOT_REQUESTED" };
    return {
      contractVersion: CORE_ANALYTICS_CONTRACT_VERSION,
      period: {
        dateFrom: filters.dateFrom.toISOString(),
        dateTo: filters.dateTo.toISOString(),
        granularity: filters.granularity,
      },
      filters: {
        currency: filters.currency || null,
        bookingStatus: filters.bookingStatus || null,
        paymentStatus: filters.paymentStatus || null,
        paymentMethod: filters.paymentMethod || null,
        programId: filters.programId || null,
        bookingSource: filters.bookingSource || null,
        serviceType: filters.serviceType || null,
        fulfillmentStatus: filters.fulfillmentStatus || null,
        comparePrevious: filters.comparePrevious,
      },
      definitions: {
        bookingValue: {
          source: "Booking.pricing snapshot",
          eventDate: "Booking.createdAt",
          includedBookingStatuses: "all filtered statuses",
        },
        confirmedSales: {
          source: "Booking.pricing snapshot",
          eventDate: "Booking.createdAt",
          includedBookingStatuses: [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.COMPLETED],
        },
        vat: {
          source: "Booking.pricing.taxAmount for V2 snapshots; legacy pricing.tax fallback",
          eventDate: "Booking.createdAt",
          availability: "only where the booking pricing snapshot exists",
        },
        cashFlow: {
          source: "PaymentTransaction.financialEvents",
          eventDate: "financialEvents.occurredAt",
          includedPurposes: [
            PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT,
            PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP,
          ],
          excludedMethods: [PAYMENT_METHOD_CODES.ADVANCE_BALANCE],
          excludedFlows: ["ADVANCE_WITHDRAWAL", "pending bank transfers", "unconfirmed refunds"],
        },
        debts: {
          source: "Credit debt monitoring",
          eventDate: "current snapshot at request time",
          historicalReconstruction: "unavailable",
        },
      },
      availability: {
        cashFlow: { status: "AVAILABLE", dataQuality: "aggregate-ledger-invariants-enforced" },
        debts: { status: "AVAILABLE_CURRENT_SNAPSHOT" },
        advanceBalances: { status: "DEFERRED_TO_ANALYTICS_EXTENDED" },
        agentSalesRanking: { status: "UNAVAILABLE_NO_HISTORICAL_ATTRIBUTION" },
      },
      bookings: bookingAnalytics,
      payments: {
        transactions: reports.payments.transactions,
        bankTransfers: reports.payments.bankTransfers,
        paidPendingBooking: reports.payments.paidPendingBooking,
        cashFlow,
        bookingPaymentCashFlow: cashFlowByPurpose(PAYMENT_TRANSACTION_PURPOSES.BOOKING_PAYMENT),
        advanceTopUpCashFlow: cashFlowByPurpose(PAYMENT_TRANSACTION_PURPOSES.ADVANCE_TOP_UP),
      },
      debts: {
        totalDebtByCurrency: debtSummary.totalDebtByCurrency || [],
        totalCollectedByCurrency: debtSummary.totalCollectedByCurrency || [],
        totalRemainingByCurrency: debtSummary.totalRemainingByCurrency || [],
        statusCounts: debtSummary.statusCounts || {},
        asOf: new Date().toISOString(),
      },
      comparison,
    };
  };

  const getExtendedAnalyticsService = async (rawFilters = {}) => {
    const filters = normalizeExtendedAnalyticsFilters(rawFilters, { now: repository.now || new Date() });
    const base = {
      contractVersion: "analytics-extended-v1",
      domain: filters.domain,
      period: { dateFrom: filters.dateFrom.toISOString(), dateTo: filters.dateTo.toISOString(), granularity: filters.granularity },
      filters: { currency: filters.currency || null, bookingStatus: filters.bookingStatus || null, paymentStatus: filters.paymentStatus || null, programId: filters.programId || null, bookingSource: filters.bookingSource || null, serviceType: filters.serviceType || null, fulfillmentStatus: filters.fulfillmentStatus || null },
    };
    if (filters.domain === "ADVANCE_BALANCES") {
      const [accounts, ledger, timeSeries] = await Promise.all([
        repo.aggregateAdvanceBalanceAccounts(filters.currency),
        repo.aggregateAdvanceBalanceLedger(filters),
        repo.aggregateAdvanceBalanceLedgerTimeSeries(filters),
      ]);
      return {
        ...base,
        definitions: {
          currentBalances: "AdvanceBalanceAccount current projection; not historical cash",
          ledgerMovements: "Immutable AdvanceBalanceLedger flow by entry type/direction and createdAt",
          externalCash: "Available separately in analytics/core; never added to sales",
        },
        data: buildAdvanceBalanceAnalytics({ accounts, ledger, timeSeries }),
      };
    }
    if (filters.domain === "PRODUCTS") {
      const bookingFilter = buildReportBookingFilter(filters);
      const rows = await repo.aggregateProductsAnalytics(bookingFilter);
      return {
        ...base,
        definitions: {
          source: "Booking.pricing.lines snapshot",
          eventDate: "Booking.createdAt",
          salesValue: "line total only; no booking total is copied to every product",
        },
        availability: { productNames: "UNAVAILABLE_IN_PRICING_LINE_CONTRACT", rankingsLimitedTo: 100 },
        data: { rankings: rows },
        dataQuality: { missingValueLines: rows.reduce((sum, row) => sum + (row.missingValueCount || 0), 0) },
      };
    }
    if (filters.domain === "SALES_ATTRIBUTION") {
      const paymentMethodBookingIds = filters.paymentMethod
        ? await repo.findBookingIdsByPaymentMethod(filters.paymentMethod)
        : [];
      const bookingFilter = buildReportBookingFilter(filters, paymentMethodBookingIds);
      const hasBookingDimensionFilter = Boolean(
        filters.bookingStatus || filters.paymentStatus || filters.programId ||
        filters.bookingSource || filters.serviceType || filters.fulfillmentStatus || filters.salesAgentId || filters.salesChannel,
      );
      const cashDimensionFilter = buildReportBookingFilter(
        { ...filters, dateFrom: null, dateTo: null },
        paymentMethodBookingIds,
      );
      const dimensionBookingIds = hasBookingDimensionFilter
        ? await repo.findBookingIds(cashDimensionFilter)
        : null;
      const cashFilter = buildCoreBookingPaymentFilter(
        { ...filters, dateFrom: null, dateTo: null },
        dimensionBookingIds,
      );
      const [bookingRows, cashRows] = await Promise.all([
        repo.aggregateSalesAttributionBookings(bookingFilter),
        repo.aggregateSalesAttributionCash(cashFilter, filters),
      ]);
      return {
        ...base,
        definitions: {
          sales: "Booking.pricing snapshot once per booking, dated by Booking.createdAt",
          confirmedSales: "Confirmed booking value; cancellations remain a separate booking metric",
          cashFlow: "Confirmed PaymentTransaction financialEvents dated by occurredAt; CAPTURE minus REFUND",
          excluded: "CREDIT approval and ADVANCE_BALANCE internal settlement are not external cash collection",
          unattributed: "Missing booking attribution or a payment that cannot be linked to an attributed booking; never inferred",
        },
        data: buildSalesAttributionAnalytics({ bookingRows, cashRows }),
      };
    }
    if (filters.domain === "PARTIES") {
      const bookingFilter = buildReportBookingFilter(filters);
      const [rows, customerValueRankings, customerBookingRankings, newCustomerRows] = await Promise.all([
        repo.aggregatePartiesAnalytics(),
        repo.aggregateCustomerBookingsAnalytics(bookingFilter, "VALUE"),
        repo.aggregateCustomerBookingsAnalytics(bookingFilter, "BOOKINGS"),
        repo.aggregateNewCustomersAnalytics(filters),
      ]);
      const summary = rows.reduce((result, row) => {
        const type = row._id?.accountType || COMMERCIAL_ACCOUNT_TYPES.CUSTOMER;
        result[type] ||= { total: 0, active: 0, inactive: 0, creditEnabled: 0 };
        result[type].total += row.count || 0;
        result[type][row._id?.isActive === false ? "inactive" : "active"] += row.count || 0;
        result[type].creditEnabled += row.creditEnabled || 0;
        if (type === COMMERCIAL_ACCOUNT_TYPES.AGENT) {
          result[type].approvalStatuses ||= {};
          const status = row._id?.agentApprovalStatus || "NOT_APPLICABLE";
          result[type].approvalStatuses[status] = (result[type].approvalStatuses[status] || 0) + (row.count || 0);
        }
        return result;
      }, {});
      return {
        ...base,
        definitions: {
          customers: "User.commercialProfile.accountType CUSTOMER (missing legacy value is CUSTOMER)",
          agents: "User.commercialProfile.accountType AGENT; approval and debt details remain account-level operations",
        },
        data: summary,
        customerAnalytics: {
          newDuringPeriod: newCustomerRows[0]?.count || 0,
          rankings: {
            byBookingValue: customerValueRankings,
            byBookingsCount: customerBookingRankings,
          },
          rankingEventDate: "Booking.createdAt",
        },
        availability: {
          agentSalesRanking: "UNAVAILABLE_NO_HISTORICAL_SALES_ATTRIBUTION",
          agentDebtAging: "AVAILABLE_IN_CREDIT_DEBT_MONITORING_NOT_AGGREGATED_HERE",
          sectionEligibility: "AVAILABLE_PER_USER_FROM_CREDIT_ELIGIBILITY_SERVICE_NOT_A_GLOBAL_BALANCE",
        },
      };
    }
    const operations = await getBookingsReportService(filters);
    return {
      ...base,
      definitions: { source: "Booking.fulfillment and payment transaction operational states", eventDate: "Booking.createdAt" },
      data: {
        fulfillment: operations.fulfillmentMetrics,
        services: operations.serviceMetrics,
        bookingSources: operations.bookingMetrics,
        attentionRequired: operations.attentionRequired,
        bookingStatuses: operations.byStatus,
        paymentStatuses: operations.byPaymentStatus,
      },
      availability: { historicalFulfillmentTrend: "UNAVAILABLE_NO_FULFILLMENT_STATE_HISTORY" },
    };
  };

  const getReportsOverviewService = async (filters) => {
    if (typeof repo.aggregateBookings === "function" && !repository.getBookings) {
      const reports = await loadAggregatedReports(filters);
      return {
        bookings: {
          total: reports.bookings.total,
          confirmed: reports.bookings.confirmed,
          pending: reports.bookings.pending,
          cancelled: reports.bookings.cancelled,
          attentionRequired: reports.bookings.attentionRequired,
          byStatus: reports.bookings.byStatus,
          byPaymentStatus: reports.bookings.byPaymentStatus,
        },
        travelers: reports.bookings.travelers,
        payments: {
          bookingMetrics: reports.payments.bookingMetrics,
          cashFlowMetrics: reports.payments.cashFlowMetrics,
          dataQuality: reports.payments.dataQuality,
          totalAmount: reports.payments.totalBookingValue,
          paidAmount: reports.payments.paidAmount,
          remainingAmount: reports.payments.remainingAmount,
          successfulTransactions: reports.payments.transactions.successful,
          failedTransactions: reports.payments.transactions.failed,
          pendingTransactions: reports.payments.transactions.pending,
          paidPendingBooking: reports.payments.paidPendingBooking,
        },
        bankTransfers: reports.payments.bankTransfers,
        reports,
      };
    }
    const context = await loadReportContext(filters);
    const bookings = buildBookingReport(context);
    const payments = buildPaymentReport(context);
    return {
      bookings: {
        total: bookings.total,
        confirmed: bookings.confirmed,
        pending: bookings.pending,
        cancelled: bookings.cancelled,
        attentionRequired: bookings.attentionRequired,
        byStatus: bookings.byStatus,
        byPaymentStatus: bookings.byPaymentStatus,
      },
      travelers: bookings.travelers,
      payments: {
        bookingMetrics: payments.bookingMetrics,
        cashFlowMetrics: payments.cashFlowMetrics,
        dataQuality: payments.dataQuality,
        totalAmount: payments.totalBookingValue,
        paidAmount: payments.paidAmount,
        remainingAmount: payments.remainingAmount,
        successfulTransactions: payments.transactions.successful,
        failedTransactions: payments.transactions.failed,
        pendingTransactions: payments.transactions.pending,
        paidPendingBooking: payments.paidPendingBooking,
      },
      bankTransfers: payments.bankTransfers,
    };
  };

  return {
    getReportsOverviewService,
    getBookingsReportService,
    getPaymentsReportService,
    getProgramsReportService,
    getSalesAttributionDetailsService,
    getCoreAnalyticsService,
    getExtendedAnalyticsService,
  };
};

const reportService = createReportServiceLayer();
export const getReportsOverviewService = reportService.getReportsOverviewService;
export const getBookingsReportService = reportService.getBookingsReportService;
export const getPaymentsReportService = reportService.getPaymentsReportService;
export const getProgramsReportService = reportService.getProgramsReportService;
export const getSalesAttributionDetailsService = reportService.getSalesAttributionDetailsService;
export const getCoreAnalyticsService = reportService.getCoreAnalyticsService;
export const getExtendedAnalyticsService = reportService.getExtendedAnalyticsService;
