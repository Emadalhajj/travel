// services/booking/inventory-service.js

/*
=====================================================
Inventory Service
=====================================================

هذا الملف يحتوي منطق المخزون.

المسؤوليات:
-----------------------------------------------------
1- توحيد التاريخ.
2- إنشاء مخزون تلقائي إذا لم يكن موجودًا.
3- التحقق من توفر المخزون.
4- حجز المخزون.
5- تحرير المخزون عند الإلغاء.
=====================================================
*/

import AppError from "../../utils/AppError.js";
import Inventory from "../../models/inventory-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import {
  INVENTORY_TYPES,
  INVENTORY_TYPE_VALUES,
} from "../../constants/inventory/inventory-types.js";
import { TRIP_DEPARTURE_STATUS } from "../../constants/trips/trip-departure.constants.js";
import { TRIP_SOURCES } from "../../constants/trips/trip.constants.js";

/*
=====================================================
Helpers
=====================================================
*/

export const normalizeInventoryDate = (value) => {
  if (!value) return null;

  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return null;

  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
};

export const getDatesBetween = ({ startDate, endDate }) => {
  const start = normalizeInventoryDate(startDate);
  const end = normalizeInventoryDate(endDate);

  const dates = [];

  if (!start || !end || end <= start) return dates;

  const current = new Date(start);

  while (current < end) {
    dates.push(new Date(current));
    current.setDate(current.getDate() + 1);
  }

  return dates;
};

const parseAdminQuantity = (value, field) => {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new AppError("INVENTORY_QUANTITY_INVALID", 400, field);
  }
  return quantity;
};

const assertInventoryType = (inventoryType) => {
  if (!INVENTORY_TYPE_VALUES.includes(inventoryType)) {
    throw new AppError("INVENTORY_TYPE_INVALID", 400, "inventoryType");
  }
};

const assertRoomTypeCapacity = async ({ inventoryType, itemId, total, RoomTypeModel }) => {
  if (inventoryType !== INVENTORY_TYPES.ROOM_TYPE) return;
  // Invalid ids are rejected by the Inventory model/controller path; avoid querying
  // the RoomType collection for non-persistable values used by isolated tests.
  if (!/^[a-f\d]{24}$/i.test(String(itemId))) return;
  const room = await RoomTypeModel.findOne({ _id: itemId, isDeleted: false }).select("totalRooms").lean();
  if (!room) throw new AppError("ROOM_TYPE_NOT_FOUND", 404, "itemId");
  if (total > Number(room.totalRooms || 0)) {
    throw new AppError("INVENTORY_ROOM_CAPACITY_EXCEEDED", 400, "total", { totalRooms: room.totalRooms });
  }
};

const adminCapacityPipeline = ({ total, blocked, notes, isActive, userId }) => [{
  $set: {
    total,
    blocked,
    available: {
      $subtract: [
        total,
        { $add: [{ $ifNull: ["$reserved", 0] }, blocked] },
      ],
    },
    notes: notes ?? "",
    isActive: isActive !== false,
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    updatedAt: new Date(),
    ...(userId ? { updatedBy: userId } : {}),
  },
}];

const updateAdminInventoryCapacity = async ({
  InventoryModel,
  filter,
  total,
  blocked,
  notes,
  isActive,
  userId,
}) => InventoryModel.findOneAndUpdate(
  {
    ...filter,
    $expr: {
      $lte: [
        { $add: [{ $ifNull: ["$reserved", 0] }, blocked] },
        total,
      ],
    },
  },
  adminCapacityPipeline({ total, blocked, notes, isActive, userId }),
  { new: true },
);

