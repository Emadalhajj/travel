import assert from "node:assert/strict";
import test from "node:test";

import { USER_ROLES } from "../../constants/auth/roles.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import {
  BOOKING_360_AUDIT_SELECT,
  BOOKING_360_HOLD_SELECT,
  BOOKING_360_SELECT,
  bookingOperationsRepository,
  buildOperationsBookingFilter,
  createBookingOperationsServiceLayer,
  deriveAttentionRequired,
  normalizeOperationsPagination,
} from "../../services/operations/booking-operations-service.js";
import { OPERATIONS_READ_ROLES } from "../../routes/operations/booking-operations-route.js";

const bookingId = "507f1f77bcf86cd799439011";
const paymentId = "507f191e810c19729de860ea";
const actor = {
  _id: "507f191e810c19729de860eb",
  firstName: "Admin",
  role: USER_ROLES.ADMIN,
};

const repository = (overrides = {}) => ({
  getBooking: async () => ({
    _id: bookingId,
    bookingNumber: "BK-000001",
    bookingStatus: "confirmed",
    paymentStatus: "paid",
    customer: { name: "Customer" },
    pilgrims: [
      {
        firstNameAr: "محمد",
        lastNameAr: "علي",
        passportNumber: "P123",
        nationality: "SA",
        passportImage: "/private/passport.jpg",
        mobile: "0500000000",
      },
    ],
    serviceType: "VISA",
    fulfillment: {
      status: "in_progress",
      currentStep: "DOCUMENTS_REVIEW",
      serviceType: "VISA",
    },
    bookingItems: {
      visa: {
        itemId: "507f191e810c19729de860ff",
        nameAr: "تأشيرة",
        status: "requested",
        internalCredential: "must-not-leak",
      },
    },
    pricing: { totalPrice: 100, currency: "SAR" },
    createdAt: new Date("2026-08-01T00:00:00Z"),
  }),
  getPayments: async (requestedBookingId) => {
    assert.equal(requestedBookingId, bookingId);
    return [
      {
        _id: paymentId,
        booking: bookingId,
        methodCode: PAYMENT_METHOD_CODES.CARD,
        status: PAYMENT_TRANSACTION_STATUSES.CAPTURED,
        amount: 100,
        currency: "SAR",
        metadata: { accessToken: "must-not-leak" },
        gatewayResponse: { secret: "must-not-leak" },
        events: [],
        createdAt: new Date("2026-08-02T00:00:00Z"),
      },
    ];
  },
  getTimeline: async () => [
    {
      _id: "2",
      action: "second",
      createdAt: new Date("2026-08-03T00:00:00Z"),
      performedBy: actor,
    },
    {
      _id: "1",
      action: "first",
      createdAt: new Date("2026-08-01T00:00:00Z"),
      performedBy: actor,
    },
  ],
  getAudit: async ({ bookingId: requestedBookingId, paymentIds }) => {
    assert.equal(requestedBookingId, bookingId);
    assert.deepEqual(paymentIds, [paymentId]);
    return [
      {
        entity: AUDIT_ENTITIES.BOOKING,
        entityId: bookingId,
        after: { password: "hidden" },
        createdAt: new Date("2026-08-01T00:00:00Z"),
      },
      {
        entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
        entityId: paymentId,
        metadata: { apiKey: "hidden" },
        createdAt: new Date("2026-08-02T00:00:00Z"),
      },
    ];
  },
  getLatestInventoryHold: async () => null,
  ...overrides,
});

test("admin Booking 360 contains only linked payments and booking plus payment audit", async () => {
  const service = createBookingOperationsServiceLayer(repository());
  const result = await service.getBookingOperationsDetailsService({
    bookingId,
  });
  assert.equal(result.booking.id, bookingId);
  assert.deepEqual(
    result.payments.map((payment) => payment.id),
    [paymentId],
  );
  assert.deepEqual(
    result.audit.map((entry) => entry.entity),
    [AUDIT_ENTITIES.BOOKING, AUDIT_ENTITIES.PAYMENT_TRANSACTION],
  );
});

test("missing booking returns 404", async () => {
  const service = createBookingOperationsServiceLayer(
    repository({ getBooking: async () => null }),
  );
  await assert.rejects(
    service.getBookingOperationsDetailsService({ bookingId }),
    ({ statusCode, field }) => statusCode === 404 && field === "bookingId",
  );
});

test("timeline is chronological and actors use real User fields", async () => {
  const service = createBookingOperationsServiceLayer(repository());
  const result = await service.getBookingOperationsDetailsService({
    bookingId,
  });
  assert.deepEqual(
    result.timeline.map((entry) => entry.action),
    ["first", "second"],
  );
  assert.equal(result.timeline[0].performedBy.firstName, "Admin");
});

