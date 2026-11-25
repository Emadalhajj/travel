import assert from "node:assert/strict";
import test from "node:test";

import { USER_ROLES } from "../../constants/auth/roles.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { REPORT_READ_ROLES } from "../../routes/reports/report-route.js";
import {
  buildBookingReport,
  buildOperationalMetrics,
  extractBookedServices,
  buildPaymentReport,
  buildBookingReportAggregation,
  buildPaymentReportAggregation,
  buildFinancialReportingContract,
  buildFinancialTransactionFilter,
  buildFinancialTransactionAggregation,
  buildBookingAnalyticsTimeSeriesAggregation,
  buildCashFlowAnalyticsTimeSeriesAggregation,
  buildCoreBookingPaymentFilter,
  buildAdvanceBalanceAnalytics,
  buildCustomerBookingAnalyticsAggregation,
  buildNewCustomerAnalyticsAggregation,
  buildProductAnalyticsAggregation,
  buildSalesAttributionAnalytics,
  buildSalesAttributionBookingAnalyticsAggregation,
  buildSalesAttributionCashAnalyticsAggregation,
  buildProgramReport,
  buildReportBookingFilter,
  buildReportPaymentFilter,
  createReportServiceLayer,
  normalizeCoreAnalyticsFilters,
  normalizeExtendedAnalyticsFilters,
  normalizeReportFilters,
} from "../../services/reports/report-service.js";

const metricCount = (rows, code) => rows.find((row) => row.code === code)?.count || 0;

const programOne = "507f1f77bcf86cd799439021";
const programTwo = "507f1f77bcf86cd799439022";
const bookings = [
  {
    _id: "507f1f77bcf86cd799439011",
    bookingStatus: "confirmed",
    paymentStatus: "paid",
    totalPilgrims: 2,
    pricing: { totalPrice: 100 },
    paidAmount: 100,
    remainingAmount: 0,
    program: { programId: programOne, nameAr: "الأول", nameEn: "First" },
  },
  {
    _id: "507f1f77bcf86cd799439012",
    bookingStatus: "pending",
    paymentStatus: "partial",
    totalPilgrims: 1,
    pricing: { totalPrice: 200 },
    paidAmount: 50,
    remainingAmount: 150,
    program: { programId: programOne, nameAr: "الأول", nameEn: "First" },
  },
  {
    _id: "507f1f77bcf86cd799439013",
    bookingStatus: "cancelled",
    paymentStatus: "failed",
    totalPilgrims: 3,
    pricing: { totalPrice: 300 },
    paidAmount: 0,
    remainingAmount: 300,
    program: { programId: programTwo, nameAr: "الثاني", nameEn: "Second" },
  },
];

const payments = [
  {
    _id: "507f1f77bcf86cd799439031",
    booking: bookings[0]._id,
    methodCode: PAYMENT_METHOD_CODES.CARD,
    providerCode: "STRIPE",
    status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
    amount: 100,
    currency: "SAR",
    financialEvents: [{
      operationKey: "capture-report-1",
      type: "CAPTURE",
      amount: 100,
      currency: "SAR",
      occurredAt: new Date("2026-08-10T10:00:00.000Z"),
      evidenceSource: "PROVIDER",
    }],
    metadata: { apiKey: "must-not-leak" },
  },
  {
    _id: "507f1f77bcf86cd799439032",
    booking: bookings[2]._id,
    methodCode: PAYMENT_METHOD_CODES.CARD,
    providerCode: "STRIPE",
    status: PAYMENT_TRANSACTION_STATUSES.FAILED,
    amount: 300,
    currency: "SAR",
    financialEvents: [],
    gatewayResponse: { accessToken: "must-not-leak" },
  },
  {
    _id: "507f1f77bcf86cd799439033",
    booking: null,
    methodCode: PAYMENT_METHOD_CODES.BANK_TRANSFER,
    providerCode: "",
    status: PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
    amount: 50,
    currency: "SAR",
    financialEvents: [],
  },
  {
    _id: "507f1f77bcf86cd799439034",
    booking: bookings[1]._id,
    methodCode: PAYMENT_METHOD_CODES.CARD,
    providerCode: "STRIPE",
    status: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
    amount: 50,
    currency: "SAR",
    financialEvents: [{
      operationKey: "capture-report-2",
      type: "CAPTURE",
      amount: 50,
      currency: "SAR",
      occurredAt: new Date("2026-08-11T10:00:00.000Z"),
      evidenceSource: "PROVIDER",
    }],
  },
];

const paymentStatusesByBooking = new Map([
  [bookings[0]._id, [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }]],
  [bookings[1]._id, [{ status: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING }]],
  [bookings[2]._id, [{ status: PAYMENT_TRANSACTION_STATUSES.FAILED }]],
]);

