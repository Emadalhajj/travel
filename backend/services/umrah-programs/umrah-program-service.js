// services/umrah-programs/umrah-program-service.js

/*
=====================================================
Umrah Program Service
=====================================================

هذا الملف يحتوي على منطق برامج العمرة.

مسؤول عن:
-----------------------------------------------------
- إنشاء برنامج
- عرض البرامج
- عرض برنامج واحد
- تحديث البرنامج
- تغيير حالة البرنامج
- حجز مقاعد من البرنامج
- إرجاع مقاعد للبرنامج
- حذف البرنامج حذفًا ناعمًا
- استرجاع البرنامج المحذوف

ملاحظة:
-----------------------------------------------------
الـ controller لا يحتوي Business Logic.
كل المنطق الحقيقي موجود هنا.
=====================================================
*/

import mongoose from "mongoose";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";

import { buildUmrahProgramFilter } from "../../utils/buildUmrahProgramFilter.js";
import { buildUmrahProgramSort } from "../../utils/buildUmrahProgramSort.js";
import AppError from "../../utils/AppError.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";

import {
  softDeleteDocument,
  restoreDeletedDocument,
} from "../../utils/softDelete.js";

import { createAuditLog } from "../audit/audit-log-service.js";
import { deleteImagesFromDisk } from "../../utils/imageManager.js";

import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import {
  resolveReadyPackagePricing,
  validateReadyPackageCompositionForPublication,
} from "./ready-package-composition-service.js";

import {
  UMRAH_PROGRAM_STATUS,
} from "../../constants/umrah-programs/umrah-program-status.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";

const EDITABLE_PROGRAM_FIELDS = [
  "nameAr", "nameEn", "descriptionAr", "descriptionEn",
  "shortDescriptionAr", "shortDescriptionEn", "serviceLevel", "type",
  "startDate", "endDate", "durationDays", "makkahNights", "madinahNights",
  "pricing", "pricingPolicy", "hotel", "transport", "visa", "includes",
  "excludes", "items", "availabilityPeriod", "termsAr", "termsEn",
  "images", "isFeatured",
];

export const PUBLIC_PROGRAM_DETAIL_PROJECTION = {
  _id: 1,
  nameAr: 1,
  nameEn: 1,
  shortDescriptionAr: 1,
  shortDescriptionEn: 1,
  descriptionAr: 1,
  descriptionEn: 1,
  serviceLevel: 1,
  type: 1,
  status: 1,
  startDate: 1,
  endDate: 1,
  durationDays: 1,
  makkahNights: 1,
  madinahNights: 1,
  "pricing.totalPrice": 1,
  "pricing.currency": 1,
  "capacity.availableSeats": 1,
  "items.productId": 1,
  "items.category": 1,
  "items.categoryLabel": 1,
  "items.nameAr": 1,
  "items.nameEn": 1,
  "items.descriptionAr": 1,
  "items.descriptionEn": 1,
  "items.image": 1,
  "items.priceAtTime": 1,
  "items.quantity": 1,
  "items.currency": 1,
  "items.productSnapshot.nameAr": 1,
  "items.productSnapshot.nameEn": 1,
  "items.productSnapshot.titleAr": 1,
  "items.productSnapshot.titleEn": 1,
  "items.productSnapshot.price": 1,
  "items.productSnapshot.basePrice": 1,
  "items.productSnapshot.discountPrice": 1,
  "items.productSnapshot.finalPrice": 1,
  "items.productSnapshot.priceAtTime": 1,
  "items.productSnapshot.currency": 1,
  "items.productSnapshot.pricing.basePrice": 1,
  "items.productSnapshot.pricing.finalPrice": 1,
  "items.productSnapshot.pricing.discountPrice": 1,
  "items.productSnapshot.pricing.totalPrice": 1,
  "items.productSnapshot.pricing.price": 1,
  "items.productSnapshot.pricing.currency": 1,
  includes: 1,
  excludes: 1,
  termsAr: 1,
  termsEn: 1,
  images: 1,
};

const assertValidProgramId = (programId) => {
  if (!mongoose.Types.ObjectId.isValid(programId)) {
    throw new AppError("INVALID_PROGRAM_ID", 400, "id");
  }
};