test("Booking 360 queries use explicit projections and request only the latest hold", () => {
  const bookingQuery = bookingOperationsRepository.getBooking(bookingId);
  assert.deepEqual(
    Object.keys(bookingQuery.projection()).sort(),
    BOOKING_360_SELECT.split(" ").sort(),
  );

  const auditQuery = bookingOperationsRepository.getAudit({
    bookingId,
    paymentIds: [paymentId],
  });
  assert.deepEqual(
    Object.keys(auditQuery.projection()).sort(),
    BOOKING_360_AUDIT_SELECT.split(" ").sort(),
  );
  assert.equal("ip" in auditQuery.projection(), false);
  assert.equal("userAgent" in auditQuery.projection(), false);

  const holdQuery = bookingOperationsRepository.getLatestInventoryHold([
    paymentId,
  ]);
  assert.equal(holdQuery.op, "findOne");
  assert.deepEqual(holdQuery.getOptions().sort, { createdAt: -1 });
  assert.deepEqual(
    Object.keys(holdQuery.projection()).sort(),
    BOOKING_360_HOLD_SELECT.split(" ").sort(),
  );
});

test("Booking 360 returns the selected latest hold with its operational reservations", async () => {
  const latestHold = {
    _id: "507f191e810c19729de860ec",
    status: "active",
    isActive: true,
    expiresAt: new Date("2026-08-04T00:00:00Z"),
    inventoryReservations: [
      {
        _id: "507f191e810c19729de860ed",
        inventoryType: "program",
        itemId: "507f191e810c19729de860ee",
        quantity: 2,
      },
    ],
    programReservation: { quantity: 2 },
    internalRetryCount: 9,
  };
  const service = createBookingOperationsServiceLayer(
    repository({
      getLatestInventoryHold: async () => latestHold,
    }),
  );
  const result = await service.getBookingOperationsDetailsService({
    bookingId,
  });

  assert.equal(result.inventory.hold.id, latestHold._id);
  assert.equal(result.inventory.reservations[0].quantity, 2);
  assert.deepEqual(result.inventory.programReservation, { quantity: 2 });
  assert.equal(JSON.stringify(result).includes("internalRetryCount"), false);
});

test("Booking 360 audit keeps before, after and metadata while excluding request internals", async () => {
  const service = createBookingOperationsServiceLayer(
    repository({
      getAudit: async () => [
        {
          action: "update",
          entity: AUDIT_ENTITIES.BOOKING,
          entityId: bookingId,
          before: { bookingStatus: "pending" },
          after: { bookingStatus: "confirmed" },
          metadata: { reason: "verified" },
          ip: "127.0.0.1",
          userAgent: "internal-agent",
          createdAt: new Date("2026-08-02T00:00:00Z"),
        },
      ],
    }),
  );
  const result = await service.getBookingOperationsDetailsService({
    bookingId,
  });

  assert.deepEqual(result.audit[0].before, { bookingStatus: "pending" });
  assert.deepEqual(result.audit[0].after, { bookingStatus: "confirmed" });
  assert.deepEqual(result.audit[0].metadata, { reason: "verified" });
  assert.equal("ip" in result.audit[0], false);
  assert.equal("userAgent" in result.audit[0], false);
});

test("operations response does not expose raw provider data or audit secrets", async () => {
  const service = createBookingOperationsServiceLayer(repository());
  const result = await service.getBookingOperationsDetailsService({
    bookingId,
  });
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("must-not-leak"), false);
  assert.equal(serialized.includes('"password":"hidden"'), false);
  assert.equal(serialized.includes('"apiKey":"hidden"'), false);
  assert.equal(result.audit[0].after.password, "[REDACTED]");
  assert.deepEqual(result.booking.fulfillment.workflow, [
    "REQUEST_RECEIVED",
    "DOCUMENTS_REVIEW",
    "APPLICATION_SUBMITTED",
    "UNDER_PROCESSING",
    "VISA_ISSUED",
    "DELIVERED",
  ]);
  assert.equal(result.booking.pilgrims[0].passportNumber, "P123");
  assert.equal("passportImage" in result.booking.pilgrims[0], false);
  assert.equal("mobile" in result.booking.pilgrims[0], false);
  assert.equal(result.booking.bookedServices[0].type, "visa");
  assert.equal(
    JSON.stringify(result.booking.bookedServices).includes("must-not-leak"),
    false,
  );
  assert.equal("bookingItems" in result.booking, false);
});

