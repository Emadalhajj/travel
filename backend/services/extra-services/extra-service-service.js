import mongoose from "mongoose";

import ExtraService from "../../models/extra-services/extra-service-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import AppError from "../../utils/AppError.js";
import { softDeleteDocument } from "../../utils/softDelete.js";
import { deleteImagesFromDisk } from "../../utils/imageManager.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import { buildProductSort } from "../../utils/buildProductSort.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

export const PUBLIC_EXTRA_SERVICE_FIELDS = [
  "_id",
  "nameAr",
  "nameEn",
  "descriptionAr",
  "descriptionEn",
  "category",
  "pricing.basePrice",
  "pricing.currency",
  "pricingPolicy",
  "images",
  "isAlwaysAvailable",
  "isActive",
].join(" ");

export const EXTRA_SERVICE_MUTABLE_FIELDS = Object.freeze([
  "nameAr",
  "nameEn",
  "descriptionAr",
  "descriptionEn",
  "category",
  "pricing",
  "pricingPolicy",
  "images",
  "isAlwaysAvailable",
  "isActive",
]);

export const pickExtraServiceMutationFields = (source = {}) =>
  EXTRA_SERVICE_MUTABLE_FIELDS.reduce((result, field) => {
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      result[field] = source[field];
    }
    return result;
  }, {});

const activeExtraServiceSelection = (id) => ({
  "data.selectedProducts": {
    $elemMatch: {
      $and: [
        { $or: [
          { category: { $in: ["extraService", "extraServices", "EXTRA_SERVICE"] } },
          { type: { $in: ["extraService", "extraServices", "EXTRA_SERVICE"] } },
          { productType: { $in: ["extraService", "extraServices", "EXTRA_SERVICE"] } },
        ] },
        { $or: [{ extraServiceId: id }, { productId: id }, { refId: id }, { _id: id }] },
      ],
    },
  },
});

const toPlainExtraService = (service) =>
  typeof service?.toObject === "function" ? service.toObject() : { ...service };

const auditExtraService = ({ req, action, service, before = null, createAudit }) =>
  createAudit({
    req,
    action,
    entity: AUDIT_ENTITIES.EXTRA_SERVICE,
    entityId: service._id,
    before,
    after: toPlainExtraService(service),
    metadata: { module: "extra_services", softDelete: Boolean(service.isDeleted) },
  });

export const createExtraServiceMutationService = async ({
  data,
  images = [],
  cleanupImages = images,
  actorId,
  req = null,
  dependencies = {},
}) => {
  const createService = dependencies.createService || ((payload) => ExtraService.create(payload));
  const createAudit = dependencies.createAudit || createAuditLog;
  const deleteImages = dependencies.deleteImages || deleteImagesFromDisk;
  let service;
  try {
    service = await createService({ ...pickExtraServiceMutationFields(data), images, createdBy: actorId });
  } catch (error) {
    if (cleanupImages.length) await deleteImages(cleanupImages).catch(() => undefined);
    throw error;
  }
  await auditExtraService({ req, action: AUDIT_ACTIONS.CREATE, service, createAudit });
  return service;
};

export const updateExtraServiceMutationService = async ({
  extraServiceId,
  data,
  uploadedImages = [],
  deletedImages = [],
  actorId,
  req = null,
  dependencies = {},
}) => {
  assertExtraServiceId(extraServiceId);
  const findService = dependencies.findService || ((filter) => ExtraService.findOne(filter));
  const createAudit = dependencies.createAudit || createAuditLog;
  const deleteImages = dependencies.deleteImages || deleteImagesFromDisk;
  const service = await findService({ _id: extraServiceId, isDeleted: { $ne: true } });
  if (!service) throw new AppError("SERVICE_NOT_FOUND", 404, "extraService");
  const before = toPlainExtraService(service);
  const supersededImages = (service.images || []).filter((image) => deletedImages.includes(image));
  const remainingImages = (service.images || []).filter((image) => !supersededImages.includes(image));
  Object.assign(service, {
    ...pickExtraServiceMutationFields(data),
    images: uploadedImages.length || deletedImages.length
      ? [...remainingImages, ...uploadedImages]
      : service.images,
    updatedBy: actorId,
  });
  try {
    await service.save();
  } catch (error) {
    if (uploadedImages.length) await deleteImages(uploadedImages).catch(() => undefined);
    throw error;
  }
  await auditExtraService({ req, action: AUDIT_ACTIONS.UPDATE, service, before, createAudit });
  if (supersededImages.length) await deleteImages(supersededImages).catch(() => undefined);
  return service;
};

