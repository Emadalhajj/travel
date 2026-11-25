import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import express from "express";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import Hotel from "../../models/hotels/hotel-model.js";
import { errorHandler } from "../../middleware/errorHandler.js";
import hotelRoute from "../../routes/hotel/hotel-route.js";

let mongo;
let baseUrl;
let httpServer;

const request = async (path) => {
  const response = await fetch(`${baseUrl}${path}`);
  return { response, body: await response.json() };
};

test.before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { systemBinary: "C:\\Users\\User\\.cache\\mongodb-binaries\\mongod-x64-win32-8.2.6.exe" },
    instance: { launchTimeout: 30_000 },
  });
  await mongoose.connect(mongo.getUri(), { dbName: "travel_public_hotel_map_test" });

  const app = express();
  app.use("/api", hotelRoute);
  app.use(errorHandler);
  httpServer = createServer(app);
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}/api`;
});

test.after(async () => {
  if (httpServer) {
    await new Promise((resolve, reject) => httpServer.close((error) => error ? reject(error) : resolve()));
  }
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test("GET /hotels/public/map exposes only active, non-deleted hotels with valid coordinates", async () => {
  await Hotel.create([
    {
      nameAr: "فندق عام",
      nameEn: "Public Hotel",
      descriptionAr: "وصف عام",
      descriptionEn: "Public description",
      stars: 4,
      images: ["/uploads/hotels/public.jpg"],
      location: { coordinates: { lat: 21.4225, lng: 39.8262 } },
      isActive: true,
      isDeleted: false,
      contact: { email: "private@example.test" },
    },
    { nameAr: "غير نشط", nameEn: "Inactive", location: { coordinates: { lat: 21.4, lng: 39.8 } }, isActive: false },
    { nameAr: "محذوف", nameEn: "Deleted", location: { coordinates: { lat: 21.4, lng: 39.8 } }, isDeleted: true },
    { nameAr: "بلا موقع", nameEn: "No coordinates", isActive: true },
  ]);

  const { response, body } = await request("/hotels/public/map");

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.data.length, 1);
  assert.deepEqual(Object.keys(body.data[0]).sort(), [
    "coordinates", "descriptionAr", "descriptionEn", "id", "image", "nameAr", "nameEn", "stars",
  ]);
  assert.equal(body.data[0].nameEn, "Public Hotel");
  assert.deepEqual(body.data[0].coordinates, { lat: 21.4225, lng: 39.8262 });
  assert.equal("contact" in body.data[0], false);
});
