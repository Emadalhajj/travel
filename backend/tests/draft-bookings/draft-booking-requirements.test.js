import assert from "node:assert/strict";
import test from "node:test";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import { updateDraftBookingValidation } from "../../services/validators/draft-bookings/draft-booking-validation.js";

import {
  draftRequiresTravelers,
  updateDraftBooking,
  updateDraftCartService,
  validateRequiredDraftDocuments,
} from "../../services/draft-bookings/draft-booking-service.js";

test("visa documents require both passport and personal photo without changing non-visa requirements", () => {
  assert.throws(() => validateRequiredDraftDocuments({ travelers: [{ passportImage: "/passport" }], requireVisaPhoto: true }), ({ code }) => code === "TRAVELER_PERSONAL_PHOTO_REQUIRED");
  assert.doesNotThrow(() => validateRequiredDraftDocuments({ travelers: [{ passportImage: "/passport", personalPhoto: "/photo" }], requireVisaPhoto: true }));
  assert.doesNotThrow(() => validateRequiredDraftDocuments({ travelers: [{ passportImage: "/passport" }] }));
});

test("cart rejects a visa mixed with hotel, manual trip and extras until the full contract supports it", async () => {
  const id = "507f1f77bcf86cd799439011";
  const original = DraftBooking.findOne;
  DraftBooking.findOne = () => ({ select: () => ({ lean: async () => ({ __v: 0, data: {} }) }) });
  try {
  await assert.rejects(
    () => updateDraftCartService({
      draftId: id,
      userId: id,
      expectedVersion: 0,
      travelersCount: 1,
      items: [
        { type: "ROOM_TYPE", productId: id },
        { type: "TRIP_DEPARTURE", productId: id, tripId: id },
        { type: "VISA", productId: id },
        { type: "EXTRA_SERVICE", productId: id },
      ],
    }, { experimentalVisaCart: false }),
    ({ code }) => code === "DRAFT_UNSUPPORTED_COMBINATION",
  );
  } finally { DraftBooking.findOne = original; }
});

test("explicit draft version rejects stale or malformed updates before mutation", async () => {
  const original = DraftBooking.findOne;
  DraftBooking.findOne = async () => ({ _id: "draft", user: "owner", status: "draft", __v: 4 });
  try {
    for (const expectedVersion of [3, -1, "4", null]) {
      await assert.rejects(() => updateDraftBooking({ draftId: "draft", userId: "owner", data: {}, expectedVersion }), ({ code }) => code === "DRAFT_CONCURRENT_UPDATE");
    }
    await assert.rejects(() => updateDraftBooking({ draftId: "draft", userId: "other", data: {}, expectedVersion: 3 }), ({ code }) => code === "DRAFT_UPDATE_FORBIDDEN");
  } finally { DraftBooking.findOne = original; }
});

test("customer nationality may be absent or empty in draft validation and model", () => {
  for (const customer of [{ name: "Customer" }, { name: "Customer", nationality: "" }]) {
    const payload = { customer };
    assert.equal(updateDraftBookingValidation.validate(payload).error, undefined);
    const draft = new DraftBooking({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: "507f1f77bcf86cd799439011", customer });
    assert.equal(draft.validateSync(), undefined);
  }
});

test("extra-service booking does not require travelers", () => {
  assert.equal(
    draftRequiresTravelers({
      bookingContext: "SERVICE",
      serviceType: "EXTRA_SERVICE",
    }),
    false,
  );
});

test("a visa inside a mixed draft requires travelers even when the primary service is extra service", () => {
  for (const key of ["selectedProducts", "selectedProductsList"]) {
    assert.equal(draftRequiresTravelers({ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", data: { [key]: [{ type: "visa", productId: "507f1f77bcf86cd799439011" }] } }), true);
  }
});

test("traveler-based service bookings still require travelers", () => {
  for (const serviceType of [
    "FLIGHT",
    "TRIP",
    "HOTEL",
    "TRANSPORT",
    "VISA",
    "ZIYARAT",
  ]) {
    assert.equal(
      draftRequiresTravelers({
        bookingContext: "SERVICE",
        serviceType,
      }),
      true,
      serviceType,
    );
  }
});

test("package bookings still require travelers", () => {
  assert.equal(
    draftRequiresTravelers({
      bookingContext: "CUSTOM_PACKAGE",
    }),
    true,
  );
  assert.equal(
    draftRequiresTravelers({
      bookingContext: "READY_PACKAGE",
    }),
    true,
  );
});