export const retireExtraServiceService = async ({
  extraServiceId,
  actorId,
  req = null,
  dependencies = {},
}) => {
  assertExtraServiceId(extraServiceId);
  const deps = {
    findService: (filter) => ExtraService.findOne(filter),
    hasActiveDraft: (id) => DraftBooking.exists({
      ...activeExtraServiceSelection(id),
      status: { $in: [DRAFT_BOOKING_STATUS.DRAFT, DRAFT_BOOKING_STATUS.PENDING_REVIEW] },
      isDeleted: false,
    }),
    hasActiveBooking: (id) => Booking.exists({
      "bookingItems.extraServices.extraServiceId": id,
      bookingStatus: { $in: [BOOKING_STATUS.DRAFT, BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED] },
      isDeleted: false,
    }),
    hasReservedInventory: (id) => Inventory.exists({
      inventoryType: INVENTORY_TYPES.EXTRA_SERVICE,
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
      inventoryReservations: { $elemMatch: {
        inventoryType: INVENTORY_TYPES.EXTRA_SERVICE,
        itemId: id,
        releasedAt: null,
      } },
    }),
    softDelete: softDeleteDocument,
    createAudit: createAuditLog,
    ...dependencies,
  };
  const service = await deps.findService({ _id: extraServiceId, isDeleted: { $ne: true } });
  if (!service) throw new AppError("SERVICE_NOT_FOUND", 404, "extraService");
  const checks = await Promise.all([
    deps.hasActiveDraft(service._id),
    deps.hasActiveBooking(service._id),
    deps.hasReservedInventory(service._id),
    deps.hasActiveHold(service._id),
  ]);
  if (checks.some(Boolean)) {
    throw new AppError("EXTRA_SERVICE_HAS_ACTIVE_DEPENDENCIES", 409, "extraService");
  }
  const before = toPlainExtraService(service);
  service.isActive = false;
  await deps.softDelete({ document: service, userId: actorId });
  await auditExtraService({ req, action: AUDIT_ACTIONS.DELETE, service, before, createAudit: deps.createAudit });
  return service;
};

export const assertExtraServiceId = (extraServiceId) => {
  if (!mongoose.Types.ObjectId.isValid(extraServiceId)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, "id");
  }
};

const buildSearchFilter = (query = {}) => {
  const filter = {};
  if (query.category) filter.category = query.category;
  if (query.search) {
    filter.$or = [
      { nameAr: { $regex: query.search, $options: "i" } },
      { nameEn: { $regex: query.search, $options: "i" } },
    ];
  }
  return filter;
};

const listExtraServices = async ({ query, filter, publicRead, dependencies = {} }) => {
  const Model = dependencies.ExtraService || ExtraService;
  const { page, skip, limit } = buildPagination(query);
  const sort = buildProductSort({
    value: query.sort,
    priceField: "pricing.basePrice",
  });
  let itemsQuery = Model.find(filter).sort(sort).skip(skip).limit(limit);
  if (publicRead) {
    itemsQuery = itemsQuery.select(PUBLIC_EXTRA_SERVICE_FIELDS);
  } else {
    itemsQuery = itemsQuery
      .populate("createdBy", "firstName lastName username email")
      .populate("updatedBy", "firstName lastName username email");
  }
  const [items, total] = await Promise.all([
    itemsQuery,
    Model.countDocuments(filter),
  ]);
  return { total, page, limit, data: items };
};

export const getPublicExtraServicesService = ({ query = {}, dependencies } = {}) =>
  listExtraServices({
    query,
    dependencies,
    publicRead: true,
    filter: {
      ...buildSearchFilter(query),
      isActive: true,
      isDeleted: { $ne: true },
    },
  });

export const getAdminExtraServicesService = ({ query = {}, dependencies } = {}) => {
  const filter = {
    ...buildSearchFilter(query),
    ...(query.includeDeleted === "true"
      ? {}
      : { isDeleted: { $ne: true } }),
  };
  if (query.isActive !== undefined) filter.isActive = query.isActive === "true";
  return listExtraServices({ query, filter, dependencies, publicRead: false });
};

export const getPublicExtraServiceByIdService = async ({
  extraServiceId,
  dependencies = {},
}) => {
  assertExtraServiceId(extraServiceId);
  const Model = dependencies.ExtraService || ExtraService;
  const service = await Model.findOne({
    _id: extraServiceId,
    isActive: true,
    isDeleted: { $ne: true },
  }).select(PUBLIC_EXTRA_SERVICE_FIELDS);
  if (!service) throw new AppError("SERVICE_NOT_FOUND", 404, "extraService");
  return service;
};

export const getAdminExtraServiceByIdService = async ({
  extraServiceId,
  dependencies = {},
}) => {
  assertExtraServiceId(extraServiceId);
  const Model = dependencies.ExtraService || ExtraService;
  const service = await Model.findById(extraServiceId)
    .populate("createdBy", "firstName lastName username email")
    .populate("updatedBy", "firstName lastName username email");
  if (!service) throw new AppError("SERVICE_NOT_FOUND", 404, "extraService");
  return service;
};

export const toggleExtraServiceStatusService = async ({
  extraServiceId,
  actorId,
  req = null,
  dependencies = {},
}) => {
  assertExtraServiceId(extraServiceId);
  const Model = dependencies.ExtraService || ExtraService;
  const service = await Model.findOne({
    _id: extraServiceId,
    isDeleted: { $ne: true },
  });
  if (!service) throw new AppError("SERVICE_NOT_FOUND", 404, "extraService");
  const before = toPlainExtraService(service);
  service.isActive = !service.isActive;
  service.updatedBy = actorId;
  await service.save();
  await auditExtraService({
    req,
    action: AUDIT_ACTIONS.STATUS_CHANGE,
    service,
    before,
    createAudit: dependencies.createAudit || createAuditLog,
  });
  return service;
};