export const upsertAdminInventoryPeriod = async ({
  inventoryType,
  itemId,
  startDate,
  endDate,
  total,
  blocked = 0,
  notes = "",
  isActive = true,
  userId = null,
  InventoryModel = Inventory,
  RoomTypeModel = RoomType,
}) => {
  assertInventoryType(inventoryType);
  if (inventoryType === INVENTORY_TYPES.TRIP_DEPARTURE) {
    throw new AppError("INVENTORY_PERIOD_TYPE_UNSUPPORTED", 400, "inventoryType");
  }
  if (!itemId || !startDate || !endDate) {
    throw new AppError("INVENTORY_DATA_INCOMPLETE", 400, "inventory");
  }

  const nextTotal = parseAdminQuantity(total, "total");
  await assertRoomTypeCapacity({ inventoryType, itemId, total: nextTotal, RoomTypeModel });
  const nextBlocked = parseAdminQuantity(blocked, "blocked");
  if (nextBlocked > nextTotal) {
    throw new AppError("INVENTORY_CAPACITY_BELOW_CONSUMED", 409, "total");
  }

  const inventoryDates = getDatesBetween({ startDate, endDate });
  if (!inventoryDates.length) {
    throw new AppError("INVENTORY_PERIOD_INVALID", 400, "dates");
  }

  for (const date of inventoryDates) {
    const filter = { inventoryType, itemId, date };
    let updated = await updateAdminInventoryCapacity({
      InventoryModel,
      filter,
      total: nextTotal,
      blocked: nextBlocked,
      notes,
      isActive,
      userId,
    });

    if (updated) continue;

    const existing = await InventoryModel.findOne(filter).lean();
    if (existing) {
      throw new AppError("INVENTORY_CAPACITY_BELOW_CONSUMED", 409, "total");
    }

    try {
      await InventoryModel.create({
        ...filter,
        total: nextTotal,
        reserved: 0,
        blocked: nextBlocked,
        available: nextTotal - nextBlocked,
        notes,
        isActive: isActive !== false,
        isDeleted: false,
        createdBy: userId,
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      updated = await updateAdminInventoryCapacity({
        InventoryModel,
        filter,
        total: nextTotal,
        blocked: nextBlocked,
        notes,
        isActive,
        userId,
      });
      if (!updated) {
        throw new AppError("INVENTORY_CAPACITY_BELOW_CONSUMED", 409, "total");
      }
    }
  }

  return { count: inventoryDates.length, startDate, endDate };
};

export const updateAdminInventory = async ({
  inventoryId,
  data = {},
  userId = null,
  InventoryModel = Inventory,
  TripDepartureModel = TripDeparture,
  RoomTypeModel = RoomType,
}) => {
  const existing = await InventoryModel.findById(inventoryId).lean();
  if (!existing || existing.isDeleted) {
    throw new AppError("INVENTORY_NOT_FOUND", 404, "inventory");
  }

  if (existing.inventoryType === INVENTORY_TYPES.TRIP_DEPARTURE) {
    const departure = await TripDepartureModel.findOne({
      _id: existing.itemId,
      status: TRIP_DEPARTURE_STATUS.SCHEDULED,
      source: TRIP_SOURCES.MANUAL,
      isActive: true,
      isDeleted: false,
    }).lean();

    if (!departure) {
      throw new AppError("TRIP_DEPARTURE_NOT_AVAILABLE", 409, "itemId", {
        id: existing.itemId,
      });
    }

    const canonicalTotal = parseAdminQuantity(
      departure.capacity?.totalSeats,
      "total",
    );
    const nextBlocked = parseAdminQuantity(
      data.blocked ?? existing.blocked,
      "blocked",
    );
    const canonicalDate = normalizeInventoryDate(departure.departureAt);
    const updated = await InventoryModel.findOneAndUpdate(
      {
        _id: inventoryId,
        inventoryType: INVENTORY_TYPES.TRIP_DEPARTURE,
        itemId: departure._id,
        isDeleted: { $ne: true },
        $expr: {
          $lte: [
            { $add: [{ $ifNull: ["$reserved", 0] }, nextBlocked] },
            canonicalTotal,
          ],
        },
      },
      [{
        $set: {
          date: canonicalDate,
          total: canonicalTotal,
          blocked: nextBlocked,
          available: {
            $subtract: [
              canonicalTotal,
              { $add: [{ $ifNull: ["$reserved", 0] }, nextBlocked] },
            ],
          },
          notes: data.notes ?? existing.notes ?? "",
          isActive: true,
          updatedAt: new Date(),
          ...(userId ? { updatedBy: userId } : {}),
        },
      }],
      { new: true },
    );

    if (!updated) {
      throw new AppError("INVENTORY_CAPACITY_BELOW_CONSUMED", 409, "blocked");
    }
    return updated;
  }

  const nextTotal = parseAdminQuantity(data.total ?? existing.total, "total");
  await assertRoomTypeCapacity({ inventoryType: existing.inventoryType, itemId: existing.itemId, total: nextTotal, RoomTypeModel });
  const nextBlocked = parseAdminQuantity(
    data.blocked ?? existing.blocked,
    "blocked",
  );
  const updated = await updateAdminInventoryCapacity({
    InventoryModel,
    filter: { _id: inventoryId, isDeleted: { $ne: true } },
    total: nextTotal,
    blocked: nextBlocked,
    notes: data.notes ?? existing.notes,
    isActive: data.isActive ?? existing.isActive,
    userId,
  });

  if (!updated) {
    throw new AppError("INVENTORY_CAPACITY_BELOW_CONSUMED", 409, "total");
  }
  return updated;
};

export const softDeleteAdminInventory = async ({
  inventoryId,
  userId = null,
  InventoryModel = Inventory,
}) => {
  const deleted = await InventoryModel.findOneAndUpdate(
    {
      _id: inventoryId,
      isDeleted: { $ne: true },
      reserved: { $lte: 0 },
    },
    {
      $set: {
        isDeleted: true,
        isActive: false,
        deletedAt: new Date(),
        deletedBy: userId,
        updatedBy: userId,
      },
    },
    { new: true },
  );

  if (deleted) return deleted;

  const existing = await InventoryModel.findById(inventoryId).lean();
  if (!existing || existing.isDeleted) {
    throw new AppError("INVENTORY_NOT_FOUND", 404, "inventory");
  }
  throw new AppError("INVENTORY_DELETE_HAS_RESERVATIONS", 409, "inventory");
};

const addInventoryDays = (value, days = 1) => {
  const date = normalizeInventoryDate(value);
  date.setDate(date.getDate() + days);
  return date;
};

const inventoryPeriodStateKey = (record) => JSON.stringify([
  record.inventoryType,
  String(record.itemId),
  Number(record.total || 0),
  Number(record.reserved || 0),
  Number(record.blocked || 0),
  Number(record.available || 0),
  record.isActive !== false,
  String(record.notes || ""),
]);

export const buildContiguousInventoryPeriods = (records = []) => {
  const sorted = records
    .map((record) => (
      typeof record?.toObject === "function" ? record.toObject() : record
    ))
    .filter((record) => normalizeInventoryDate(record?.date))
    .sort((left, right) => {
      const resource = `${left.inventoryType}:${left.itemId}`
        .localeCompare(`${right.inventoryType}:${right.itemId}`);
      return resource || new Date(left.date) - new Date(right.date);
    });
  const periods = [];

  sorted.forEach((record) => {
    const date = normalizeInventoryDate(record.date);
    const stateKey = inventoryPeriodStateKey(record);
    const previous = periods.at(-1);
    const isNextDay = previous &&
      addInventoryDays(previous.lastDate).getTime() === date.getTime();

    if (!previous || previous.stateKey !== stateKey || !isNextDay) {
      periods.push({
        rowKey: [record.inventoryType, record.itemId, date.toISOString()].join("-"),
        inventoryType: record.inventoryType,
        itemId: record.itemId,
        startDate: date,
        endDate: addInventoryDays(date),
        lastDate: date,
        daysCount: 1,
        total: Number(record.total || 0),
        reserved: Number(record.reserved || 0),
        blocked: Number(record.blocked || 0),
        available: Number(record.available || 0),
        notes: record.notes || "",
        isActive: record.isActive !== false,
        totalQuantity: Number(record.total || 0),
        reservedQuantity: Number(record.reserved || 0),
        blockedQuantity: Number(record.blocked || 0),
        availableQuantity: Number(record.available || 0),
        stateKey,
      });
      return;
    }

    previous.lastDate = date;
    previous.endDate = addInventoryDays(date);
    previous.daysCount += 1;
    previous.totalQuantity += Number(record.total || 0);
    previous.reservedQuantity += Number(record.reserved || 0);
    previous.blockedQuantity += Number(record.blocked || 0);
    previous.availableQuantity += Number(record.available || 0);
  });

  return periods.map(({ lastDate, stateKey, ...period }) => period);
};

export const softDeleteAdminInventoryPeriod = async ({
  inventoryType,
  itemId,
  startDate,
  endDate,
  userId = null,
  InventoryModel = Inventory,
  startSession,
  session = null,
}) => {
  assertInventoryType(inventoryType);
  if (inventoryType === INVENTORY_TYPES.TRIP_DEPARTURE) {
    throw new AppError("INVENTORY_PERIOD_TYPE_UNSUPPORTED", 400, "inventoryType");
  }
  if (!itemId || !getDatesBetween({ startDate, endDate }).length) {
    throw new AppError("INVENTORY_PERIOD_INVALID", 400, "dates");
  }

  const filter = {
    inventoryType,
    itemId,
    date: {
      $gte: normalizeInventoryDate(startDate),
      $lt: normalizeInventoryDate(endDate),
    },
    isDeleted: { $ne: true },
  };
  const removePeriod = async (session = null) => {
    let recordsQuery = InventoryModel.find(filter).select("_id reserved");
    if (session) recordsQuery = recordsQuery.session(session);
    const records = await recordsQuery.lean();

    if (!records.length) {
      throw new AppError("INVENTORY_NOT_FOUND", 404, "inventory");
    }
    if (records.some((record) => Number(record.reserved || 0) > 0)) {
      throw new AppError("INVENTORY_DELETE_HAS_RESERVATIONS", 409, "inventory");
    }

    const result = await InventoryModel.updateMany(
      {
        _id: { $in: records.map((record) => record._id) },
        reserved: { $lte: 0 },
        isDeleted: { $ne: true },
      },
      {
        $set: {
          isDeleted: true,
          isActive: false,
          deletedAt: new Date(),
          deletedBy: userId,
          updatedBy: userId,
        },
      },
      { ...(session ? { session } : {}) },
    );
    const changed = result.modifiedCount ?? result.nModified ?? 0;
    if (changed !== records.length) {
      throw new AppError("INVENTORY_DELETE_CONFLICT", 409, "inventory");
    }
    return { count: changed, startDate, endDate };
  };

  if (session) return removePeriod(session);

  const createSession = startSession === undefined
    ? InventoryModel.db?.startSession?.bind(InventoryModel.db)
    : startSession;
  if (!createSession) return removePeriod();

  const ownedSession = await createSession();
  try {
    let result;
    await ownedSession.withTransaction(async () => {
      result = await removePeriod(ownedSession);
    });
    return result;
  } finally {
    await ownedSession.endSession();
  }
};

/*
=====================================================
Get Or Create Inventory
=====================================================

إذا لم يوجد مخزون لهذا اليوم، يتم إنشاؤه تلقائيًا.
*/

export const getOrCreateInventory = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  total,
  userId,
  session = null,
}) => {
  const normalizedDate = normalizeInventoryDate(date);
  const initialTotal = Number(total) || 0;

  return Inventory.findOneAndUpdate(
    { inventoryType, itemId, date: normalizedDate },
    {
      $setOnInsert: {
        inventoryType,
        itemId,
        date: normalizedDate,
        total: initialTotal,
        reserved: 0,
        blocked: 0,
        available: initialTotal,
        isActive: true,
        isDeleted: false,
        createdBy: userId,
      },
    },
    {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true,
      ...(session ? { session } : {}),
    },
  );
};

