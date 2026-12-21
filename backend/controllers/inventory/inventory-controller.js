// controllers/inventory/inventory-controller.js

/*
=====================================================
Inventory Controller
=====================================================
مسؤول عن إدارة المخزون يدويًا من لوحة الإدارة:
إنشاء مخزون
تعديل مخزون
حذف مخزون
عرض المخزون
-----------
هذا الملف مسؤول عن APIs الخاصة بالمخزون.

يستخدم في لوحة الإدارة من أجل:
-----------------------------------------------------
1- عرض المخزون.
2- تعديل عدد المتاح.
3- إيقاف عدد معين من المخزون.
4- إنشاء مخزون يدوي.
=====================================================
*/

 
import asyncHandler from "express-async-handler";
import { randomUUID } from "node:crypto";
import Inventory from "../../models/inventory-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import AppError from "../../utils/AppError.js";
import { isArabicRequest } from "../../utils/getRequestLanguage.js";
import {
  buildContiguousInventoryPeriods,
  findInventoryProductMatches,
  getDatesBetween,
  normalizeInventoryDate,
  softDeleteAdminInventoryPeriod,
  softDeleteAdminInventory,
  updateAdminInventory,
  upsertAdminInventoryPeriod,
} from "../../services/booking/inventory-service.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";

/*
=====================================================
GET ALL INVENTORY
=====================================================
*/

export const getAllInventory = asyncHandler(async (req, res) => {
  const filter = {};

  if (req.query.inventoryType) {
    filter.inventoryType = req.query.inventoryType;
  }

  if (req.query.itemId) {
    filter.itemId = req.query.itemId;
  }

  if (req.query.date) {
    filter.date = normalizeInventoryDate(req.query.date);
  }

  if (req.query.startDate || req.query.endDate) {
    filter.date = {};

    if (req.query.startDate) {
      filter.date.$gte = normalizeInventoryDate(req.query.startDate);
    }

    if (req.query.endDate) {
      filter.date.$lt = normalizeInventoryDate(req.query.endDate);
    }
  }

  filter.isDeleted = { $ne: true };

  const { page, skip, limit } = buildPagination(req.query);

  const [items, total] = await Promise.all([
    Inventory.find(filter)
      .sort({ date: 1 })
      .skip(skip)
      .limit(limit)
      .populate("createdBy", "firstName lastName username email")
      .populate("updatedBy", "firstName lastName username email"),

    Inventory.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    total,
    page,
    limit,
    data: items,
  });
});

/*
=====================================================
CREATE INVENTORY
=====================================================
*/

export const createInventory = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  const {
    inventoryType,
    itemId,
    date,
    startDate,
    endDate,
    total,
    blocked,
    notes,
  } = req.body || {};

  if (inventoryType === INVENTORY_TYPES.TRIP_DEPARTURE) {
    throw new AppError("INVENTORY_PERIOD_TYPE_UNSUPPORTED", 400, "inventoryType");
  }

  const inventoryDates =
    startDate || endDate
      ? getDatesBetween({ startDate, endDate })
      : [normalizeInventoryDate(date)].filter(Boolean);

  if (!inventoryDates.length) {
    throw new AppError(
      "INVALID_DATE_RANGE",
      400,
      "dates",
    );
  }

  const nextTotal = Number(total);
  const nextBlocked = Number(blocked || 0);
  if (
    !Number.isFinite(nextTotal) ||
    nextTotal < 0 ||
    !Number.isFinite(nextBlocked) ||
    nextBlocked < 0 ||
    nextBlocked > nextTotal
  ) {
    throw new AppError("INVENTORY_CAPACITY_BELOW_CONSUMED", 409, "total");
  }

  const existingItems = await Inventory.find({
    inventoryType,
    itemId,
    date: { $in: inventoryDates },
    isDeleted: { $ne: true },
  }).lean();

  if (existingItems.length) {
    throw new AppError(
      "INVENTORY_ALREADY_EXISTS",
      400,
      "dates",
    );
  }

  const periodId = randomUUID();
  const items = await Inventory.insertMany(
    inventoryDates.map((inventoryDate) => ({
      inventoryType,
      itemId,
      date: inventoryDate,
      periodId,
      total: nextTotal,
      reserved: 0,
      blocked: nextBlocked,
      notes,
      available: Math.max(
        0,
        nextTotal - nextBlocked,
      ),
      isActive: true,
    isDeleted: false,
      createdBy: req.user?._id,
    })),
  );

  res.status(201).json({
    success: true,
    message: isArabic
      ? "تم إنشاء المخزون بنجاح"
      : "Inventory created successfully",
    data: items.length === 1 ? items[0] : items,
  });
});

