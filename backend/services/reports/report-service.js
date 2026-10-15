import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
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
  bookingStatus,
  paymentStatus,
  paymentMethod,
  programId,
  bookingSource,
  serviceType,
  fulfillmentStatus,
} = {}) => {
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
    bookingStatus: bookingStatus || "",
    paymentStatus: paymentStatus || "",
    paymentMethod: normalizedMethod,
    programId: programId || "",
    bookingSource: normalizedBookingSource,
    serviceType: normalizedServiceType,
    fulfillmentStatus: normalizedFulfillmentStatus,
  };
};

export const buildReportBookingFilter = (filters, paymentMethodBookingIds = []) => {
  const filter = { isDeleted: false };
  if (filters.bookingStatus) filter.bookingStatus = filters.bookingStatus;
  if (filters.paymentStatus) filter.paymentStatus = filters.paymentStatus;
  if (filters.programId) filter["program.programId"] = filters.programId;
  if (filters.bookingSource === "UNKNOWN") {
    filter.bookingContext = { $nin: REPORT_BOOKING_SOURCES.filter((source) => source !== "UNKNOWN") };
  } else if (filters.bookingSource) {
    filter.bookingContext = filters.bookingSource;
  }
  if (filters.fulfillmentStatus) filter["fulfillment.status"] = filters.fulfillmentStatus;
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
    filter.$and = [{ $or: [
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
  if (filters.paymentMethod) filter.methodCode = filters.paymentMethod;
  if (dimensionBookingIds) filter.booking = { $in: dimensionBookingIds };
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
      filters.bookingSource || filters.serviceType || filters.fulfillmentStatus,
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
  };
};

const reportService = createReportServiceLayer();
export const getReportsOverviewService = reportService.getReportsOverviewService;
export const getBookingsReportService = reportService.getBookingsReportService;
export const getPaymentsReportService = reportService.getPaymentsReportService;
export const getProgramsReportService = reportService.getProgramsReportService;
