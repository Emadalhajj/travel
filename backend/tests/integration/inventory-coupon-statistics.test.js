import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Inventory from "../../models/inventory-model.js";
import Coupon from "../../models/pricing/coupon-model.js";
import Booking from "../../models/booking/booking-model.js";
import { getInventoryPeriods } from "../../controllers/inventory/inventory-controller.js";
import { getCoupon, getCouponBookings, listCoupons } from "../../services/pricing/coupon-admin-service.js";

test("replica set: hotel inventory search and confirmed coupon booking statistics", { timeout: 120000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY && !process.env.ATLAS_TEST_URI) return t.skip("Set TEST_MONGOD_BINARY or ATLAS_TEST_URI");
  const replica = process.env.ATLAS_TEST_URI ? null : await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 } });
  const dbName = `tr_test_search_stats_${Date.now()}_${process.pid}`;
  try {
    await mongoose.connect(process.env.ATLAS_TEST_URI || replica.getUri(), { dbName });
    await Promise.all([Hotel.init(), RoomType.init(), Inventory.init(), Coupon.init(), Booking.init()]);
    const hotelId = new mongoose.Types.ObjectId();
    const roomId = new mongoose.Types.ObjectId();
    const otherRoomId = new mongoose.Types.ObjectId();
    await Hotel.collection.insertOne({ _id: hotelId, nameAr: "فندق النور", nameEn: "Al Noor Hotel" });
    await RoomType.collection.insertMany([{ _id: roomId, hotel: hotelId, nameAr: "غرفة ملكية", nameEn: "Royal Room" }, { _id: otherRoomId, hotel: hotelId, nameAr: "غرفة ثانية", nameEn: "Second Room" }]);
    await Inventory.collection.insertMany([roomId, otherRoomId].flatMap((itemId) => [1, 2].map((day) => ({ inventoryType: "roomType", itemId, date: new Date(2027, 0, day), total: 4, reserved: 0, blocked: 0, available: 4, isActive: true }))));
    const request = (query) => new Promise((resolve, reject) => getInventoryPeriods({ query }, { status() { return this; }, json: resolve }, reject));
    for (const search of ["النور", "noor", "Royal"]) {
      const result = await request({ search, inventoryType: "roomType", startDate: "2027-01-01", endDate: "2027-01-02", page: "1", limit: "1" });
      assert.equal(result.total, search === "Royal" ? 1 : 2);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0].daysCount, 1);
      if (search !== "Royal") assert.equal((await request({ search, inventoryType: "roomType", page: "2", limit: "1" })).data.length, 1);
      assert.equal((await request({ search, inventoryType: "visa" })).total, 0);
    }
    const couponId = new mongoose.Types.ObjectId();
    const otherCouponId = new mongoose.Types.ObjectId();
    await Coupon.collection.insertOne({ _id: couponId, code: "STATS", isDeleted: false, usageCount: 9, usageRecords: [{ state: "CLAIMED" }] });
    await Coupon.collection.insertOne({ _id: otherCouponId, code: "OTHER", isDeleted: false });
    const pricing = { coupon: { couponId, applied: true }, couponDiscountAmount: 10, total: 100, currency: "SAR" };
    await Booking.collection.insertMany([
      { bookingStatus: "confirmed", pricing },
      { bookingStatus: "completed", pricing: { ...pricing, coupon: { couponId: String(couponId), applied: true } } },
      { bookingStatus: "cancelled", confirmedAt: new Date(), paymentStatus: "refunded", pricing },
      { bookingStatus: "cancelled", pricing },
      { bookingStatus: "pending", pricing },
      { bookingStatus: "confirmed", pricing: { coupon: { couponId, applied: false }, couponDiscountAmount: 10 } },
      { bookingStatus: "confirmed", pricing: { coupon: { couponId, applied: true }, couponDiscountAmount: 0 } },
      { bookingStatus: "confirmed", pricing: { ...pricing, coupon: { couponId: otherCouponId, applied: true } } },
    ].map((booking, index) => ({ ...booking, bookingNumber: `TEST-${index}` })));
    assert.equal((await getCoupon(couponId)).usageCount, 3);
    assert.equal((await listCoupons({ query: { search: "STATS" } })).items[0].usageCount, 3);
    const report = await getCouponBookings(couponId, { limit: 2 });
    assert.equal(report.total, 3);
    assert.equal(report.items.length, 2);
    assert.deepEqual(Object.fromEntries(report.statuses.map(({ _id, count }) => [_id, count])), { confirmed: 1, completed: 1, cancelled: 1 });
    assert.deepEqual(report.totals.map(({ _id, count, total, discount }) => ({ _id, count, total, discount })), [{ _id: "SAR", count: 3, total: 300, discount: 30 }]);
    assert.equal((await getCouponBookings(couponId, { page: 2, limit: 2 })).items.length, 1);
    assert.equal((await getCouponBookings(couponId, { status: "cancelled" })).total, 1);
    assert.equal((await getCouponBookings(couponId, { search: "TEST-0" })).total, 1);
    assert.equal((await getCouponBookings(couponId, { search: "TEST-.*" })).total, 0);
    const otherReport = await getCouponBookings(otherCouponId);
    assert.equal(otherReport.total, 1);
    assert.equal(otherReport.items[0].bookingNumber, "TEST-7");
    assert.deepEqual(otherReport.statuses.map(({ _id, count }) => ({ _id, count })), [{ _id: "confirmed", count: 1 }]);
    assert.equal((await Coupon.collection.findOne({ _id: couponId })).usageCount, 9);
  } finally {
    if (mongoose.connection.readyState) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
    if (replica) await replica.stop();
  }
});