const reserveInventoryRecordAtomic = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  requested,
  defaultTotal,
  userId,
  session = null,
}) => {
  const normalizedDate = normalizeInventoryDate(date);

  await getOrCreateInventory({
    Inventory,
    inventoryType,
    itemId,
    date: normalizedDate,
    total: defaultTotal,
    userId,
    session,
  });

  return Inventory.findOneAndUpdate(
    {
      inventoryType,
      itemId,
      date: normalizedDate,
      isActive: true,
      isDeleted: { $ne: true },
      available: { $gte: requested },
    },
    {
      $inc: { reserved: requested, available: -requested },
      ...(userId ? { $set: { updatedBy: userId } } : {}),
    },
    { new: true, runValidators: true, ...(session ? { session } : {}) },
  );
};

const releaseInventoryRecord = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  quantity,
  userId,
  session = null,
}) => {
  const normalizedDate = normalizeInventoryDate(date);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    let beforeQuery = Inventory.findOne({
      inventoryType,
      itemId,
      date: normalizedDate,
    });
    if (session) beforeQuery = beforeQuery.session(session);
    const before = await beforeQuery.lean();

    if (!before) return null;

    const total = Number(before.total || 0);
    const reserved = Number(before.reserved || 0);
    const blocked = Number(before.blocked || 0);
    const available = Number(before.available || 0);
    const actualReleased = Math.min(quantity, reserved);

    if (actualReleased <= 0) return before;

    const updated = await Inventory.findOneAndUpdate(
      {
        _id: before._id,
        total,
        reserved,
        blocked,
        available,
      },
      {
        $set: {
          reserved: reserved - actualReleased,
          available: Math.min(
            available + actualReleased,
            Math.max(total - blocked, 0),
          ),
          ...(userId ? { updatedBy: userId } : {}),
        },
      },
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    );

    if (updated) return updated;

    if (attempt === 4) {
      throw new AppError(
        "INVENTORY_RELEASE_CONFLICT",
        409,
        "inventory",
      );
    }
  }

  return null;
};