/*
=====================================================
UPSERT INVENTORY PERIOD
=====================================================
*/

export const upsertInventoryPeriod = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  const data = await upsertAdminInventoryPeriod({
    ...(req.body || {}),
    userId: req.user?._id,
  });

  res.status(200).json({
    success: true,
    message: isArabic
      ? "تم حفظ مخزون الفترة بنجاح"
      : "Inventory period saved successfully",
    data,
  });
});

export const deleteInventoryPeriod = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);
  const data = await softDeleteAdminInventoryPeriod({
    ...(req.body || {}),
    userId: req.user?._id,
  });

  res.status(200).json({
    success: true,
    message: isArabic
      ? "تم حذف فترة المخزون بنجاح"
      : "Inventory period deleted successfully",
    data,
  });
});

/*
=====================================================
UPDATE INVENTORY
=====================================================
*/

export const updateInventory = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  const inventory = await updateAdminInventory({
    inventoryId: req.params.id,
    data: req.body,
    userId: req.user?._id,
  });

  res.status(200).json({
    success: true,
    message: isArabic ? "تم تحديث المخزون بنجاح" : "Inventory updated successfully",
    data: inventory,
  });
});

/*
=====================================================
DELETE INVENTORY
=====================================================
*/

export const deleteInventory = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  await softDeleteAdminInventory({
    inventoryId: req.params.id,
    userId: req.user?._id,
  });

  res.status(200).json({
    success: true,
    message: isArabic ? "تم حذف المخزون بنجاح" : "Inventory deleted successfully",
  });
});

//===================================================== getInventoryPeriods

export const getInventoryPeriods = asyncHandler(async (req, res) => {
  const filter = {
    isDeleted: { $ne: true },
  };

  if (req.query.inventoryType) {
    filter.inventoryType = req.query.inventoryType;
  }

  if (req.query.itemId) {
    filter.itemId = req.query.itemId;
  }
  if (String(req.query.search || "").trim()) {
    const matches = await findInventoryProductMatches(req.query.search, req.query.inventoryType);
    filter.$or = matches.length ? matches : [{ _id: { $exists: false } }];
  }

  if (req.query.startDate || req.query.endDate) {
    filter.date = {};

    if (req.query.startDate) {
      filter.date.$gte = normalizeInventoryDate(req.query.startDate);
    }

    if (req.query.endDate) {
      filter.date.$lt = normalizeInventoryDate(req.query.endDate);
    }
  }

  const { page, skip, limit } = buildPagination(req.query);
  const dailyInventory = await Inventory.find(filter)
    .select(
      "inventoryType itemId date periodId total reserved blocked available notes isActive",
    )
    .sort({ inventoryType: 1, itemId: 1, date: 1 })
    .lean();
  const periods = buildContiguousInventoryPeriods(dailyInventory);
  const total = periods.length;
  const data = periods.slice(skip, skip + limit);
  const roomIds = data.filter((period) => period.inventoryType === INVENTORY_TYPES.ROOM_TYPE).map((period) => period.itemId);
  const rooms = await RoomType.find({ _id: { $in: roomIds } })
    .select("nameAr nameEn hotel").populate("hotel", "nameAr nameEn").lean();
  const roomsById = new Map(rooms.map((room) => [String(room._id), room]));
  const localDate = (value) => {
    const date = new Date(value);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  };
  data.forEach((period) => {
    period.startDate = localDate(period.startDate);
    period.endDate = localDate(period.endDate);
    if (period.inventoryType === INVENTORY_TYPES.ROOM_TYPE) {
      period.itemId = roomsById.get(String(period.itemId)) || period.itemId;
    }
  });

  res.status(200).json({
    success: true,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    data,
  });
});
