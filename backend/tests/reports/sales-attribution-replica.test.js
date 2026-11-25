import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { getExtendedAnalyticsService } from "../../services/reports/report-service.js";

const mongoUrl = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();
const databaseName = "travel_sales_attribution_analytics";
let connected = false;

const event = (type, amount, currency, operationKey) => ({
  operationKey,
  type,
  amount,
  currency,
  occurredAt: new Date("2026-11-15T10:00:00.000Z"),
  evidenceSource: "SYSTEM",
});

test("sales attribution aggregates composite bookings once and excludes internal balance settlement", { timeout: 60_000 }, async (t) => {
  if (!mongoUrl) return t.skip("CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set");

  await mongoose.connect(mongoUrl, { dbName: databaseName });
  connected = true;
  try {
    await mongoose.connection.dropDatabase();
    const [agentBookingId, legacyBookingId, ownerId, agentId] = Array.from(
      { length: 4 },
      () => new mongoose.Types.ObjectId(),
    );
    const createdAt = new Date("2026-11-12T10:00:00.000Z");
    await Booking.collection.insertMany([{
      _id: agentBookingId,
      bookingNumber: "SA-ATTR-AGENT-1",
      user: ownerId,
      bookingStatus: "completed",
      isDeleted: false,
      pricing: {
        total: 100,
        totalPrice: 100,
        currency: "SAR",
        lines: [{ sourceType: "PROGRAM", sourceId: "program-a", total: 60 }, { sourceType: "SERVICE", sourceId: "service-a", total: 40 }],
      },
      salesAttribution: {
        version: 1,
        channel: "AGENT",
        salesAgent: { userId: agentId, displayName: "Agent One", email: "agent@example.test" },
        bookingOwnerUserId: ownerId,
        recordCreatorUserId: agentId,
        capturedAt: createdAt,
      },
      createdAt,
      updatedAt: createdAt,
    }, {
      _id: legacyBookingId,
      bookingNumber: "SA-ATTR-LEGACY-1",
      user: ownerId,
      bookingStatus: "confirmed",
      isDeleted: false,
      pricing: { total: 25, totalPrice: 25, currency: "USD" },
      createdAt,
      updatedAt: createdAt,
    }]);
    await PaymentTransaction.collection.insertMany([{
      _id: new mongoose.Types.ObjectId(),
      booking: agentBookingId,
      purpose: "BOOKING_PAYMENT",
      methodCode: "CARD",
      currency: "SAR",
      isDeleted: false,
      financialEvents: [event("CAPTURE", 100, "SAR", "agent-capture"), event("REFUND", 20, "SAR", "agent-refund")],
      createdAt,
      updatedAt: createdAt,
    }, {
      _id: new mongoose.Types.ObjectId(),
      booking: agentBookingId,
      purpose: "BOOKING_PAYMENT",
      methodCode: "ADVANCE_BALANCE",
      currency: "SAR",
      isDeleted: false,
      financialEvents: [event("CAPTURE", 40, "SAR", "internal-settlement")],
      createdAt,
      updatedAt: createdAt,
    }, {
      _id: new mongoose.Types.ObjectId(),
      booking: legacyBookingId,
      purpose: "BOOKING_PAYMENT",
      methodCode: "CARD",
      currency: "USD",
      isDeleted: false,
      financialEvents: [event("CAPTURE", 25, "USD", "legacy-capture")],
      createdAt,
      updatedAt: createdAt,
    }, {
      _id: new mongoose.Types.ObjectId(),
      purpose: "BOOKING_PAYMENT",
      methodCode: "CARD",
      currency: "USD",
      isDeleted: false,
      financialEvents: [event("CAPTURE", 5, "USD", "unlinked-capture")],
      createdAt,
      updatedAt: createdAt,
    }]);

    const analytics = await getExtendedAnalyticsService({
      domain: "SALES_ATTRIBUTION",
      dateFrom: "2026-11-01",
      dateTo: "2026-11-30",
    });
    assert.deepEqual(analytics.data.bookings.byAgent, [{
      channel: "AGENT",
      salesAgent: { userId: String(agentId), displayName: "Agent One", email: "agent@example.test" },
      currency: "SAR",
      bookingsCount: 1,
      bookingValue: 100,
      confirmedBookingsCount: 1,
      confirmedSales: 100,
      cancelledBookingsCount: 0,
      cancelledBookingValue: 0,
    }]);
    assert.deepEqual(analytics.data.cashFlow.byAgent, [{
      channel: "AGENT",
      salesAgent: { userId: String(agentId), displayName: "Agent One", email: "agent@example.test" },
      currency: "SAR",
      grossCaptured: 100,
      confirmedRefunded: 20,
      netCollected: 80,
    }]);
    assert.deepEqual(analytics.data.cashFlow.unattributed, [{
      channel: "UNATTRIBUTED",
      salesAgent: null,
      currency: "USD",
      grossCaptured: 30,
      confirmedRefunded: 0,
      netCollected: 30,
    }]);
  } finally {
    if (connected) await mongoose.disconnect();
    connected = false;
  }
});