const pickEditableProgramFields = (data = {}) => Object.fromEntries(
  EDITABLE_PROGRAM_FIELDS
    .filter((field) => Object.hasOwn(data, field))
    .map((field) => [field, data[field]]),
);

const buildCreateProgramData = ({ data, userId }) => {
  const editable = pickEditableProgramFields(data);
  const totalSeats = Number(data?.capacity?.totalSeats);
  const pricing = {
    ...editable.pricing,
    mode: editable.pricing?.mode || "AUTO",
  };

  return {
    ...editable,
    pricing,
    status: UMRAH_PROGRAM_STATUS.DRAFT,
    isActive: false,
    capacity: {
      totalSeats,
      bookedSeats: 0,
      availableSeats: totalSeats,
    },
    createdBy: userId || null,
    updatedBy: null,
  };
};

const applyAuthoritativeProgramPricing = async (program, dependencies) => {
  const result = await resolveReadyPackagePricing({ program, dependencies });
  program.items = result.items;
  program.pricing = {
    ...program.pricing,
    ...result.pricing,
  };
};

const toPlainProgram = (program) =>
  typeof program?.toObject === "function" ? program.toObject() : { ...program };

const imageUrl = (image) => typeof image === "string" ? image : image?.url || "";

const packagePricingSignature = (program = {}) => {
  const pricing = program.pricing || {};
  const mode = String(pricing.mode || "FIXED").toUpperCase();
  return JSON.stringify({
    startDate: program.startDate ? new Date(program.startDate).toISOString() : null,
    endDate: program.endDate ? new Date(program.endDate).toISOString() : null,
    totalSeats: Number(program.capacity?.totalSeats || 0),
    items: (program.items || []).map(({ productId, category }) => ({
      productId: String(productId || ""),
      category: String(category || ""),
    })),
    mode,
    markup: mode === "MARKUP" ? pricing.markup || null : null,
    basePrice: mode === "FIXED" ? Number(pricing.basePrice || 0) : null,
    discountType: String(pricing.discountType || "none").toLowerCase(),
    discountPercentage: Number(pricing.discountPercentage || 0),
    discountAmount: Number(pricing.discountAmount || 0),
    discountExpiresAt: pricing.discountExpiresAt
      ? new Date(pricing.discountExpiresAt).toISOString()
      : null,
    currency: String(pricing.currency || "SAR").toUpperCase(),
    tax: program.pricingPolicy?.tax || null,
    couponEligible: program.pricingPolicy?.couponEligible === true,
  });
};

export const sanitizeUmrahProgramAudit = (program) => {
  if (!program) return null;
  const source = toPlainProgram(program);
  return {
    _id: source._id,
    nameAr: source.nameAr,
    nameEn: source.nameEn,
    status: source.status,
    isActive: source.isActive,
    isDeleted: source.isDeleted,
    startDate: source.startDate,
    endDate: source.endDate,
    pricing: source.pricing ? {
      totalPrice: source.pricing.totalPrice,
      currency: source.pricing.currency,
    } : undefined,
    capacity: source.capacity ? {
      totalSeats: source.capacity.totalSeats,
      bookedSeats: source.capacity.bookedSeats,
      availableSeats: source.capacity.availableSeats,
    } : undefined,
    images: Array.isArray(source.images)
      ? source.images.map((image) => ({ url: imageUrl(image) })).filter(({ url }) => url)
      : [],
    items: Array.isArray(source.items)
      ? source.items.map((item) => ({
          productId: item?.productId,
          category: item?.category,
          quantity: item?.quantity,
          nameAr: item?.nameAr,
          nameEn: item?.nameEn,
        }))
      : [],
  };
};

const auditUmrahProgram = ({ req, action, program, before = null, createAudit }) =>
  createAudit({
    req,
    action,
    entity: AUDIT_ENTITIES.UMRAH_PROGRAM,
    entityId: program._id,
    before: sanitizeUmrahProgramAudit(before),
    after: sanitizeUmrahProgramAudit(program),
    metadata: { module: "umrah-programs" },
  });