test("date range and shared report filters are validated and applied", () => {
  const filters = normalizeReportFilters({
    dateFrom: "2026-08-01",
    dateTo: "2026-08-20",
    bookingStatus: "confirmed",
    paymentStatus: "paid",
    paymentMethod: "card",
    programId: programOne,
  });
  const bookingFilter = buildReportBookingFilter(filters, [bookings[0]._id]);
  const paymentFilter = buildReportPaymentFilter(filters, [bookings[0]._id]);
  assert.equal(bookingFilter.createdAt.$gte.toISOString(), "2026-08-01T00:00:00.000Z");
  assert.equal(bookingFilter.createdAt.$lte.toISOString(), "2026-08-20T23:59:59.999Z");
  assert.equal(bookingFilter.bookingStatus, "confirmed");
  assert.equal(paymentFilter.methodCode, PAYMENT_METHOD_CODES.CARD);
  assert.deepEqual(paymentFilter.booking.$in, [bookings[0]._id]);
  assert.throws(() => normalizeReportFilters({ bookingStatus: "unknown" }), ({ field }) => field === "bookingStatus");
});

test("sales attribution filters use only the booking attribution snapshot", () => {
  const agentId = "507f1f77bcf86cd799439011";
  const agentFilter = buildReportBookingFilter(normalizeReportFilters({
    salesAgentId: agentId,
    salesChannel: "agent",
  }));
  assert.equal(agentFilter["salesAttribution.salesAgent.userId"], agentId);
  assert.equal(agentFilter["salesAttribution.channel"], "AGENT");

  const unattributedFilter = buildReportBookingFilter(normalizeReportFilters({
    salesChannel: "UNATTRIBUTED",
  }));
  assert.equal(unattributedFilter.$and[0].$or.length, 3);
  assert.throws(
    () => normalizeReportFilters({ salesChannel: "PARTNER" }),
    ({ field }) => field === "salesChannel",
  );
  assert.throws(
    () => normalizeReportFilters({ salesAgentId: "created-by-is-not-an-agent" }),
    ({ field }) => field === "salesAgentId",
  );
});

test("core analytics defaults to a bounded period and preserves the currency filter", () => {
  const filters = normalizeCoreAnalyticsFilters(
    { currency: "sar" },
    { now: new Date("2026-11-15T12:00:00.000Z") },
  );
  assert.equal(filters.currency, "SAR");
  assert.equal(filters.granularity, "DAILY");
  assert.equal(filters.dateFrom.toISOString(), "2026-10-17T00:00:00.000Z");
  assert.equal(filters.dateTo.toISOString(), "2026-11-15T12:00:00.000Z");
  assert.throws(
    () => normalizeCoreAnalyticsFilters({ dateFrom: "2026-01-01", dateTo: "2026-12-31" }),
    ({ field }) => field === "dateFrom",
  );
});

test("core analytics pipelines aggregate booking and confirmed cash events on their own event dates", () => {
  const bookingPipeline = buildBookingAnalyticsTimeSeriesAggregation(
    { isDeleted: false },
    { granularity: "MONTHLY" },
  );
  const cashPipeline = buildCashFlowAnalyticsTimeSeriesAggregation(
    { isDeleted: false, purpose: "BOOKING_PAYMENT" },
    { granularity: "DAILY", dateFrom: new Date("2026-10-01"), dateTo: new Date("2026-10-31T23:59:59.999Z") },
  );
  const filter = buildCoreBookingPaymentFilter({ paymentMethod: "", currency: "SAR" });
  assert.equal(bookingPipeline[1].$group._id.period.$dateToString.format, "%Y-%m");
  assert.equal(cashPipeline.find((stage) => stage.$unwind)?.$unwind, "$financialEvents");
  assert.equal(
    cashPipeline.find((stage) => stage.$match?.["financialEvents.occurredAt"])
      .$match["financialEvents.occurredAt"].$gte.toISOString(),
    "2026-10-01T00:00:00.000Z",
  );
  assert.equal(filter.$and[0].$or[0].purpose, "BOOKING_PAYMENT");
  assert.deepEqual(filter.$and[0].$or[1].purpose, { $exists: false });
  assert.equal(filter.methodCode.$ne, "ADVANCE_BALANCE");
  assert.equal(filter.currency, "SAR");
});

test("booking report calculates status totals, travelers and attentionRequired", () => {
  const report = buildBookingReport({ bookings, paymentStatusesByBooking });
  assert.equal(report.total, 3);
  assert.equal(report.byStatus.confirmed, 1);
  assert.equal(report.byStatus.pending, 1);
  assert.equal(report.byStatus.cancelled, 1);
  assert.equal(report.travelers.total, 6);
  assert.equal(report.attentionRequired, 2);
});

test("payment report calculates financial totals and transaction categories", () => {
  const report = buildPaymentReport({ bookings, payments });
  assert.equal(report.totalBookingValue, 600);
  assert.equal(report.paidAmount, 150);
  assert.equal(report.remainingAmount, 450);
  assert.equal(report.transactions.successful, 2);
  assert.equal(report.transactions.failed, 1);
  assert.equal(report.transactions.pending, 1);
  assert.equal(report.bankTransfers.pendingVerification, 1);
  assert.equal(report.paidPendingBooking, 1);
  assert.equal(report.byMethod.find((item) => item.code === PAYMENT_METHOD_CODES.CARD).transactionsCount, 3);
  assert.equal(report.byProvider.find((item) => item.code === "STRIPE").settledAmount, 150);
});

