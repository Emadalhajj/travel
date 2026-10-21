import mongoose from "mongoose";
import "dotenv/config";
import { pathToFileURL } from "node:url";
import User from "../../models/user-model.js";
import { connectDmrStagingReadOnly } from "./dmr-staging-safety-gate.js";

export const getAuthoritativeUserCollectionName = (
  userModel = User,
) => userModel.collection.name;

const count = (db, collection, filter) => db.collection(collection).countDocuments(filter);
const duplicateCount = async (db, collection, field, match = {}) => (await db.collection(collection).aggregate([
  { $match: { ...match, [field]: { $exists: true, $nin: [null, ""] } } },
  { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
  { $count: "groups" },
]).toArray())[0]?.groups || 0;
const orphanCount = async (db, from, localField, to, foreignField = "_id", match = {}) => (await db.collection(from).aggregate([
  { $match: { ...match, [localField]: { $exists: true, $ne: null } } },
  { $lookup: { from: to, localField, foreignField, as: "target" } },
  { $match: { target: { $size: 0 } } },
  { $count: "count" },
]).toArray())[0]?.count || 0;

export const collectDataInvariantChecks = async ({ db, userCollection = getAuthoritativeUserCollectionName() }) => ({
  inventoryCounterMismatch: await count(db, "inventories", { $expr: { $ne: ["$available", { $subtract: [{ $subtract: ["$total", "$reserved"] }, "$blocked"] }] } }),
  inventoryNegativeCounters: await count(db, "inventories", { $or: [{ total: { $lt: 0 } }, { reserved: { $lt: 0 } }, { blocked: { $lt: 0 } }, { available: { $lt: 0 } }] }),
  activeExpiredHolds: await count(db, "inventoryholds", { isActive: true, expiresAt: { $lte: new Date() } }),
  bookingPricingMismatch: await count(db, "bookings", { "pricing.total": { $gt: 0 }, $expr: { $ne: ["$pricing.total", "$pricing.totalPrice"] } }),
  paymentNegativeAmounts: await count(db, "paymenttransactions", { amount: { $lt: 0 } }),
  orphanBookingUsers: await orphanCount(db, "bookings", "user", userCollection, "_id", { isDeleted: { $ne: true } }),
  orphanDraftUsers: await orphanCount(db, "draftbookings", "user", userCollection, "_id", { isDeleted: { $ne: true } }),
  orphanPaymentBookings: await orphanCount(db, "paymenttransactions", "booking", "bookings"),
  orphanPaymentDrafts: await orphanCount(db, "paymenttransactions", "draftBooking", "draftbookings"),
  orphanRoomHotels: await orphanCount(db, "roomtypes", "hotel", "hotels", "_id", { isDeleted: { $ne: true } }),
  duplicateBookingNumbers: await duplicateCount(db, "bookings", "bookingNumber", { isDeleted: { $ne: true } }),
  duplicatePaymentReferences: await duplicateCount(db, "paymenttransactions", "paymentReference", { isDeleted: { $ne: true } }),
  duplicateDraftNumbers: await duplicateCount(db, "draftbookings", "draftNumber", { isDeleted: { $ne: true } }),
});

export const runDataInvariantPreflight = async () => {
  const { dbName } = await connectDmrStagingReadOnly();
  try {
    const checks = await collectDataInvariantChecks({ db: mongoose.connection.db });
    return { mode: "read-only", database: dbName, checks, ok: Object.values(checks).every((value) => value === 0) };
  } finally {
    await mongoose.disconnect();
  }
};

const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  const report = await runDataInvariantPreflight();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