/*
=====================================================
createUmrahProgram
=====================================================

إنشاء برنامج عمرة جديد.

الخطوات:
-----------------------------------------------------
1. استقبال البيانات من controller
2. إضافة createdBy
3. إنشاء البرنامج
4. تسجيل العملية في Audit Log
5. إرجاع البرنامج
=====================================================
*/

export const createUmrahProgram = async ({
  data,
  userId,
  req,
  uploadedImages = [],
  dependencies = {},
}) => {
  const createProgram = dependencies.createProgram || ((payload) => UmrahProgram.create(payload));
  const createAudit = dependencies.createAudit || createAuditLog;
  const deleteImages = dependencies.deleteImages || deleteImagesFromDisk;
  let program;
  try {
    const programData = buildCreateProgramData({ data, userId });
    if (programData.items?.length || programData.pricing.mode !== "FIXED") {
      await applyAuthoritativeProgramPricing(programData, dependencies);
    }
    program = await createProgram(programData);
  } catch (error) {
    if (uploadedImages.length) await deleteImages(uploadedImages).catch(() => undefined);
    throw error;
  }

  await auditUmrahProgram({ req, action: AUDIT_ACTIONS.CREATE, program, createAudit });

  return program;
};

/*
=====================================================
getAllUmrahPrograms
=====================================================

جلب كل البرامج غير المحذوفة.

يدعم:
-----------------------------------------------------
- البحث
- الفلترة
- الترتيب
- pagination
=====================================================
*/

export const getAllUmrahPrograms = async ({ query }) => {
  const { page, limit, skip } = buildPagination(query);

  const filter = buildUmrahProgramFilter(query);
  const sortOption = buildUmrahProgramSort(query);

  const [items, total] = await Promise.all([
    UmrahProgram.find(filter)
      .populate("createdBy", "name email role")
      .populate("updatedBy", "name email role")
      .sort(sortOption)
      .skip(skip)
      .limit(limit),

    UmrahProgram.countDocuments(filter),
  ]);

  return {
    items,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  };
};

/*
=====================================================
getPublicUmrahPrograms
=====================================================

جلب البرامج الظاهرة للعملاء فقط.

الشروط:
-----------------------------------------------------
- غير محذوف
- isActive = true
- status = active
=====================================================
*/

export const getPublicUmrahPrograms = async ({ query }) => {
  const { page, limit, skip } = buildPagination(query);

  const filter = {
    ...buildUmrahProgramFilter(query),
    isActive: true,
    status: UMRAH_PROGRAM_STATUS.ACTIVE,
  };

  const sortOption = buildUmrahProgramSort(query);

  const [items, total] = await Promise.all([
    UmrahProgram.aggregate(
      buildPublicProgramListPipeline({ filter, sortOption, skip, limit }),
    ),

    UmrahProgram.countDocuments(filter),
  ]);

  return {
    items,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  };
};

export const buildPublicProgramListPipeline = ({
  filter,
  sortOption,
  skip,
  limit,
}) => [
  { $match: filter },
  { $sort: sortOption },
  { $skip: skip },
  { $limit: limit },
  {
    $project: {
      _id: 1,
      nameAr: 1,
      nameEn: 1,
      shortDescriptionAr: 1,
      shortDescriptionEn: 1,
      descriptionAr: 1,
      descriptionEn: 1,
      serviceLevel: 1,
      durationDays: 1,
      "capacity.availableSeats": 1,
      "pricing.totalPrice": 1,
      "pricing.currency": 1,
      images: {
        $map: {
          input: { $slice: [{ $ifNull: ["$images", []] }, 1] },
          as: "image",
          in: { url: "$$image.url" },
        },
      },
    },
  },
];

export const getPublicUmrahProgramById = async (programId) => {
  assertValidProgramId(programId);

  const program = await UmrahProgram.findOne({
    _id: programId,
    isDeleted: false,
    isActive: true,
    status: UMRAH_PROGRAM_STATUS.ACTIVE,
  })
    .select(PUBLIC_PROGRAM_DETAIL_PROJECTION)
    .lean();

  if (!program) {
    throw new AppError("PROGRAM_NOT_FOUND", 404, "id");
  }

  return program;
};