test("program report aggregates bookings, travelers and money", () => {
  const report = buildProgramReport({ bookings });
  assert.equal(report[0].programId, programOne);
  assert.equal(report[0].bookingsCount, 2);
  assert.equal(report[0].travelersCount, 3);
  assert.equal(report[0].grossBookingValue, 300);
  assert.equal(report[0].paidAmount, 150);
  assert.deepEqual(report[0].bookingValue, [{ currency: "SAR", amount: 300 }]);
});

test("operational metrics separate booking sources, services, fulfillment and people", () => {
  const operationalBookings = [
    {
      bookingContext: "READY_PACKAGE",
      totalPilgrims: 3,
      fulfillment: { status: "in_progress" },
      bookingItems: {
        room: { roomTypeId: "room-1" },
        trip: { departureId: "departure-1" },
        transport: { transportId: "transport-1" },
      },
      data: {
        selectedProducts: [
          { category: "roomTypes", roomTypeId: "room-1" },
          { category: "trips", departureId: "departure-1" },
          { category: "transports", transportId: "transport-1" },
        ],
      },
    },
    {
      bookingContext: "CUSTOM_PACKAGE",
      fulfillment: { status: "ready" },
      bookingItems: { visa: { visaId: "visa-1" } },
      data: { selectedProducts: [
        { category: "extraServices", productId: "extra-1" },
        { category: "vehicleRentals", productId: "vehicle-1" },
        { category: "ziyarats", productId: "ziyarat-1" },
      ] },
    },
    {
      bookingContext: "SERVICE",
      serviceType: "HOTEL",
      fulfillment: { status: "action_required" },
      bookingItems: { room: { roomTypeId: "room-2" } },
    },
    {
      bookingContext: "SERVICE",
      serviceType: "FLIGHT",
      fulfillment: { status: "completed" },
      bookingItems: {
        trip: {
          departureId: "flight-1",
          external: { providerOrderId: "order-1" },
        },
      },
      data: { selectedProducts: [{ category: "flights", departureId: "flight-1" }] },
    },
    {
      bookingContext: "legacy-value",
      fulfillment: { status: "failed" },
      bookingItems: { room: {}, visa: {}, trip: {}, transport: {} },
    },
  ];

  const metrics = buildOperationalMetrics(operationalBookings);
  assert.equal(metricCount(metrics.bookingMetrics.bySource, "READY_PACKAGE"), 1);
  assert.equal(metricCount(metrics.bookingMetrics.bySource, "CUSTOM_PACKAGE"), 1);
  assert.equal(metricCount(metrics.bookingMetrics.bySource, "SERVICE"), 2);
  assert.equal(metricCount(metrics.bookingMetrics.bySource, "UNKNOWN"), 1);
  assert.equal(metrics.bookingMetrics.bySource.reduce((sum, row) => sum + row.count, 0), 5);
  assert.equal(metrics.serviceMetrics.totalBookedServices, 9);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "ACCOMMODATION"), 2);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "TRIP"), 1);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "FLIGHT"), 1);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "TRANSPORT"), 1);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "VISA"), 1);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "EXTRA_SERVICE"), 1);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "VEHICLE_RENTAL"), 1);
  assert.equal(metricCount(metrics.serviceMetrics.byServiceType, "ZIYARAT"), 1);
  assert.equal(metricCount(metrics.fulfillmentMetrics.byStatus, "action_required"), 1);
  assert.deepEqual(
    metrics.fulfillmentMetrics.byStatus.map(({ code }) => code),
    ["pending", "in_progress", "action_required", "ready", "completed", "failed", "cancelled"],
  );
});

test("service extraction ignores default subdocuments and deduplicates structured fallbacks", () => {
  assert.deepEqual(extractBookedServices({
    bookingItems: { room: {}, visa: {}, trip: {}, transport: {} },
  }), []);
  const services = extractBookedServices({
    bookingItems: { room: { roomTypeId: "room-1" } },
    data: { selectedProducts: [
      { category: "hotels", roomTypeId: "room-1" },
      { category: "extraServices", productId: "extra-1" },
    ] },
  });
  assert.deepEqual(services.map(({ type }) => type), ["ACCOMMODATION", "EXTRA_SERVICE"]);
});

test("operational filters validate and preserve booking-document semantics", () => {
  const filters = normalizeReportFilters({
    bookingSource: "service",
    serviceType: "hotel",
    fulfillmentStatus: "in_progress",
  });
  assert.equal(filters.bookingSource, "SERVICE");
  assert.equal(filters.serviceType, "ACCOMMODATION");
  assert.equal(filters.fulfillmentStatus, "in_progress");
  const filter = buildReportBookingFilter(filters);
  assert.equal(filter.bookingContext, "SERVICE");
  assert.equal(filter["fulfillment.status"], "in_progress");
  assert.ok(filter.$and[0].$or.some((condition) => condition["bookingItems.room.roomTypeId"]));
  assert.throws(() => normalizeReportFilters({ bookingSource: "guessed" }),
    ({ field }) => field === "bookingSource");
  assert.throws(() => normalizeReportFilters({ serviceType: "unknown" }),
    ({ field }) => field === "serviceType");
  assert.throws(() => normalizeReportFilters({ fulfillmentStatus: "unknown" }),
    ({ field }) => field === "fulfillmentStatus");
});