export const checkSingleInventoryAvailability = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  requested = 1,
  defaultTotal = 0,
  req = null,
  session = null,
}) => {
  const quantity = Number(requested);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError("INVALID_REQUESTED_QUANTITY", 400, "requested");
  }

  const inventory = await getOrCreateInventory({
    Inventory,
    inventoryType,
    itemId,
    date,
    total: defaultTotal,
    userId: req?.user?._id,
    session,
  });

  if (Number(inventory.available) < quantity) {
    throw new AppError("INVENTORY_UNAVAILABLE", 400, "inventory");
  }

  return { canBook: true, inventory, requested: quantity };
};

export const reserveSingleInventory = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  requested = 1,
  defaultTotal = 0,
  req = null,
  session = null,
}) => {
  const quantity = Number(requested);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError("INVALID_REQUESTED_QUANTITY", 400, "requested");
  }

  const inventory = await reserveInventoryRecordAtomic({
    Inventory,
    inventoryType,
    itemId,
    date,
    requested: quantity,
    defaultTotal,
    userId: req?.user?._id,
    session,
  });

  if (!inventory) {
    throw new AppError("INVENTORY_UNAVAILABLE", 400, "inventory");
  }

  return { success: true, inventory, requested: quantity };
};

export const releaseSingleInventory = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  released = 1,
  req = null,
  session = null,
}) => {
  const quantity = Number(released);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError("INVALID_RELEASED_QUANTITY", 400, "released");
  }

  const inventory = await releaseInventoryRecord({
    Inventory,
    inventoryType,
    itemId,
    date,
    quantity,
    userId: req?.user?._id,
    session,
  });

  return { success: true, inventory, released: quantity };
};

