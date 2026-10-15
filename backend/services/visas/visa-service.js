import mongoose from "mongoose";
import Visa from "../../models/visa-model.js";
import VisaType from "../../models/visaType-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import AppError from "../../utils/AppError.js";
import { softDeleteDocument } from "../../utils/softDelete.js";
import { buildSearchQuery } from "../../utils/Builders/buildSearchQuery.js";
import { buildProductSort } from "../../utils/buildProductSort.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
export const assertVisaTypeRelation = async ({
  visaTypeId,
  requireActive = true,
  dependencies = {},
}) => {
  if (!mongoose.Types.ObjectId.isValid(visaTypeId) && !dependencies.findVisaType) {
    throw new AppError("VISA_TYPE_NOT_FOUND", 400, "visaType");
  }

  const findVisaType = dependencies.findVisaType || ((filter) => VisaType.findOne(filter).lean());
  const visaType = await findVisaType({
    _id: visaTypeId,
    isDeleted: { $ne: true },
    ...(requireActive ? { isActive: true } : {}),
  });

  if (!visaType) {
    throw new AppError("VISA_TYPE_NOT_AVAILABLE", 409, "visaType");
  }

  return visaType;
};

export const persistVisaUpdateWithMediaSafety = async ({
  persist,
  audit = async () => {},
  deleteImages,
  oldImages = [],
  newImages = [],
}) => {
  let updatedVisa;
  try {
    updatedVisa = await persist();
  } catch (error) {
    if (newImages.length) await deleteImages(newImages).catch(() => undefined);
    throw error;
  }
  await audit(updatedVisa);
  if (oldImages.length) await deleteImages(oldImages).catch(() => undefined);
  return updatedVisa;
};

export const PUBLIC_VISA_PROJECTION = [
  "_id",
  "name",
  "description",
  "duration",
  "validity",
  "price",
  "pricingPolicy",
  "images",
  "visaType",
  "country",
].join(" ");

const visaAliases = ["visa", "visas", "VISA"];
const activeVisaSelection = (id) => ({
  $or: [
    { visa: id },
    {
      "data.selectedProducts": {
        $elemMatch: {
          $and: [
            {
              $or: [
                { category: { $in: visaAliases } },
                { type: { $in: visaAliases } },
                { productType: { $in: visaAliases } },
              ],
            },
            {
              $or: [
                { visaId: id },
                { productId: id },
                { refId: id },
                { _id: id },
              ],
            },
          ],
        },
      },
    },
  ],
});

const listFilter = ({ search, visaType, country, isActive, includeDeleted }) => {
  const filter = {
    ...buildSearchQuery({
      search,
      searchFields: ["name.ar", "name.en", "description.ar", "description.en"],
    }),
  };
  if (visaType) filter.visaType = visaType;
  if (country) filter["country.en"] = country;
  if (isActive !== undefined && isActive !== "") {
    filter.isActive = String(isActive) === "true";
  }
  if (!includeDeleted) filter.isDeleted = { $ne: true };
  return filter;
};

