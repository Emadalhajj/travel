import assert from "node:assert/strict";
import test from "node:test";

import { deleteHotelService } from "../../services/hotels/hotel-service.js";
import { deleteRoomTypeService } from "../../services/hotels/room-type-service.js";

const document = (id) => ({
  _id: id,
  isDeleted: false,
  toObject() { return { _id: this._id, isDeleted: this.isDeleted }; },
});

const noAudit = async () => {};
const softDelete = async ({ document: target }) => { target.isDeleted = true; };

const roomDependencies = (overrides = {}) => ({
  findRoomType: async () => document("room-1"),
  hasActiveHold: async () => false,
  hasReservedInventory: async () => false,
  hasActiveDraft: async () => false,
  hasActiveBooking: async () => false,
  softDelete,
  createAudit: noAudit,
  ...overrides,
});

const hotelDependencies = (overrides = {}) => ({
  findHotel: async () => document("hotel-1"),
  hasActiveRoomType: async () => false,
  hasActiveDraft: async () => false,
  hasActiveBooking: async () => false,
  hasActiveProgram: async () => false,
  softDelete,
  createAudit: noAudit,
  ...overrides,
});

for (const [name, dependency, code] of [
  ["active hold", "hasActiveHold", "ROOM_TYPE_DELETE_ACTIVE_HOLD"],
  ["reserved inventory", "hasReservedInventory", "ROOM_TYPE_DELETE_RESERVED_INVENTORY"],
  ["active draft", "hasActiveDraft", "ROOM_TYPE_DELETE_ACTIVE_DRAFT"],
  ["active booking", "hasActiveBooking", "ROOM_TYPE_DELETE_ACTIVE_BOOKING"],
]) {
  test(`RoomType delete rejects ${name}`, async () => {
    await assert.rejects(
      deleteRoomTypeService({
        roomTypeId: "room-1",
        dependencies: roomDependencies({ [dependency]: async () => true }),
      }),
      ({ message, statusCode }) => message === code && statusCode === 409,
    );
  });
}

test("RoomType soft deletes when only historical references exist", async () => {
  const room = await deleteRoomTypeService({
    roomTypeId: "room-1",
    dependencies: roomDependencies(),
  });
  assert.equal(room.isDeleted, true);
});

for (const [name, dependency, code] of [
  ["active child RoomType", "hasActiveRoomType", "HOTEL_DELETE_ACTIVE_ROOM_TYPES"],
  ["active draft", "hasActiveDraft", "HOTEL_DELETE_ACTIVE_DRAFT"],
  ["active booking", "hasActiveBooking", "HOTEL_DELETE_ACTIVE_BOOKING"],
  ["active program", "hasActiveProgram", "HOTEL_DELETE_ACTIVE_PROGRAM"],
]) {
  test(`Hotel delete rejects ${name}`, async () => {
    await assert.rejects(
      deleteHotelService({
        hotelId: "hotel-1",
        dependencies: hotelDependencies({ [dependency]: async () => true }),
      }),
      ({ message, statusCode }) => message === code && statusCode === 409,
    );
  });
}

test("Hotel soft deletes without cascading when only historical references exist", async () => {
  const hotel = await deleteHotelService({
    hotelId: "hotel-1",
    dependencies: hotelDependencies(),
  });
  assert.equal(hotel.isDeleted, true);
});
