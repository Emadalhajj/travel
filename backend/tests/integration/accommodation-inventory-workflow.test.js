import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import express from "express";
import mongoose from "mongoose";

import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Inventory from "../../models/inventory-model.js";
import { upsertInventoryPeriod } from "../../controllers/inventory/inventory-controller.js";
import { searchPublicAccommodations } from "../../services/availability/accommodation-availability-service.js";
import {
  releaseInventory,
  reserveInventory,
} from "../../services/booking/inventory-service.js";

const testMongoUrl = process.env.INVENTORY_WORKFLOW_TEST_MONGO_URI;
const localMongo = (value) => /^mongodb:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(value || "");

const startInventoryEndpoint = async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { _id: new mongoose.Types.ObjectId() };
    next();
  });
  app.post("/inventory/period", upsertInventoryPeriod);
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode || 500).json({ code: error.code, message: error.message });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    endpoint: `http://127.0.0.1:${port}/inventory/period`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
};

test("isolated RoomType → Inventory period → public availability workflow persists and protects capacity", { timeout: 60_000 }, async (t) => {
  if (!testMongoUrl) {
    t.skip("Set INVENTORY_WORKFLOW_TEST_MONGO_URI to run the isolated MongoDB workflow");
    return;
  }
  if (!localMongo(testMongoUrl)) {
    t.skip("Workflow test accepts only an explicitly local MongoDB URI");
    return;
  }

  const dbName = `travel_ux06_inventory_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  let endpoint;
  try {
    await mongoose.connect(testMongoUrl, { dbName, serverSelectionTimeoutMS: 5_000 });
    endpoint = await startInventoryEndpoint();

    const hotel = await Hotel.create({
      nameAr: "فندق اختبار المخزون",
      nameEn: "Inventory Workflow Hotel",
      location: { city: { ar: "مكة", en: "Makkah" } },
      facilities: ["wifi", { nameAr: "مصلى", nameEn: "Prayer room" }],
      isActive: true,
    });
    const room = await RoomType.create({
      hotel: hotel._id,
      nameAr: "غرفة اختبار",
      nameEn: "Inventory Workflow Room",
      capacity: { maxAdults: 2, maxChildren: 0 },
      totalRooms: 3,
      pricing: { basePrice: 300, currency: "SAR" },
      amenities: ["tv", { nameAr: "ركن قراءة", nameEn: "Reading corner" }],
      isActive: true,
    });

    const saved = await fetch(endpoint.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        inventoryType: "roomType",
        itemId: String(room._id),
        startDate: "2031-06-10",
        endDate: "2031-06-13",
        total: 3,
        blocked: 0,
        isActive: true,
      }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((await saved.json()).data, {
      count: 3,
      startDate: "2031-06-10",
      endDate: "2031-06-13",
    });

    const rows = await Inventory.find({
      inventoryType: "roomType",
      itemId: room._id,
    }).sort({ date: 1 }).lean();
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((row) => row.available), [3, 3, 3]);

    const available = await searchPublicAccommodations({
      checkIn: "2031-06-10",
      checkOut: "2031-06-13",
      adults: 2,
      children: 0,
      roomsCount: 2,
    });
    assert.deepEqual(available.data.map((item) => String(item.roomTypeId)), [String(room._id)]);
    assert.deepEqual(available.data[0].hotel.facilities, ["wifi", { nameAr: "مصلى", nameEn: "Prayer room" }]);
    assert.deepEqual(available.data[0].amenities, ["tv", { nameAr: "ركن قراءة", nameEn: "Reading corner" }]);

    const reservation = {
      Inventory,
      inventoryType: "roomType",
      itemId: room._id,
      startDate: "2031-06-10",
      endDate: "2031-06-13",
      requested: 2,
    };
    const attempts = await Promise.allSettled([
      reserveInventory(reservation),
      reserveInventory(reservation),
    ]);
    assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(attempts.filter((result) => result.status === "rejected").length, 1);

    await releaseInventory({ ...reservation, released: 2 });
    const restoredRows = await Inventory.find({ inventoryType: "roomType", itemId: room._id })
      .sort({ date: 1 }).lean();
    assert.deepEqual(restoredRows.map((row) => [row.reserved, row.available]), [[0, 3], [0, 3], [0, 3]]);

    await Inventory.updateOne({ _id: rows[1]._id }, { $set: { isActive: false } });
    const unavailable = await searchPublicAccommodations({
      checkIn: "2031-06-10",
      checkOut: "2031-06-13",
      adults: 2,
      children: 0,
      roomsCount: 1,
    });
    assert.equal(unavailable.data.some((item) => String(item.roomTypeId) === String(room._id)), false);
  } finally {
    await endpoint?.close().catch(() => {});
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
});