export const previewUmrahProgramPricing = async ({ data, dependencies = {} }) => {
  const result = await resolveReadyPackagePricing({ program: data, dependencies });
  return {
    pricing: result.pricing,
    summary: result.summary,
    items: result.items.map((item, index) => ({
      productId: item.productId,
      category: item.category,
      priceAtTime: item.priceAtTime,
      quantity: item.quantity,
      currency: item.currency,
      refundAllocationWeight: item.refundAllocationWeight,
      serviceTotal: result.componentTotals[index],
    })),
  };
};

/*
=====================================================
getUmrahProgramById
=====================================================

جلب برنامج واحد بشرط ألا يكون محذوفًا.
=====================================================
*/

export const getUmrahProgramById = async (programId) => {
  assertValidProgramId(programId);

  const program = await UmrahProgram.findOne({
    _id: programId,
    isDeleted: false,
  })
    .populate("createdBy", "name email role")
    .populate("updatedBy", "name email role");

  if (!program) {
    throw new Error("Umrah program not found");
  }

  return program;
};

/*
=====================================================
updateUmrahProgram
=====================================================

تحديث برنامج عمرة.

الخطوات:
-----------------------------------------------------
1. جلب البرنامج
2. حفظ نسخة قبل التعديل
3. تحديث البيانات
4. إضافة updatedBy
5. حفظ البرنامج
6. تسجيل Audit Log
=====================================================
*/

export const updateUmrahProgram = async ({
  programId,
  data,
  userId,
  req,
  uploadedImages = [],
  deletedImages = [],
  dependencies = {},
}) => {
  assertValidProgramId(programId);

  const findProgram = dependencies.findProgram || ((filter) => UmrahProgram.findOne(filter));
  const createAudit = dependencies.createAudit || createAuditLog;
  const deleteImages = dependencies.deleteImages || deleteImagesFromDisk;
  const program = await findProgram({
    _id: programId,
    isDeleted: false,
  });

  if (!program) {
    throw new Error("Umrah program not found");
  }

  const before = toPlainProgram(program);
  const deletedUrls = new Set(deletedImages.map(imageUrl).filter(Boolean));
  const currentImages = Array.isArray(program.images) ? program.images : [];
  const supersededImages = currentImages.filter((image) => deletedUrls.has(imageUrl(image)));

  const editable = pickEditableProgramFields(data);
  const targetProgram = {
    ...before,
    ...editable,
    pricing: {
      ...(before.pricing || {}),
      ...(editable.pricing || {}),
    },
    pricingPolicy: {
      ...(before.pricingPolicy || {}),
      ...(editable.pricingPolicy || {}),
    },
    capacity: {
      ...before.capacity,
      ...(data?.capacity || {}),
    },
  };
  const targetPricingMode = targetProgram.pricing?.mode || "FIXED";
  targetProgram.pricing.mode = targetPricingMode;
  const shouldReprice =
    packagePricingSignature(before) !== packagePricingSignature(targetProgram);
  if (shouldReprice && (targetProgram.items?.length || targetPricingMode !== "FIXED")) {
    await applyAuthoritativeProgramPricing(targetProgram, dependencies);
    editable.items = targetProgram.items;
    editable.pricing = targetProgram.pricing;
  } else if (!shouldReprice) {
    delete editable.items;
    if (editable.pricing) editable.pricing = before.pricing;
  }
  if (editable.pricing) {
    editable.pricing = {
      ...(before.pricing || {}),
      ...editable.pricing,
    };
  }
  if (editable.pricingPolicy) {
    editable.pricingPolicy = {
      ...(before.pricingPolicy || {}),
      ...editable.pricingPolicy,
    };
  }
  Object.assign(program, editable);

  if (data?.capacity && Object.hasOwn(data.capacity, "totalSeats")) {
    const totalSeats = Number(data.capacity.totalSeats);
    const bookedSeats = Number(program.capacity?.bookedSeats || 0);

    if (totalSeats < bookedSeats) {
      throw new AppError("PROGRAM_CAPACITY_BELOW_BOOKED", 409, "capacity.totalSeats", {
        bookedSeats,
      });
    }

    program.capacity.totalSeats = totalSeats;
  }

  program.updatedBy = userId || null;

  try {
    await program.save();
  } catch (error) {
    if (uploadedImages.length) await deleteImages(uploadedImages).catch(() => undefined);
    throw error;
  }

  await auditUmrahProgram({ req, action: AUDIT_ACTIONS.UPDATE, program, before, createAudit });
  if (supersededImages.length) {
    await deleteImages(supersededImages.map(imageUrl)).catch(() => undefined);
  }

  return program;
};