test("program report never combines currencies into legacy scalar fields", () => {
  const report = buildProgramReport({
    bookings: [
      { program: { programId: programOne }, pricing: { total: 100, currency: "SAR" }, paidAmount: 80 },
      { program: { programId: programOne }, pricing: { total: 100, currency: "USD" }, paidAmount: 50 },
    ],
  });
  assert.deepEqual(report[0].bookingValue, [
    { currency: "SAR", amount: 100 },
    { currency: "USD", amount: 100 },
  ]);
  assert.equal(report[0].grossBookingValue, null);
  assert.equal(report[0].paidAmount, null);
});

test("legacy financial scalars remain compatible for one currency and become null for many", () => {
  const single = buildPaymentReport({
    bookings: [{ pricing: { total: 100, currency: "SAR" }, paidAmount: 60 }],
  });
  assert.equal(single.totalBookingValue, 100);
  assert.equal(single.paidAmount, 60);
  assert.equal(single.remainingAmount, 40);

  const multiple = buildPaymentReport({
    bookings: [
      { pricing: { total: 100, currency: "SAR" }, paidAmount: 60 },
      { pricing: { total: 100, currency: "USD" }, paidAmount: 50 },
    ],
  });
  assert.equal(multiple.totalBookingValue, null);
  assert.equal(multiple.paidAmount, null);
  assert.equal(multiple.remainingAmount, null);
  assert.deepEqual(multiple.bookingMetrics.bookingValue, [
    { currency: "SAR", amount: 100 },
    { currency: "USD", amount: 100 },
  ]);
});

test("overview is built in backend and exposes no sensitive payment data", async () => {
  const service = createReportServiceLayer({
    findBookingIdsByPaymentMethod: async () => [],
    getBookings: async () => bookings,
    getPayments: async () => payments,
    getPaymentStatusesForBookings: async () => payments.filter((payment) => payment.booking),
  });
  const overview = await service.getReportsOverviewService({});
  assert.equal(overview.bookings.total, 3);
  assert.equal(overview.travelers.total, 6);
  assert.equal(overview.payments.totalAmount, 600);
  assert.equal(overview.bankTransfers.pendingVerification, 1);
  const serialized = JSON.stringify(overview);
  assert.equal(serialized.includes("must-not-leak"), false);
  assert.equal(serialized.includes("metadata"), false);
  assert.equal(serialized.includes("gatewayResponse"), false);
});

test("production report pipelines aggregate in MongoDB and keep attention hybrid", () => {
  const bookingPipeline = buildBookingReportAggregation(
    { isDeleted: false },
    { includeAttention: true },
  );
  const paymentPipeline = buildPaymentReportAggregation({ isDeleted: false });
  const financialPipeline = buildFinancialTransactionAggregation({
    isDeleted: false,
    methodCode: "CARD",
  });

  assert.deepEqual(bookingPipeline[0], { $match: { isDeleted: false } });
  assert.ok(bookingPipeline.some((stage) => stage.$lookup));
  assert.ok(bookingPipeline.at(-1).$facet.summary[0].$group);
  assert.ok(bookingPipeline.at(-1).$facet.programs.some((stage) => stage.$group));
  assert.ok(paymentPipeline.at(-1).$facet.summary[0].$group);
  assert.ok(paymentPipeline.at(-1).$facet.byMethod[0].$group);
  assert.equal(financialPipeline[0].$match.createdAt, undefined);
  assert.equal(financialPipeline[1].$project.financialEvents, 1);
  assert.equal(financialPipeline[1].$project.financialOperation, 1);
});

test("expanded overview uses one booking aggregation and one payment aggregation", async () => {
  let bookingCalls = 0;
  let paymentCalls = 0;
  const service = createReportServiceLayer({
    aggregateBookings: async () => {
      bookingCalls += 1;
      return {
        summary: [{
          total: 3,
          travelersTotal: 6,
          totalBookingValue: 600,
          paidAmount: 150,
          remainingAmount: 450,
        }],
        byStatus: [
          { _id: "confirmed", count: 1 },
          { _id: "pending", count: 1 },
          { _id: "cancelled", count: 1 },
        ],
        byPaymentStatus: [],
        programs: [{
          _id: programOne,
          programNameAr: "الأول",
          programNameEn: "First",
          bookingsCount: 2,
          travelersCount: 3,
          grossBookingValue: 300,
          paidAmount: 150,
        }],
        attentionRows: bookings.map((booking) => ({
          _id: booking._id,
          bookingStatus: booking.bookingStatus,
          paymentStatus: booking.paymentStatus,
          payments: paymentStatusesByBooking.get(booking._id) || [],
        })),
      };
    },
    aggregatePayments: async () => {
      paymentCalls += 1;
      return {
        summary: [{
          total: 4,
          successful: 2,
          failed: 1,
          pending: 1,
          paidPendingBooking: 1,
          bankPendingVerification: 1,
          bankPendingReview: 1,
        }],
        byMethod: [],
        byProvider: [],
      };
    },
  });

  const overview = await service.getReportsOverviewService({});
  assert.equal(bookingCalls, 1);
  assert.equal(paymentCalls, 1);
  assert.equal(overview.bookings.total, 3);
  assert.equal(overview.reports.bookings.attentionRequired, 2);
  assert.equal(overview.reports.payments.transactions.total, 4);
  assert.equal(overview.reports.programs[0].programId, programOne);
});

