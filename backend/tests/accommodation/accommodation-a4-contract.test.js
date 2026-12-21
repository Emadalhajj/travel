import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { updateHotelService } from "../../services/hotels/hotel-service.js";
import { updateRoomTypeService } from "../../services/hotels/room-type-service.js";
import { previewRoomTypeBookingPrice } from "../../services/hotels/room-type-preview-service.js";
import { createRoomTypeSchema, updateRoomTypeSchema } from "../../services/validators/roomType-validation.js";
import { normalizeBoolean } from "../../utils/generic/normalizeBoolean.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const entity = ({ images = ["/uploads/old.jpg"], attachments = [] } = {}) => ({
  _id: "507f1f77bcf86cd799439011",
  hotel: "507f1f77bcf86cd799439012",
  nameAr: "غرفة",
  nameEn: "Room",
  pricing: { basePrice: 100, currency: "SAR", pricingPeriods: [] },
  capacity: { maxAdults: 2, maxChildren: 0 },
  images,
  attachments,
  toObject() { return { ...this, toObject: undefined, save: undefined, populate: undefined }; },
  async save() { return this; },
  async populate() { return this; },
});

test("Hotel and RoomType toggle routes retain audit imports and registered paths", async () => {
  const hotelController = await read("../../controllers/hotels/hotel-controller.js");
  const roomController = await read("../../controllers/hotels/roomType-controller.js");
  const hotelRoutes = await read("../../routes/hotel/hotel-route.js");
  const roomRoutes = await read("../../routes/hotel/roomtype-route.js");
  for (const source of [hotelController, roomController]) {
    assert.ok(source.includes('import { createAuditLog }'));
    assert.ok(source.includes('AUDIT_ACTIONS'));
    assert.ok(source.includes('AUDIT_ENTITIES'));
  }
  assert.ok(hotelRoutes.includes('"/hotel/toggle/:id"'));
  assert.ok(roomRoutes.includes('"/room-types/toggle/:id"'));
});

test("Hotel save failure preserves old physical media", async () => {
  const hotel = entity();
  hotel.save = async () => { throw new Error("save failed"); };
  let deletes = 0;
  await assert.rejects(updateHotelService({
    hotelId: hotel._id,
    data: { nameAr: "فندق", nameEn: "Hotel", deleteImages: ["/uploads/old.jpg"] },
    dependencies: {
      findHotel: async () => hotel,
      assertUnique: async () => {},
      createAudit: async () => {},
      deleteImages: async () => { deletes += 1; },
      deleteAttachments: async () => {},
    },
  }), /save failed/);
  assert.equal(deletes, 0);
});

test("Hotel cleans removed media only after save and cleanup failure does not roll back DB state", async () => {
  const hotel = entity();
  let saved = false;
  hotel.save = async () => { saved = true; return hotel; };
  const result = await updateHotelService({
    hotelId: hotel._id,
    data: { nameAr: "فندق", nameEn: "Hotel", deleteImages: ["/uploads/old.jpg"] },
    dependencies: {
      findHotel: async () => hotel,
      assertUnique: async () => {},
      createAudit: async () => {},
      deleteImages: async () => { assert.equal(saved, true); throw new Error("cleanup failed"); },
      deleteAttachments: async () => {},
    },
  });
  assert.equal(result.images.includes("/uploads/old.jpg"), false);
});

test("RoomType save failure preserves old media and successful save cleans afterward", async () => {
  const failed = entity();
  failed.save = async () => { throw new Error("save failed"); };
  let deletes = 0;
  await assert.rejects(updateRoomTypeService({
    roomTypeId: failed._id,
    data: { hotel: failed.hotel, nameAr: "غرفة", nameEn: "Room", deleteImages: ["/uploads/old.jpg"] },
    dependencies: {
      findRoomType: async () => failed,
      validateDomain: async () => {},
      createAudit: async () => {},
      deleteImages: async () => { deletes += 1; },
    },
  }), /save failed/);
  assert.equal(deletes, 0);

  const saved = entity();
  let persisted = false;
  saved.save = async () => { persisted = true; return saved; };
  await updateRoomTypeService({
    roomTypeId: saved._id,
    data: { hotel: saved.hotel, nameAr: "غرفة", nameEn: "Room", deleteImages: ["/uploads/old.jpg"] },
    dependencies: {
      findRoomType: async () => saved,
      validateDomain: async () => {},
      createAudit: async () => {},
      deleteImages: async () => { assert.equal(persisted, true); throw new Error("cleanup failed"); },
    },
  });
  assert.equal(saved.images.includes("/uploads/old.jpg"), false);
});