/*
=====================================================
changeUmrahProgramStatus
=====================================================

تغيير حالة البرنامج فقط.

مثال:
-----------------------------------------------------
draft -> active
active -> inactive
active -> sold_out
=====================================================
*/

export const changeUmrahProgramStatus = async ({
  programId,
  status,
  userId,
  req,
  dependencies = {},
}) => {
  assertValidProgramId(programId);

  const program = await UmrahProgram.findOne({
    _id: programId,
    isDeleted: false,
  });

  if (!program) {
    throw new Error("Umrah program not found");
  }

  const allowedCurrentStatuses = new Set([
    UMRAH_PROGRAM_STATUS.DRAFT,
    UMRAH_PROGRAM_STATUS.ACTIVE,
    UMRAH_PROGRAM_STATUS.INACTIVE,
  ]);
  const allowedRequestedStatuses = new Set([
    UMRAH_PROGRAM_STATUS.ACTIVE,
    UMRAH_PROGRAM_STATUS.INACTIVE,
  ]);

  if (!allowedCurrentStatuses.has(program.status) || !allowedRequestedStatuses.has(status)) {
    throw new AppError("INVALID_UMRAH_PROGRAM_STATUS_TRANSITION", 409, "status", {
      currentStatus: program.status,
      requestedStatus: status,
    });
  }

  if (
    status === UMRAH_PROGRAM_STATUS.ACTIVE &&
    Number(program.capacity?.availableSeats || 0) <= 0
  ) {
    throw new AppError("PROGRAM_CAPACITY_INSUFFICIENT", 409, "status");
  }

  if (status === UMRAH_PROGRAM_STATUS.ACTIVE) {
    const validateComposition = dependencies.validateComposition || validateReadyPackageCompositionForPublication;
    await validateComposition({ program });
  }

  const before = toPlainProgram(program);

  program.status = status;
  program.isActive = status === UMRAH_PROGRAM_STATUS.ACTIVE;
  program.updatedBy = userId || null;

  await program.save();

  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.STATUS_CHANGE,
    entity: AUDIT_ENTITIES.UMRAH_PROGRAM,
    entityId: program._id,
    before: sanitizeUmrahProgramAudit(before),
    after: sanitizeUmrahProgramAudit(program),
    metadata: {
      newStatus: status,
    },
  });

  return program;
};

const PROGRAM_CAPACITY_UPDATE_RETRIES = 5;

const normalizeRequestedSeats = (value) => {
  const seats = Number(value);

  if (!Number.isFinite(seats) || seats <= 0 || !Number.isInteger(seats)) {
    throw new AppError(
      "INVALID_SEAT_COUNT",
      400,
      "seats",
    );
  }

  return seats;
};