export const getSingleInventoryState = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  session = null,
}) => {
  const query = Inventory.findOne({
    inventoryType,
    itemId,
    date: normalizeInventoryDate(date),
    isDeleted: { $ne: true },
  });
  if (session) query.session(session);
  return query.lean();
};

export const syncSingleInventoryCapacity = async ({
  Inventory,
  inventoryType,
  itemId,
  date,
  total,
  isActive = true,
  userId = null,
  session = null,
}) => {
  const nextTotal = Number(total);
  if (!Number.isFinite(nextTotal) || nextTotal < 0) {
    throw new AppError("INVENTORY_TOTAL_INVALID", 400, "capacity.totalSeats");
  }
  const normalizedDate = normalizeInventoryDate(date);

  await Inventory.findOneAndUpdate(
    { inventoryType, itemId, date: normalizedDate },
    {
      $setOnInsert: {
        inventoryType,
        itemId,
        date: normalizedDate,
        total: nextTotal,
        reserved: 0,
        blocked: 0,
        available: nextTotal,
        isActive,
        isDeleted: false,
        createdBy: userId,
      },
    },
    {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
      ...(session ? { session } : {}),
    },
  );

  const updated = await Inventory.findOneAndUpdate(
    {
      inventoryType,
      itemId,
      date: normalizedDate,
      isDeleted: { $ne: true },
      $expr: {
        $lte: [
          { $add: [{ $ifNull: ["$reserved", 0] }, { $ifNull: ["$blocked", 0] }] },
          nextTotal,
        ],
      },
    },
    [{
      $set: {
        total: nextTotal,
        available: {
          $max: [
            0,
            {
              $subtract: [
                nextTotal,
                { $add: [{ $ifNull: ["$reserved", 0] }, { $ifNull: ["$blocked", 0] }] },
              ],
            },
          ],
        },
        isActive,
        ...(userId ? { updatedBy: userId } : {}),
      },
    }],
    { new: true, ...(session ? { session } : {}) },
  );

  if (!updated) {
    throw new AppError(
      "INVENTORY_CAPACITY_BELOW_CONSUMED",
      409,
      "capacity.totalSeats",
    );
  }
  return updated;
};