export const getPublicVisasService = async ({ query = {}, dependencies = {} }) => {
  const deps = {
    findActiveTypeIds: () => VisaType.find({
      isActive: true,
      isDeleted: { $ne: true },
    }).distinct("_id"),
    findVisas: (filter) => Visa.find(filter),
    countVisas: (filter) => Visa.countDocuments(filter),
    ...dependencies,
  };
  const { page, skip, limit } = buildPagination(query);
  const activeTypeIds = await deps.findActiveTypeIds();
  const filter = {
    ...listFilter({ ...query, isActive: true, includeDeleted: false }),
    visaType: query.visaType
      ? { $in: activeTypeIds.filter((id) => String(id) === String(query.visaType)) }
      : { $in: activeTypeIds },
  };
  const sort = buildProductSort({ value: query.sort, priceField: "price" });
  const findQuery = deps.findVisas(filter);
  const visasPromise = typeof findQuery.select === "function"
    ? findQuery
        .select(PUBLIC_VISA_PROJECTION)
        .populate("visaType", "nameEn nameAr")
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean()
    : findQuery;
  const [visas, total] = await Promise.all([
    visasPromise,
    deps.countVisas(filter),
  ]);
  return { visas, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const getPublicVisaByIdService = async ({ visaId, dependencies = {} }) => {
  if (!mongoose.Types.ObjectId.isValid(visaId) && !dependencies.findVisa) {
    throw new AppError("VISA_NOT_FOUND", 404, "visa");
  }
  const findVisa = dependencies.findVisa || ((filter) => Visa.findOne(filter));
  const query = findVisa({
    _id: visaId,
    isActive: true,
    isDeleted: { $ne: true },
  });
  const visa = typeof query.select === "function"
    ? await query
        .select(PUBLIC_VISA_PROJECTION)
        .populate({
          path: "visaType",
          select: "nameEn nameAr",
          match: { isActive: true, isDeleted: { $ne: true } },
        })
        .lean()
    : await query;
  if (!visa || !visa.visaType) throw new AppError("VISA_NOT_FOUND", 404, "visa");
  return visa;
};

export const getAdminVisasService = async ({ query = {} }) => {
  const { page, skip, limit } = buildPagination(query);
  const filter = listFilter({
    ...query,
    includeDeleted: String(query.includeDeleted) === "true",
  });
  const sort = buildProductSort({ value: query.sort, priceField: "price" });
  const [visas, total] = await Promise.all([
    Visa.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate("createdBy", "nameEn username")
      .populate("updatedBy", "nameEn username")
      .populate("visaType", "nameEn nameAr isActive isDeleted"),
    Visa.countDocuments(filter),
  ]);
  return { visas, total, page, limit, totalPages: Math.ceil(total / limit) };
};

export const getAdminVisaByIdService = async ({ visaId }) => {
  if (!mongoose.Types.ObjectId.isValid(visaId)) {
    throw new AppError("VISA_NOT_FOUND", 404, "visa");
  }
  const visa = await Visa.findById(visaId)
    .populate("createdBy", "nameEn username")
    .populate("updatedBy", "nameEn username")
    .populate("visaType", "nameEn nameAr isActive isDeleted");
  if (!visa) throw new AppError("VISA_NOT_FOUND", 404, "visa");
  return visa;
};

export const retireVisaService = async ({ visaId, actorId, req = null, dependencies = {} }) => {
  if (!mongoose.Types.ObjectId.isValid(visaId) && !dependencies.findVisa) {
    throw new AppError("VISA_NOT_FOUND", 404, "visa");
  }
  const deps = {
    findVisa: (filter) => Visa.findOne(filter),
    hasActiveDraft: (id) => DraftBooking.exists({
      ...activeVisaSelection(id),
      status: { $in: [DRAFT_BOOKING_STATUS.DRAFT, DRAFT_BOOKING_STATUS.PENDING_REVIEW] },
      isDeleted: false,
    }),
    hasActiveBooking: (id) => Booking.exists({
      $or: [{ visa: id }, { "bookingItems.visa.visaId": id }],
      bookingStatus: { $in: [BOOKING_STATUS.DRAFT, BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED] },
      isDeleted: false,
    }),
    hasReservedInventory: (id) => Inventory.exists({
      inventoryType: INVENTORY_TYPES.VISA,
      itemId: id,
      isDeleted: { $ne: true },
      $or: [{ reserved: { $gt: 0 } }, { blocked: { $gt: 0 } }],
    }),
    hasActiveHold: (id) => InventoryHold.exists({
      status: { $in: [
        INVENTORY_HOLD_STATUSES.CREATING,
        INVENTORY_HOLD_STATUSES.HELD,
        INVENTORY_HOLD_STATUSES.RELEASING,
        INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
      ] },
      isActive: true,
      inventoryReservations: {
        $elemMatch: {
          inventoryType: INVENTORY_TYPES.VISA,
          itemId: id,
          releasedAt: null,
        },
      },
    }),
    softDelete: softDeleteDocument,
    createAudit: createAuditLog,
    ...dependencies,
  };
  const visa = await deps.findVisa({ _id: visaId, isDeleted: { $ne: true } });
  if (!visa) throw new AppError("VISA_NOT_FOUND", 404, "visa");
  const checks = await Promise.all([
    deps.hasActiveDraft(visa._id),
    deps.hasActiveBooking(visa._id),
    deps.hasReservedInventory(visa._id),
    deps.hasActiveHold(visa._id),
  ]);
  if (checks.some(Boolean)) {
    throw new AppError("VISA_HAS_ACTIVE_DEPENDENCIES", 409, "visa");
  }
  const before = visa.toObject();
  visa.isActive = false;
  await deps.softDelete({ document: visa, userId: actorId });
  await deps.createAudit({
    req,
    action: AUDIT_ACTIONS.DELETE,
    entity: AUDIT_ENTITIES.VISA,
    entityId: visa._id,
    before,
    after: visa.toObject(),
    metadata: { module: "visas", softDelete: true },
  });
  return visa;
};