export const reserveProgramSeats = async ({
  programId,
  seats = 1,
  req,
  session = null,
}) => {
  assertValidProgramId(programId);
  const requestedSeats = normalizeRequestedSeats(seats);

  for (let attempt = 0; attempt < PROGRAM_CAPACITY_UPDATE_RETRIES; attempt += 1) {
    let beforeQuery = UmrahProgram.findOne({
      _id: programId,
      isDeleted: false,
      isActive: true,
    });
    if (session) beforeQuery = beforeQuery.session(session);
    const before = await beforeQuery.lean();

    if (!before) {
      throw new AppError("PROGRAM_NOT_FOUND", 404, "program");
    }

    if (before.status !== UMRAH_PROGRAM_STATUS.ACTIVE) {
      throw new AppError("PROGRAM_NOT_BOOKABLE", 400, "program");
    }

    const totalSeats = Number(before.capacity?.totalSeats || 0);
    const availableSeats = Number(before.capacity?.availableSeats || 0);
    const bookedSeats = Number(before.capacity?.bookedSeats || 0);

    if (availableSeats < requestedSeats) {
      throw new AppError(
        "PROGRAM_CAPACITY_INSUFFICIENT",
        400,
        "seats",
        { available: availableSeats, requested: requestedSeats },
      );
    }

    const nextAvailableSeats = availableSeats - requestedSeats;
    const update = {
      $set: {
        "capacity.bookedSeats": bookedSeats + requestedSeats,
        "capacity.availableSeats": nextAvailableSeats,
        status: nextAvailableSeats === 0
          ? UMRAH_PROGRAM_STATUS.SOLD_OUT
          : UMRAH_PROGRAM_STATUS.ACTIVE,
      },
    };

    if (req?.user?._id) update.$set.updatedBy = req.user._id;

    const program = await UmrahProgram.findOneAndUpdate(
      {
        _id: programId,
        isDeleted: false,
        isActive: true,
        status: UMRAH_PROGRAM_STATUS.ACTIVE,
        "capacity.totalSeats": totalSeats,
        "capacity.availableSeats": { $eq: availableSeats, $gte: requestedSeats },
        "capacity.bookedSeats": bookedSeats,
      },
      update,
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    );

    if (!program) continue;

    await createAuditLog({
      req,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.UMRAH_PROGRAM,
      entityId: program._id,
      before: sanitizeUmrahProgramAudit(before),
      after: sanitizeUmrahProgramAudit(program),
      metadata: { operation: "reserve_seats", seats: requestedSeats },
      session,
    });

    return program;
  }

  throw new AppError(
    "PROGRAM_RESERVATION_CONFLICT",
    409,
    "seats",
  );
};

/*
=====================================================
releaseProgramSeats
=====================================================

إرجاع مقاعد للبرنامج.

تستخدم لاحقًا عند:
-----------------------------------------------------
- إلغاء الحجز
- فشل الدفع
- حذف الحجز

الخطوات:
-----------------------------------------------------
1. جلب البرنامج
2. تقليل bookedSeats
3. زيادة availableSeats
4. إذا كان البرنامج sold_out وصارت فيه مقاعد، يرجع active
=====================================================
*/

export const releaseProgramSeats = async ({
  programId,
  seats = 1,
  req,
  session = null,
}) => {
  assertValidProgramId(programId);
  const requestedSeats = normalizeRequestedSeats(seats);

  for (let attempt = 0; attempt < PROGRAM_CAPACITY_UPDATE_RETRIES; attempt += 1) {
    let beforeQuery = UmrahProgram.findOne({ _id: programId });
    if (session) beforeQuery = beforeQuery.session(session);
    const before = await beforeQuery.lean();

    if (!before) {
      throw new AppError("PROGRAM_NOT_FOUND", 404, "program");
    }

    const totalSeats = Number(before.capacity?.totalSeats || 0);
    const bookedSeats = Number(before.capacity?.bookedSeats || 0);
    const availableSeats = Number(before.capacity?.availableSeats || 0);
    const actualReleasedSeats = Math.min(requestedSeats, bookedSeats);

    if (actualReleasedSeats <= 0) {
      const query = UmrahProgram.findById(programId);
      if (session) query.session(session);
      return query;
    }

    const nextAvailableSeats = Math.min(
      availableSeats + actualReleasedSeats,
      totalSeats,
    );
    const nextStatus =
      !before.isDeleted && before.status === UMRAH_PROGRAM_STATUS.SOLD_OUT && nextAvailableSeats > 0
        ? UMRAH_PROGRAM_STATUS.ACTIVE
        : before.status;
    const update = {
      $set: {
        "capacity.bookedSeats": bookedSeats - actualReleasedSeats,
        "capacity.availableSeats": nextAvailableSeats,
        status: nextStatus,
      },
    };

    if (req?.user?._id) update.$set.updatedBy = req.user._id;

    const program = await UmrahProgram.findOneAndUpdate(
      {
        _id: programId,
        "capacity.totalSeats": totalSeats,
        "capacity.bookedSeats": bookedSeats,
        "capacity.availableSeats": availableSeats,
      },
      update,
      { new: true, runValidators: true, ...(session ? { session } : {}) },
    );

    if (!program) continue;

    await createAuditLog({
      req,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.UMRAH_PROGRAM,
      entityId: program._id,
      before: sanitizeUmrahProgramAudit(before),
      after: sanitizeUmrahProgramAudit(program),
      metadata: {
        operation: "release_seats",
        requestedSeats,
        releasedSeats: actualReleasedSeats,
      },
      session,
    });

    return program;
  }

  throw new AppError(
    "PROGRAM_RELEASE_CONFLICT",
    409,
    "seats",
  );
};