test("editing a room without availability preserves existing periods", async () => {
  const room = entity();
  room.availability = { availablePeriods: [{ nameEn: "Existing", isActive: true }] };
  await updateRoomTypeService({
    roomTypeId: room._id,
    data: { hotel: room.hotel, nameAr: "غرفة", nameEn: "Room" },
    dependencies: { findRoomType: async () => room, validateDomain: async () => {}, createAudit: async () => {}, deleteImages: async () => {} },
  });
  assert.deepEqual(room.availability.availablePeriods, [{ nameEn: "Existing", isActive: true }]);
});

test("partial room update preserves omitted fields and accepts explicit zero and false", async () => {
  const room = entity();
  Object.assign(room, { totalRooms: 8, isActive: true, descriptionEn: "Keep me", pricingPolicy: { tax: { enabled: true, rate: 15, inclusive: true }, couponEligible: true } });
  const payload = { pricing: { basePrice: 0, discountPercent: 0 }, capacity: { maxChildren: 0 }, isActive: false, pricingPolicy: { tax: { rate: 0 } } };
  const { error, value } = updateRoomTypeSchema({ isArabic: false }).validate(payload);
  assert.equal(error, undefined);
  assert.deepEqual(value, payload);
  await updateRoomTypeService({ roomTypeId: room._id, data: value, dependencies: {
    findRoomType: async () => room, validateDomain: async () => {}, createAudit: async () => {},
  } });
  assert.equal(room.pricing.basePrice, 0);
  assert.equal(room.pricing.currency, "SAR");
  assert.equal(room.pricing.discountPercent, 0);
  assert.equal(room.totalRooms, 8);
  assert.equal(room.isActive, false);
  assert.equal(room.capacity.maxAdults, 2);
  assert.equal(room.descriptionEn, "Keep me");
  assert.deepEqual(room.pricingPolicy.tax, { enabled: true, rate: 0, inclusive: true });
  assert.equal(room.pricingPolicy.couponEligible, true);
  assert.equal(normalizeBoolean("true"), true);
  assert.equal(normalizeBoolean("false"), false);
});

test("room availability dates are validated on create and update; period entries require both dates", async () => {
  const period = { startDate: "2030-02-03", endDate: "2030-02-02" };
  const create = { hotel: "507f1f77bcf86cd799439012", nameAr: "غرفة", nameEn: "Room", pricing: { basePrice: 100 }, availability: { availablePeriods: [period] } };
  assert.ok(createRoomTypeSchema({ isArabic: false }).validate(create).error);
  assert.ok(updateRoomTypeSchema({ isArabic: false }).validate({ availability: { availablePeriods: [period] } }).error);
  assert.ok(updateRoomTypeSchema({ isArabic: false }).validate({ availability: { availablePeriods: [{ endDate: "2030-02-02" }] } }).error);
  assert.equal(updateRoomTypeSchema({ isArabic: false }).validate({ availability: { availablePeriods: [{ startDate: "2030-02-02", endDate: "2030-02-02" }] } }).error, undefined);
  const room = entity();
  await assert.rejects(updateRoomTypeService({ roomTypeId: room._id, data: { availability: { availablePeriods: [period] } }, dependencies: {
    findRoomType: async () => room, validateDomain: async () => {}, createAudit: async () => {},
  } }), ({ message }) => message === "AVAILABILITY_PERIOD_INVALID");
});

test("Admin preview delegates roomsCount and stay to the authoritative quote", async () => {
  let receivedDraft;
  const quote = { totalPrice: 900, breakdown: { nights: 3, roomsCount: 2 } };
  const result = await previewRoomTypeBookingPrice({
    roomTypeId: "507f1f77bcf86cd799439011",
    checkIn: "2030-10-10",
    checkOut: "2030-10-13",
    roomsCount: 2,
    adults: 4,
    children: 1,
    dependencies: {
      findRoomType: async () => entity(),
      checkAvailability: async ({ requestedRooms }) => ({ canBook: true, requestedRooms }),
      buildQuote: async ({ draft }) => { receivedDraft = draft; return quote; },
    },
  });
  assert.equal(receivedDraft.hotel.roomsCount, 2);
  assert.equal(receivedDraft.hotel.checkIn, "2030-10-10");
  assert.equal(receivedDraft.hotel.checkOut, "2030-10-13");
  assert.equal(result.pricing, quote);
  assert.equal(result.availability.requestedRooms, 2);
});