export const moveSingleInventoryDate = async ({
  Inventory,
  inventoryType,
  itemId,
  fromDate,
  toDate,
  userId = null,
  session = null,
}) => {
  try {
    const moved = await Inventory.findOneAndUpdate(
      {
        inventoryType,
        itemId,
        date: normalizeInventoryDate(fromDate),
        isDeleted: { $ne: true },
        $expr: {
          $eq: [
            { $add: [{ $ifNull: ["$reserved", 0] }, { $ifNull: ["$blocked", 0] }] },
            0,
          ],
        },
      },
      {
        $set: {
          date: normalizeInventoryDate(toDate),
          ...(userId ? { updatedBy: userId } : {}),
        },
      },
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    );

    if (!moved) {
      throw new AppError("INVENTORY_RESCHEDULE_CONSUMED", 409, "departureAt");
    }
    return moved;
  } catch (error) {
    if (error?.code === 11000) {
      throw new AppError("INVENTORY_TARGET_DATE_EXISTS", 409, "departureAt");
    }
    throw error;
  }
};

export const setSingleInventoryActive = ({
  Inventory,
  inventoryType,
  itemId,
  date,
  isActive,
  userId = null,
  session = null,
}) => Inventory.findOneAndUpdate(
  {
    inventoryType,
    itemId,
    date: normalizeInventoryDate(date),
    isDeleted: { $ne: true },
  },
  {
    $set: {
      isActive: Boolean(isActive),
      ...(userId ? { updatedBy: userId } : {}),
    },
  },
  { new: true, ...(session ? { session } : {}) },
);

const rollbackReservedInventoryDates = async ({
  Inventory,
  inventoryType,
  itemId,
  dates,
  quantity,
  userId,
  session = null,
}) => {
  for (const date of dates) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const normalizedDate = normalizeInventoryDate(date);
      let beforeQuery = Inventory.findOne({
        inventoryType,
        itemId,
        date: normalizedDate,
      });
      if (session) beforeQuery = beforeQuery.session(session);
      const before = await beforeQuery.lean();

      if (!before || Number(before.reserved || 0) < quantity) {
        throw new AppError(
          "INVENTORY_ROLLBACK_INCOMPLETE",
          409,
          "inventory",
        );
      }

      const total = Number(before.total || 0);
      const reserved = Number(before.reserved || 0);
      const blocked = Number(before.blocked || 0);
      const available = Number(before.available || 0);
      const updated = await Inventory.findOneAndUpdate(
        {
          _id: before._id,
          total,
          reserved,
          blocked,
          available,
        },
        {
          $set: {
            reserved: reserved - quantity,
            available: Math.min(
              available + quantity,
              Math.max(total - blocked, 0),
            ),
            ...(userId ? { updatedBy: userId } : {}),
          },
        },
        { new: true, runValidators: true, ...(session ? { session } : {}) },
      );

      if (updated) break;
      if (attempt === 4) {
        throw new AppError(
          "INVENTORY_ROLLBACK_CONFLICT",
          409,
          "inventory",
        );
      }
    }
  }
};