/*
=====================================================
softDeleteUmrahProgram
=====================================================

حذف برنامج العمرة حذفًا ناعمًا.

لا يتم حذف البرنامج نهائيًا من قاعدة البيانات.
=====================================================
*/

export const softDeleteUmrahProgram = async ({
  programId,
  userId,
  req,
  dependencies = {},
}) => {
  assertValidProgramId(programId);
  const deps = {
    findProgram: (id) => UmrahProgram.findById(id),
    hasActiveDraft: (id) => DraftBooking.exists({
      "program.programId": id,
      status: { $in: [DRAFT_BOOKING_STATUS.DRAFT, DRAFT_BOOKING_STATUS.PENDING_REVIEW] },
      isDeleted: { $ne: true },
    }),
    hasActiveBooking: (id) => Booking.exists({
      "bookingItems.program.programId": id,
      bookingStatus: { $in: [BOOKING_STATUS.DRAFT, BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED] },
      isDeleted: { $ne: true },
    }),
    hasActiveHold: (id) => InventoryHold.exists({
      "programReservation.program": id,
      "programReservation.releasedAt": null,
      isActive: true,
      status: { $in: [
        INVENTORY_HOLD_STATUSES.CREATING,
        INVENTORY_HOLD_STATUSES.HELD,
        INVENTORY_HOLD_STATUSES.RELEASING,
        INVENTORY_HOLD_STATUSES.COMMITTED,
        INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
      ] },
    }),
    softDelete: softDeleteDocument,
    createAudit: createAuditLog,
    ...dependencies,
  };
  const program = await deps.findProgram(programId);

  if (!program) {
    throw new Error("Umrah program not found");
  }

  const dependencyState = await Promise.all([
    deps.hasActiveDraft(program._id),
    deps.hasActiveBooking(program._id),
    deps.hasActiveHold(program._id),
  ]);
  if (Number(program.capacity?.bookedSeats || 0) > 0 || dependencyState.some(Boolean)) {
    throw new AppError("UMRAH_PROGRAM_HAS_ACTIVE_DEPENDENCIES", 409, "program");
  }

  const before = toPlainProgram(program);
  program.status = UMRAH_PROGRAM_STATUS.INACTIVE;
  program.isActive = false;

  const deletedProgram = await deps.softDelete({
    document: program,
    userId,
  });

  await auditUmrahProgram({
    req,
    action: AUDIT_ACTIONS.DELETE,
    program: deletedProgram,
    before,
    createAudit: deps.createAudit,
  });

  return deletedProgram;
};

/*
=====================================================
restoreUmrahProgram
=====================================================

استرجاع برنامج محذوف حذفًا ناعمًا.
=====================================================
*/

export const restoreUmrahProgram = async ({ programId, req }) => {
  assertValidProgramId(programId);
  const program = await UmrahProgram.findById(programId);

  if (!program) {
    throw new Error("Umrah program not found");
  }

  const before = program.toObject();

  const restoredProgram = await restoreDeletedDocument({
    document: program,
  });

  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.RESTORE,
    entity: AUDIT_ENTITIES.UMRAH_PROGRAM,
    entityId: program._id,
    before: sanitizeUmrahProgramAudit(before),
    after: sanitizeUmrahProgramAudit(restoredProgram),
    metadata: {
      module: "umrah-programs",
    },
  });

  return restoredProgram;
};