test("report routes allow admin and super admin only", () => {
  assert.equal(REPORT_READ_ROLES.includes(USER_ROLES.ADMIN), true);
  assert.equal(REPORT_READ_ROLES.includes(USER_ROLES.SUPER_ADMIN), true);
  assert.equal(REPORT_READ_ROLES.includes(USER_ROLES.USER), false);
});

test("financial reporting separates currencies, uses occurredAt and keeps pending refunds separate", () => {
  const scopedBookings = [
    { pricing: { total: 1000, currency: "SAR" }, paidAmount: 700 },
    { pricing: { total: 500, currency: "USD" }, paidAmount: 200 },
  ];
  const transactions = [
    {
      _id: "cash-1",
      amount: 1000,
      currency: "SAR",
      methodCode: "CARD",
      providerCode: "STRIPE",
      status: PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
      createdAt: new Date("2026-09-28T10:00:00.000Z"),
      financialEvents: [
        { operationKey: "c1", type: "CAPTURE", amount: 1000, currency: "SAR", occurredAt: new Date("2026-10-02T10:00:00.000Z"), evidenceSource: "PROVIDER" },
        { operationKey: "r1", type: "REFUND", amount: 200, currency: "SAR", occurredAt: new Date("2026-11-05T10:00:00.000Z"), evidenceSource: "PROVIDER" },
        { operationKey: "r2", type: "REFUND", amount: 300, currency: "SAR", occurredAt: new Date("2026-11-10T10:00:00.000Z"), evidenceSource: "PROVIDER" },
      ],
    },
    {
      _id: "cash-2",
      amount: 500,
      currency: "USD",
      methodCode: "CARD",
      providerCode: "HYPERPAY",
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      financialEvents: [
        { operationKey: "c2", type: "CAPTURE", amount: 500, currency: "USD", occurredAt: new Date("2026-10-03T10:00:00.000Z"), evidenceSource: "PROVIDER" },
      ],
    },
    {
      _id: "cash-3",
      amount: 1000,
      currency: "SAR",
      methodCode: "CARD",
      providerCode: "STRIPE",
      status: PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING,
      financialEvents: [
        { operationKey: "c3", type: "CAPTURE", amount: 1000, currency: "SAR", occurredAt: new Date("2026-10-01T10:00:00.000Z"), evidenceSource: "PROVIDER" },
      ],
      financialOperation: {
        type: "REFUND",
        status: "PROVIDER_PENDING",
        amount: 100,
        currency: "SAR",
        startedAt: new Date("2026-11-08T10:00:00.000Z"),
      },
    },
    {
      _id: "legacy-manual",
      amount: 50,
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      financialEvents: [],
      events: [],
    },
    {
      _id: "legacy-invalid",
      amount: 20,
      currency: "SAR",
      status: PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      financialEvents: [
        { operationKey: "invalid-refund", type: "REFUND", amount: 20, currency: "USD", occurredAt: new Date("2026-11-01T10:00:00.000Z"), evidenceSource: "MIGRATION" },
      ],
    },
  ];
  const october = buildFinancialReportingContract({
    bookings: scopedBookings,
    payments: transactions,
    filters: {
      dateFrom: new Date("2026-10-01T00:00:00.000Z"),
      dateTo: new Date("2026-10-31T23:59:59.999Z"),
    },
  });
  assert.deepEqual(october.bookingMetrics, {
    bookingValue: [{ currency: "SAR", amount: 1000 }, { currency: "USD", amount: 500 }],
    paidBalance: [{ currency: "SAR", amount: 700 }, { currency: "USD", amount: 200 }],
    outstandingBalance: [{ currency: "SAR", amount: 300 }, { currency: "USD", amount: 300 }],
  });
  assert.deepEqual(october.cashFlowMetrics.grossCaptured, [
    { currency: "SAR", amount: 2000 },
    { currency: "USD", amount: 500 },
  ]);
  assert.deepEqual(october.cashFlowMetrics.confirmedRefunded, [
    { currency: "SAR", amount: 0 },
    { currency: "USD", amount: 0 },
  ]);
  const november = buildFinancialReportingContract({
    payments: transactions,
    filters: {
      dateFrom: new Date("2026-11-01T00:00:00.000Z"),
      dateTo: new Date("2026-11-30T23:59:59.999Z"),
    },
  });
  assert.deepEqual(november.cashFlowMetrics.netCollected, [{ currency: "SAR", amount: -500 }]);
  assert.deepEqual(november.cashFlowMetrics.refundPending, [{ currency: "SAR", amount: 100 }]);
  assert.equal(november.dataQuality.complete, false);
  assert.equal(november.dataQuality.manualReviewCount, 1);
  assert.equal(november.dataQuality.invalidEvidenceCount, 1);
  assert.equal(november.dataQuality.unknownPeriodEvidenceCount, 1);
});