/*
=====================================================
Check Inventory Availability
=====================================================

يتحقق من توفر كمية معينة في فترة معينة.
*/

export const checkInventoryAvailability = async ({
  Inventory,
  inventoryType,
  itemId,
  startDate,
  endDate,
  requested = 1,
  defaultTotal = 0,
  req = null,
  session = null,
}) => {
  const dates = getDatesBetween({
    startDate,
    endDate,
  });

  if (!dates.length) {
    throw new AppError(
      "INVENTORY_DATES_INVALID",
      400,
      "dates",
    );
  }

  const result = [];

  for (const date of dates) {
    const inventory = await getOrCreateInventory({
      Inventory,
      inventoryType,
      itemId,
      date,
      total: defaultTotal,
      userId: req?.user?._id,
      session,
    });

    if (inventory.available < requested) {
      throw new AppError(
        "INVENTORY_UNAVAILABLE_ON_DATE",
        400,
        "inventory",
        { date: date.toISOString().split("T")[0] },
      );
    }

    result.push(inventory);
  }

  return {
    canBook: true,
    dates: result,
    requested,
  };
};

/*
=====================================================
Reserve Inventory
=====================================================

يزيد reserved وينقص available تلقائيًا عبر save.
*/

export const reserveInventory = async ({
  Inventory,
  inventoryType,
  itemId,
  startDate,
  endDate,
  requested = 1,
  defaultTotal = 0,
  req = null,
  session = null,
}) => {
  const dates = getDatesBetween({ startDate, endDate });
  const quantity = Number(requested);

  if (!dates.length) {
    throw new AppError(
      "INVENTORY_DATES_INVALID",
      400,
      "dates",
    );
  }

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError(
      "INVALID_REQUESTED_QUANTITY",
      400,
      "requested",
    );
  }

  const reservedDates = [];

  try {
    for (const date of dates) {
      const inventory = await reserveInventoryRecordAtomic({
        Inventory,
        inventoryType,
        itemId,
        date,
        requested: quantity,
        defaultTotal,
        userId: req?.user?._id,
        session,
      });

      if (!inventory) {
        const dateLabel = date.toISOString().split("T")[0];
        throw new AppError(
          "INVENTORY_UNAVAILABLE_ON_DATE",
          400,
          "inventory",
          { date: dateLabel },
        );
      }

      reservedDates.push(date);
    }

    return { success: true, reservedDates: reservedDates.length, dates: reservedDates };
  } catch (error) {
    if (reservedDates.length) {
      await rollbackReservedInventoryDates({
        Inventory,
        inventoryType,
        itemId,
        dates: reservedDates,
        quantity,
        userId: req?.user?._id,
        session,
      });
    }
    throw error;
  }
};

/*
=====================================================
Release Inventory
=====================================================

تستخدم عند إلغاء الحجز.
*/

export const releaseInventory = async ({
  Inventory,
  inventoryType,
  itemId,
  startDate,
  endDate,
  released = 1,
  req = null,
  session = null,
}) => {
  const dates = getDatesBetween({
    startDate,
    endDate,
  });
  const quantity = Number(released);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError(
      "INVALID_RELEASED_QUANTITY",
      400,
      "released",
    );
  }

  for (const date of dates) {
    await releaseInventoryRecord({
      Inventory,
      inventoryType,
      itemId,
      date,
      quantity,
      userId: req?.user?._id,
      session,
    });
  }

  return {
    success: true,
    releasedDates: dates.length,
  };
};
