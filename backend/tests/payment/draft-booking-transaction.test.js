import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";

import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import { convertDraftToBooking } from "../../services/draft-bookings/draft-booking-service.js";

const mongoUrl = String(process.env.CREDIT_SESSION_TEST_MONGO_URL || "").trim();
const databaseName = "travel_credit_pre_b_conversion";
let connected = false;

const createDraft = async ({ salesAttribution = undefined } = {}) => DraftBooking.create({
  bookingContext: "SERVICE",
  serviceType: "EXTRA_SERVICE",
  user: new mongoose.Types.ObjectId(),
  customer: {
    name: "Transaction fixture",
    email: "transaction@example.test",
    phone: "0500000000",
    nationality: "SA",
  },
  travelers: [],
  pricing: {
    version: 2,
    subtotal: 100,
    taxableAmount: 100,
    total: 100,
    totalPrice: 100,
    currency: "SAR",
  },
  data: {},
  status: "draft",
  ...(salesAttribution ? { salesAttribution } : {}),
});

const withSession = async (work) => {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
};

test("draft conversion commits atomically, rolls back, and is idempotent on a real replica set", { timeout: 60_000 }, async (t) => {
  if (!mongoUrl) return t.skip("CREDIT_SESSION_TEST_MONGO_URL must target an isolated local replica set");

  await mongoose.connect(mongoUrl, { dbName: databaseName });
  connected = true;
  try {
    await mongoose.connection.dropDatabase();
    await Promise.all([Booking.init(), DraftBooking.init()]);

    const committedDraft = await createDraft({
      salesAttribution: {
        version: 1,
        channel: "AGENT",
        salesAgent: {
          userId: new mongoose.Types.ObjectId(),
          displayName: "Transaction Agent",
          email: "agent@example.test",
        },
        bookingOwnerUserId: new mongoose.Types.ObjectId(),
        recordCreatorUserId: new mongoose.Types.ObjectId(),
        capturedAt: new Date("2026-11-19T08:00:00.000Z"),
      },
    });
    let committed;
    await withSession(async (session) => {
      committed = await convertDraftToBooking({
        draftId: committedDraft._id,
        userId: committedDraft.user,
        session,
      });
    });
    assert.ok(committed.booking?._id);
    assert.equal(await Booking.countDocuments({ sourceDraft: committedDraft._id }), 1);
    assert.equal((await DraftBooking.findById(committedDraft._id)).status, "completed");
    assert.deepEqual(
      (await Booking.findById(committed.booking._id).lean()).salesAttribution,
      (await DraftBooking.findById(committedDraft._id).lean()).salesAttribution,
    );

    const rollbackDraft = await createDraft();
    await assert.rejects(() => withSession(async (session) => {
      await convertDraftToBooking({
        draftId: rollbackDraft._id,
        userId: rollbackDraft.user,
        session,
      });
      throw new Error("force transaction rollback");
    }), /force transaction rollback/);
    assert.equal(await Booking.countDocuments({ sourceDraft: rollbackDraft._id }), 0);
    assert.equal((await DraftBooking.findById(rollbackDraft._id)).status, "draft");

    const concurrentDraft = await createDraft();
    const attempts = await Promise.allSettled([1, 2].map(() => withSession((session) =>
      convertDraftToBooking({
        draftId: concurrentDraft._id,
        userId: concurrentDraft.user,
        session,
      }),
    )));
    assert.equal(attempts.filter((result) => result.status === "rejected").length, 0);
    assert.equal(await Booking.countDocuments({ sourceDraft: concurrentDraft._id }), 1);
    assert.equal((await DraftBooking.findById(concurrentDraft._id)).status, "completed");
  } finally {
    if (connected) await mongoose.disconnect();
    connected = false;
  }
});