test("Mongo repository path and JavaScript fallback expose the same financial contract", async () => {
  const parityBookings = [
    { _id: "b-sar", pricing: { total: 1000, currency: "SAR" }, paidAmount: 700 },
    { _id: "b-usd", pricing: { total: 500, currency: "USD" }, paidAmount: 200 },
  ];
  const parityPayments = [{
    _id: "p-sar",
    booking: "b-sar",
    amount: 1000,
    currency: "SAR",
    methodCode: "CARD",
    providerCode: "STRIPE",
    status: PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
    financialEvents: [
      { operationKey: "parity-c", type: "CAPTURE", amount: 1000, currency: "SAR", occurredAt: new Date("2026-10-02T10:00:00.000Z"), evidenceSource: "PROVIDER" },
      { operationKey: "parity-r", type: "REFUND", amount: 200, currency: "SAR", occurredAt: new Date("2026-10-03T10:00:00.000Z"), evidenceSource: "PROVIDER" },
    ],
  }];
  const filters = { dateFrom: "2026-10-01", dateTo: "2026-10-31" };
  const fallback = createReportServiceLayer({
    findBookingIdsByPaymentMethod: async () => [],
    getBookings: async () => parityBookings,
    getPayments: async () => parityPayments,
    getFinancialTransactions: async () => parityPayments,
    getFinancialAuditLogs: async () => [],
    getPaymentStatusesForBookings: async () => [],
  });
  const mongo = createReportServiceLayer({
    aggregateBookings: async () => ({
      summary: [{ total: 2, totalBookingValue: 1500, paidAmount: 900, remainingAmount: 600 }],
      bookingMetrics: [
        { _id: "SAR", bookingValue: 1000, paidBalance: 700, outstandingBalance: 300 },
        { _id: "USD", bookingValue: 500, paidBalance: 200, outstandingBalance: 300 },
      ],
      byStatus: [],
      byPaymentStatus: [],
      programs: [],
    }),
    aggregatePayments: async () => ({
      summary: [{ total: 1 }],
      byMethod: [{ _id: "CARD", transactionsCount: 1, totalAmount: 1000 }],
      byProvider: [{ _id: "STRIPE", transactionsCount: 1, totalAmount: 1000 }],
    }),
    aggregateFinancialTransactions: async () => parityPayments,
    getFinancialAuditLogs: async () => [],
  });
  const [fallbackReport, mongoReport] = await Promise.all([
    fallback.getPaymentsReportService(filters),
    mongo.getPaymentsReportService(filters),
  ]);
  assert.deepEqual(mongoReport.bookingMetrics, fallbackReport.bookingMetrics);
  assert.deepEqual(mongoReport.cashFlowMetrics, fallbackReport.cashFlowMetrics);
  assert.deepEqual(mongoReport.dataQuality, fallbackReport.dataQuality);
});

test("Mongo repository path and JavaScript fallback expose the same operational contract", async () => {
  const operationalBookings = [{
    _id: "operational-ready",
    bookingContext: "READY_PACKAGE",
    bookingStatus: "confirmed",
    paymentStatus: "paid",
    totalPilgrims: 2,
    fulfillment: { status: "in_progress" },
    bookingItems: {
      room: { roomTypeId: "room-parity" },
      trip: { departureId: "trip-parity" },
    },
    data: { selectedProducts: [
      { category: "roomTypes", roomTypeId: "room-parity" },
      { category: "extraServices", productId: "extra-parity" },
    ] },
  }, {
    _id: "operational-legacy",
    bookingStatus: "pending",
    paymentStatus: "pending",
    pilgrims: [{}],
    fulfillment: { status: "action_required" },
    bookingItems: { room: {}, visa: {}, trip: {}, transport: {} },
  }];
  const fallback = createReportServiceLayer({
    findBookingIdsByPaymentMethod: async () => [],
    getBookings: async () => operationalBookings,
    getPaymentStatusesForBookings: async () => [],
  });
  const mongo = createReportServiceLayer({
    aggregateBookings: async () => ({
      summary: [{ total: 2, travelersTotal: 3 }],
      byStatus: [{ _id: "confirmed", count: 1 }, { _id: "pending", count: 1 }],
      byPaymentStatus: [{ _id: "paid", count: 1 }, { _id: "pending", count: 1 }],
      operationalRows: operationalBookings,
      programs: [],
      attentionRows: [],
    }),
  });
  const [fallbackReport, mongoReport] = await Promise.all([
    fallback.getBookingsReportService({}),
    mongo.getBookingsReportService({}),
  ]);
  assert.deepEqual(mongoReport.bookingMetrics, fallbackReport.bookingMetrics);
  assert.deepEqual(mongoReport.serviceMetrics, fallbackReport.serviceMetrics);
  assert.deepEqual(mongoReport.fulfillmentMetrics, fallbackReport.fulfillmentMetrics);
  assert.equal(mongoReport.total, fallbackReport.total);
  assert.deepEqual(mongoReport.travelers, fallbackReport.travelers);
});