test("pagination is bounded and operational filters are validated", () => {
  assert.deepEqual(normalizeOperationsPagination({ page: -1, limit: 5000 }), {
    page: 1,
    limit: 100,
  });
  const filter = buildOperationsBookingFilter({
    bookingStatus: "confirmed",
    paymentStatus: "paid",
    paymentMethod: PAYMENT_METHOD_CODES.CARD,
    fulfillmentStatus: "in_progress",
    paymentMethodBookingIds: [bookingId],
    dateFrom: "2026-08-01",
    dateTo: "2026-08-20",
    search: "BK-000001",
  });
  assert.equal(filter.bookingStatus, "confirmed");
  assert.equal(filter.paymentStatus, "paid");
  assert.equal(filter["fulfillment.status"], "in_progress");
  assert.equal(filter.createdAt.$lte.toISOString(), "2026-08-20T23:59:59.999Z");
  assert.equal(filter.$and.length, 2);
  assert.throws(
    () => buildOperationsBookingFilter({ bookingStatus: "unknown" }),
    ({ field }) => field === "bookingStatus",
  );
  assert.throws(
    () => buildOperationsBookingFilter({ fulfillmentStatus: "unknown" }),
    ({ field }) => field === "fulfillmentStatus",
  );
});

test("operations list applies filters, bounded pagination and derived attention", async () => {
  let receivedQuery = null;
  const service = createBookingOperationsServiceLayer(
    repository({
      findBookingIdsByPaymentMethod: async () => [bookingId],
      listBookings: async (query) => {
        receivedQuery = query;
        return [
          {
            _id: bookingId,
            bookingNumber: "BK-000001",
            bookingStatus: "confirmed",
            paymentStatus: "pending",
            serviceType: "VISA",
            fulfillment: {
              status: "action_required",
              currentStep: "DOCUMENTS_REVIEW",
              serviceType: "VISA",
            },
            cancellationDecision: {
              reviewStatus: "PENDING_REVIEW",
              settlementStatus: "NOT_STARTED",
              requestedAt: new Date("2026-08-10T02:00:00Z"),
            },
            createdAt: new Date("2026-08-10T00:00:00Z"),
          },
        ];
      },
      countBookings: async () => 1,
      getPaymentSummaries: async () => [
        {
          _id: paymentId,
          booking: bookingId,
          methodCode: PAYMENT_METHOD_CODES.CARD,
          status: PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
          createdAt: new Date("2026-08-10T01:00:00Z"),
        },
      ],
    }),
  );
  const result = await service.listBookingOperationsService({
    bookingStatus: "confirmed",
    paymentMethod: PAYMENT_METHOD_CODES.CARD,
    dateFrom: "2026-08-01",
    dateTo: "2026-08-20",
    page: 1,
    limit: 1000,
  });
  assert.equal(receivedQuery.limit, 100);
  assert.equal(receivedQuery.filter.bookingStatus, "confirmed");
  assert.equal(result.items[0].attentionRequired, true);
  assert.equal(result.items[0].fulfillment.status, "action_required");
  assert.equal(result.items[0].fulfillment.progress, 33);
  assert.equal(
    result.items[0].cancellationReview.reviewStatus,
    "PENDING_REVIEW",
  );
  assert.equal("pilgrims" in result.items[0], false);
  assert.equal(result.pagination.total, 1);
});

test("payment attention cases remain flagged and in-progress fulfillment alone does not", () => {
  assert.equal(
    deriveAttentionRequired({
      booking: { paymentStatus: "paid" },
      payments: [{ status: PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING }],
    }),
    true,
  );
  assert.equal(
    deriveAttentionRequired({
      booking: { bookingStatus: "cancelled", paymentStatus: "paid" },
      payments: [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }],
    }),
    true,
  );
  assert.equal(
    deriveAttentionRequired({
      booking: { paymentStatus: "paid", fulfillment: { status: "failed" } },
      payments: [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }],
    }),
    true,
  );
  assert.equal(
    deriveAttentionRequired({
      booking: {
        paymentStatus: "paid",
        fulfillment: { status: "in_progress" },
      },
      payments: [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }],
    }),
    false,
  );
});

test("pending cancellation review and unresolved approved settlement require attention", () => {
  assert.equal(
    deriveAttentionRequired({
      booking: {
        paymentStatus: "paid",
        cancellationDecision: { reviewStatus: "PENDING_REVIEW" },
      },
      payments: [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }],
    }),
    true,
  );
  assert.equal(
    deriveAttentionRequired({
      booking: {
        paymentStatus: "paid",
        cancellationDecision: {
          reviewStatus: "APPROVED",
          settlementStatus: "REFUND_FAILED",
        },
      },
      payments: [{ status: PAYMENT_TRANSACTION_STATUSES.CAPTURED }],
    }),
    true,
  );
});

test("operations routes allow admin and super admin and forbid user", () => {
  assert.equal(OPERATIONS_READ_ROLES.includes(USER_ROLES.ADMIN), true);
  assert.equal(OPERATIONS_READ_ROLES.includes(USER_ROLES.SUPER_ADMIN), true);
  assert.equal(OPERATIONS_READ_ROLES.includes(USER_ROLES.USER), false);
});
