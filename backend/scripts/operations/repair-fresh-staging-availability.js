import mongoose from "mongoose";
import { pathToFileURL } from "node:url";

import Inventory from "../../models/inventory-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import { getDatabaseConfig } from "./database-safety.js";
import { assertNoActiveLivePaymentProviders, assertStagingIdentity } from "./dmr-staging-safety-gate.js";
import { buildFreshStagingAvailability } from "./fresh-staging-availability-contract.js";

const text = (env, key) => String(env[key] ?? "").trim();

export const assertFreshAvailabilityRepairGate = ({
  env = process.env,
  args = process.argv.slice(2),
} = {}) => {
  const identity = assertStagingIdentity({ env });
  if (identity.dbName !== "travel_staging") throw new Error("Fresh availability repair targets travel_staging only");
  if (text(env, "DATA_OPERATION_MODE") !== "execute") throw new Error("DATA_OPERATION_MODE must equal execute");
  if (text(env, "DATA_OPERATION_CONFIRM") !== identity.dbName) throw new Error("DATA_OPERATION_CONFIRM must exactly match DB_NAME");
  if (args.length !== 1 || args[0] !== "--execute") throw new Error("Fresh availability repair requires only --execute");
  return identity;
};

export const assertWriterScopedToStaging = async (db, dbName) => {
  const metadata = await db.command({ connectionStatus: 1, showPrivileges: true });
  const privileges = metadata?.authInfo?.authenticatedUserPrivileges;
  if (!Array.isArray(privileges) || privileges.length === 0) throw new Error("MongoDB write scope could not be proven");
  const writeActions = new Set(["insert", "update", "remove", "createCollection", "dropCollection", "createIndex", "dropIndex"]);
  const writableResources = privileges.filter(({ actions }) => actions?.some((action) => writeActions.has(action)));
  if (!writableResources.length) throw new Error("MongoDB account has no proven staging write permission");
  if (writableResources.some(({ resource }) => resource?.anyResource || resource?.cluster || resource?.db !== dbName)) {
    throw new Error("MongoDB write permission is not limited to travel_staging");
  }
};

export const repairFreshStagingAvailability = async ({ env = process.env } = {}) => {
  const programs = await UmrahProgram.find({ isActive: true, isDeleted: { $ne: true } }).lean();
  if (programs.length !== 1) throw new Error("Expected exactly one active fresh UmrahProgram");
  const [program] = programs;
  const roomItem = program.items?.find(({ category }) => category === "roomTypes");
  const tripItem = program.items?.find(({ category }) => ["flights", "trips"].includes(category));
  if (!roomItem || !tripItem) throw new Error("Fresh UmrahProgram must contain RoomType and TripDeparture components");

  const departure = await TripDeparture.findOne({ _id: tripItem.productId, isDeleted: { $ne: true } });
  if (!departure) throw new Error("Fresh TripDeparture was not found");
  const contract = buildFreshStagingAvailability({ programStart: program.startDate, programEnd: program.endDate });
  const existingInventory = await Inventory.find({ itemId: { $in: [roomItem.productId, tripItem.productId] } }).lean();
  if (existingInventory.some(({ reserved, blocked }) => Number(reserved) !== 0 || Number(blocked) !== 0)) {
    throw new Error("Affected fresh inventory is not unused");
  }
  const actorId = existingInventory.find(({ createdBy }) => createdBy)?.createdBy || program.createdBy;

  departure.departureAt = contract.departureAt;
  departure.arrivalAt = contract.arrivalAt;
  await departure.save();
  await Inventory.deleteMany({ itemId: { $in: [roomItem.productId, tripItem.productId] } });
  await Inventory.create([
    {
      inventoryType: contract.tripInventoryType,
      itemId: tripItem.productId,
      date: contract.tripInventoryDate,
      total: 30, reserved: 0, blocked: 0, available: 30,
      isActive: true, isDeleted: false, createdBy: actorId,
    },
    ...contract.roomInventoryDates.map((date) => ({
      inventoryType: contract.roomInventoryType,
      itemId: roomItem.productId,
      date,
      total: 10, reserved: 0, blocked: 0, available: 10,
      isActive: true, isDeleted: false, createdBy: actorId,
    })),
  ]);
  return Object.freeze({ programs: 1, tripDepartures: 1, roomInventoryDays: contract.roomInventoryDates.length });
};

export const runFreshStagingAvailabilityRepair = async ({
  env = process.env,
  args = process.argv.slice(2),
  mongooseInstance = mongoose,
} = {}) => {
  const identity = assertFreshAvailabilityRepairGate({ env, args });
  const { uri, dbName } = getDatabaseConfig(env);
  await mongooseInstance.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  try {
    const db = mongooseInstance.connection.db;
    await assertWriterScopedToStaging(db, dbName);
    await assertNoActiveLivePaymentProviders(db);
    const result = await repairFreshStagingAvailability({ env });
    return Object.freeze({ database: identity.dbName, ...result });
  } finally {
    await mongooseInstance.disconnect();
  }
};

const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  runFreshStagingAvailabilityRepair()
    .then((result) => console.log(JSON.stringify({ status: "REPAIRED", ...result })))
    .catch((error) => {
      console.error(JSON.stringify({ status: "REFUSED", reason: error.message }));
      process.exitCode = 1;
    });
}