test("core analytics keeps sales, cash flow and current debt snapshots separate", async () => {
  const service = createReportServiceLayer({
    now: new Date("2026-11-15T12:00:00.000Z"),
    aggregateBookings: async () => ({
      summary: [{ total: 2, travelersTotal: 3 }],
      bookingMetrics: [{ _id: "SAR", bookingValue: 7000, paidBalance: 2500, outstandingBalance: 4500 }],
      byStatus: [{ _id: "confirmed", count: 1 }, { _id: "pending", count: 1 }],
      byPaymentStatus: [{ _id: "partial", count: 1 }],
      operationalRows: [],
      programs: [],
    }),
    aggregatePayments: async () => ({
      summary: [{ total: 3, successful: 1, failed: 1, pending: 1, bankPendingVerification: 1 }],
      byMethod: [],
      byProvider: [],
    }),
    aggregateBookingAnalyticsTimeSeries: async () => [{
      _id: { period: "2026-11-10", currency: "SAR" },
      bookingsCount: 2,
      confirmedBookingsCount: 1,
      travelersCount: 3,
      bookingValue: 7000,
      confirmedSales: 5000,
      taxAmount: 750,
    }],
    aggregateCashFlowAnalyticsTimeSeries: async () => [{
      _id: { period: "2026-11-12", currency: "SAR", methodCode: "CASH", providerCode: "NONE" },
      grossCaptured: 2500,
      confirmedRefunded: 0,
    }, {
      _id: { period: "2026-11-13", currency: "SAR", methodCode: "CARD", providerCode: "STRIPE" },
      grossCaptured: 1000,
      confirmedRefunded: 200,
    }],
    getCreditDebtMonitoring: async () => ({
      summary: {
        totalDebtByCurrency: [{ currency: "SAR", amount: 5000 }],
        totalCollectedByCurrency: [{ currency: "SAR", amount: 2500 }],
        totalRemainingByCurrency: [{ currency: "SAR", amount: 2500 }],
        statusCounts: { CURRENT: 1 },
      },
    }),
  });

  const analytics = await service.getCoreAnalyticsService({
    dateFrom: "2026-11-01",
    dateTo: "2026-11-15",
    comparePrevious: true,
  });
  assert.deepEqual(analytics.bookings.bookingValue, [{ currency: "SAR", amount: 7000 }]);
  assert.deepEqual(analytics.bookings.paidBalance, [{ currency: "SAR", amount: 2500 }]);
  assert.deepEqual(analytics.bookings.outstandingBalance, [{ currency: "SAR", amount: 4500 }]);
  assert.equal(analytics.bookings.timeSeries[0].confirmedSales, 5000);
  assert.deepEqual(analytics.bookings.taxAmount, [{ currency: "SAR", amount: 750 }]);
  assert.deepEqual(analytics.payments.cashFlow.totals, [{
    currency: "SAR", grossCaptured: 3500, confirmedRefunded: 200, netCollected: 3300,
  }]);
  assert.equal(analytics.payments.cashFlow.byMethod[0].methodCode, "CARD");
  assert.deepEqual(analytics.debts.totalRemainingByCurrency, [{ currency: "SAR", amount: 2500 }]);
  assert.equal(analytics.definitions.cashFlow.eventDate, "financialEvents.occurredAt");
  assert.equal(analytics.availability.advanceBalances.status, "DEFERRED_TO_ANALYTICS_EXTENDED");
  assert.equal(analytics.comparison.confirmedSales[0].percentChange, 0);
});

test("financial reporting excludes internal advance-balance settlements from external cash flow", () => {
  const defaultFilter = buildFinancialTransactionFilter({});
  const advanceOnlyFilter = buildFinancialTransactionFilter({
    paymentMethod: PAYMENT_METHOD_CODES.ADVANCE_BALANCE,
  });

  assert.deepEqual(defaultFilter.methodCode, {
    $ne: PAYMENT_METHOD_CODES.ADVANCE_BALANCE,
  });
  assert.equal(advanceOnlyFilter.methodCode, "__NO_EXTERNAL_CASH_FLOW__");
});

test("extended analytics keeps advance account balances separate from immutable ledger flow", () => {
  const analytics = buildAdvanceBalanceAnalytics({
    accounts: [{ _id: "SAR", accountsCount: 2, availableAmount: 700, reservedAmount: 100 }],
    ledger: [
      { _id: { currency: "SAR", entryType: "TOP_UP", direction: "CREDIT" }, movementsCount: 1, amount: 1000 },
      { _id: { currency: "SAR", entryType: "BOOKING_DEBIT", direction: "DEBIT" }, movementsCount: 1, amount: 300 },
    ],
    timeSeries: [{ _id: { period: "2026-11", currency: "SAR", entryType: "TOP_UP", direction: "CREDIT" }, movementsCount: 1, amount: 1000 }],
  });
  assert.deepEqual(analytics.currentBalances, [{ currency: "SAR", accountsCount: 2, availableAmount: 700, reservedAmount: 100 }]);
  assert.deepEqual(analytics.topUps, [{ currency: "SAR", amount: 1000 }]);
  assert.deepEqual(analytics.bookingUsage, [{ currency: "SAR", amount: 300 }]);
  assert.deepEqual(analytics.timeSeries, [{ period: "2026-11", currency: "SAR", entryType: "TOP_UP", direction: "CREDIT", movementsCount: 1, amount: 1000 }]);
  assert.throws(() => normalizeExtendedAnalyticsFilters({ domain: "unknown" }), ({ field }) => field === "domain");
});

test("product rankings use only booked line snapshots, not duplicated booking totals", () => {
  const pipeline = buildProductAnalyticsAggregation({ isDeleted: false });
  assert.equal(pipeline[1].$unwind, "$pricing.lines");
  assert.equal(pipeline.at(-1).$limit, 100);
  assert.equal(pipeline.some((stage) => stage.$group?.salesValue), true);
});

test("customer analytics ranks the booking owner and excludes agents without attributing agent sales", () => {
  const rankingPipeline = buildCustomerBookingAnalyticsAggregation({ isDeleted: false });
  assert.equal(rankingPipeline[0].$match.user.$ne, null);
  assert.equal(rankingPipeline.some((stage) => stage.$lookup), true);
  assert.equal(rankingPipeline.some((stage) => stage.$match?.["party.commercialProfile.accountType"]?.$ne, "AGENT"), true);
  assert.equal(rankingPipeline.at(-1).$limit, 100);
  const bookingsRankingPipeline = buildCustomerBookingAnalyticsAggregation({ isDeleted: false }, "BOOKINGS");
  assert.deepEqual(bookingsRankingPipeline.at(-2).$sort, { bookingsCount: -1, bookingValue: -1 });
  const newCustomerPipeline = buildNewCustomerAnalyticsAggregation({
    dateFrom: new Date("2026-11-01T00:00:00.000Z"),
    dateTo: new Date("2026-11-30T23:59:59.999Z"),
  });
  assert.equal(newCustomerPipeline[0].$match["commercialProfile.accountType"].$ne, "AGENT");
  assert.equal(newCustomerPipeline.at(-1).$count, "count");
});

test("sales attribution separates booking value, external cash, refunds, and legacy records by currency", async () => {
  const bookingPipeline = buildSalesAttributionBookingAnalyticsAggregation({ isDeleted: false });
  const cashPipeline = buildSalesAttributionCashAnalyticsAggregation(
    { isDeleted: false, methodCode: { $ne: PAYMENT_METHOD_CODES.ADVANCE_BALANCE } },
    { dateFrom: new Date("2026-11-01T00:00:00.000Z"), dateTo: new Date("2026-11-30T23:59:59.999Z") },
  );
  assert.equal(bookingPipeline[1].$group.bookingsCount.$sum, 1);
  assert.deepEqual(bookingPipeline[1].$group.confirmedSales.$sum.$cond[0], {
    $in: ["$bookingStatus", ["confirmed", "completed"]],
  });
  assert.equal(cashPipeline.some((stage) => stage.$lookup), true);
  assert.deepEqual(cashPipeline[0].$match.methodCode, { $ne: PAYMENT_METHOD_CODES.ADVANCE_BALANCE });

  const bookingRows = [{
    _id: {
      channel: "AGENT",
      salesAgentUserId: "agent-1",
      salesAgentDisplayName: "Agent One",
      salesAgentEmail: "agent@example.test",
      currency: "SAR",
    },
    bookingsCount: 1,
    bookingValue: 100,
    confirmedBookingsCount: 1,
    confirmedSales: 100,
    cancelledBookingsCount: 0,
    cancelledBookingValue: 0,
  }, {
    _id: { channel: "UNATTRIBUTED", currency: "USD" },
    bookingsCount: 1,
    bookingValue: 25,
    confirmedBookingsCount: 1,
    confirmedSales: 25,
    cancelledBookingsCount: 0,
    cancelledBookingValue: 0,
  }];
  const cashRows = [{
    _id: {
      channel: "AGENT",
      salesAgentUserId: "agent-1",
      salesAgentDisplayName: "Agent One",
      salesAgentEmail: "agent@example.test",
      currency: "SAR",
    },
    grossCaptured: 100,
    confirmedRefunded: 20,
  }, {
    _id: { channel: "UNATTRIBUTED", currency: "USD" },
    grossCaptured: 25,
    confirmedRefunded: 0,
  }];
  const analytics = buildSalesAttributionAnalytics({ bookingRows, cashRows });
  assert.deepEqual(analytics.bookings.byChannel, [
    { channel: "AGENT", currency: "SAR", bookingsCount: 1, bookingValue: 100, confirmedBookingsCount: 1, confirmedSales: 100, cancelledBookingsCount: 0, cancelledBookingValue: 0 },
    { channel: "UNATTRIBUTED", currency: "USD", bookingsCount: 1, bookingValue: 25, confirmedBookingsCount: 1, confirmedSales: 25, cancelledBookingsCount: 0, cancelledBookingValue: 0 },
  ]);
  assert.equal(analytics.cashFlow.byAgent[0].netCollected, 80);
  assert.deepEqual(analytics.cashFlow.unattributed, [{
    channel: "UNATTRIBUTED",
    salesAgent: null,
    currency: "USD",
    grossCaptured: 25,
    confirmedRefunded: 0,
    netCollected: 25,
  }]);

  const service = createReportServiceLayer({
    now: new Date("2026-11-19T12:00:00.000Z"),
    aggregateSalesAttributionBookings: async () => bookingRows,
    aggregateSalesAttributionCash: async () => cashRows,
  });
  const response = await service.getExtendedAnalyticsService({
    domain: "SALES_ATTRIBUTION",
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
  });
  assert.equal(response.domain, "SALES_ATTRIBUTION");
  assert.equal(response.data.cashFlow.byAgent[0].salesAgent.userId, "agent-1");
  assert.match(response.definitions.excluded, /ADVANCE_BALANCE/);
});
