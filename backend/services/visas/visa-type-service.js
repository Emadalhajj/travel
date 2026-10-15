import mongoose from "mongoose";
import VisaType from "../../models/visaType-model.js";
import Visa from "../../models/visa-model.js";
import AppError from "../../utils/AppError.js";
import { softDeleteDocument } from "../../utils/softDelete.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

export const getPublicVisaTypesService = async ({ dependencies = {} } = {}) => {
  const findVisaTypes = dependencies.findVisaTypes || ((filter) => VisaType.find(filter));
  const query = findVisaTypes({
    isActive: true,
    isDeleted: { $ne: true },
  });
  return typeof query.select === "function"
    ? query.select("_id nameEn nameAr").sort({ createdAt: -1 }).lean()
    : query;
};

export const getAdminVisaTypesService = ({ includeDeleted = false } = {}) =>
  VisaType.find(includeDeleted ? {} : { isDeleted: { $ne: true } })
    .sort({ createdAt: -1 });

const duplicateFilter = ({ nameEn, nameAr, excludeId = null }) => ({
  isDeleted: { $ne: true },
  ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  $or: [
    { nameEn: String(nameEn || "").trim() },
    { nameAr: String(nameAr || "").trim() },
  ],
});

export const createVisaTypeService = async ({ data, actorId, req = null, dependencies = {} }) => {
  const findDuplicate = dependencies.findDuplicate || ((filter) => VisaType.findOne(filter).lean());
  const createVisaType = dependencies.createVisaType || ((value) => VisaType.create(value));
  if (await findDuplicate(duplicateFilter(data))) {
    throw new AppError("VISA_TYPE_DUPLICATE", 409, "visaType");
  }
  const visaType = await createVisaType({
    nameEn: String(data.nameEn).trim(),
    nameAr: String(data.nameAr).trim(),
    isActive: data.isActive ?? true,
  });
  await (dependencies.createAudit || createAuditLog)({
    req,
    action: AUDIT_ACTIONS.CREATE,
    entity: AUDIT_ENTITIES.VISA_TYPE,
    entityId: visaType._id,
    after: visaType.toObject?.() || visaType,
    metadata: { module: "visa_types", actorId: actorId || null },
  });
  return visaType;
};

export const updateVisaTypeService = async ({ visaTypeId, data, actorId, req = null, dependencies = {} }) => {
  if (!mongoose.Types.ObjectId.isValid(visaTypeId) && !dependencies.findVisaType) {
    throw new AppError("VISA_TYPE_NOT_FOUND", 404, "visaType");
  }
  const findVisaType = dependencies.findVisaType || ((filter) => VisaType.findOne(filter));
  const findDuplicate = dependencies.findDuplicate || ((filter) => VisaType.findOne(filter).lean());
  const visaType = await findVisaType({ _id: visaTypeId, isDeleted: { $ne: true } });
  if (!visaType) throw new AppError("VISA_TYPE_NOT_FOUND", 404, "visaType");
  const before = visaType.toObject?.() || { ...visaType };

  const next = {
    nameEn: data.nameEn ?? visaType.nameEn,
    nameAr: data.nameAr ?? visaType.nameAr,
  };
  if (await findDuplicate(duplicateFilter({ ...next, excludeId: visaType._id }))) {
    throw new AppError("VISA_TYPE_DUPLICATE", 409, "visaType");
  }

  if (data.nameEn !== undefined) visaType.nameEn = String(data.nameEn).trim();
  if (data.nameAr !== undefined) visaType.nameAr = String(data.nameAr).trim();
  if (data.isActive !== undefined) visaType.isActive = data.isActive;
  await visaType.save();
  const createAudit = dependencies.createAudit || createAuditLog;
  await createAudit({
    req,
    action: AUDIT_ACTIONS.UPDATE,
    entity: AUDIT_ENTITIES.VISA_TYPE,
    entityId: visaType._id,
    before,
    after: visaType.toObject?.() || visaType,
    metadata: { module: "visa_types", actorId: actorId || null },
  });
  if (data.isActive !== undefined && data.isActive !== before.isActive) {
    await createAudit({
      req,
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.VISA_TYPE,
      entityId: visaType._id,
      before: { isActive: before.isActive },
      after: { isActive: visaType.isActive },
      metadata: { module: "visa_types", actorId: actorId || null },
    });
  }
  return visaType;
};

export const retireVisaTypeService = async ({ visaTypeId, actorId, req = null, dependencies = {} }) => {
  if (!mongoose.Types.ObjectId.isValid(visaTypeId) && !dependencies.findVisaType) {
    throw new AppError("VISA_TYPE_NOT_FOUND", 404, "visaType");
  }
  const deps = {
    findVisaType: (filter) => VisaType.findOne(filter),
    hasActiveVisa: (id) => Visa.exists({
      visaType: id,
      isActive: true,
      isDeleted: { $ne: true },
    }),
    softDelete: softDeleteDocument,
    createAudit: createAuditLog,
    ...dependencies,
  };
  const visaType = await deps.findVisaType({
    _id: visaTypeId,
    isDeleted: { $ne: true },
  });
  if (!visaType) throw new AppError("VISA_TYPE_NOT_FOUND", 404, "visaType");
  if (await deps.hasActiveVisa(visaType._id)) {
    throw new AppError("VISA_TYPE_HAS_ACTIVE_VISAS", 409, "visaType");
  }
  const before = visaType.toObject();
  visaType.isActive = false;
  await deps.softDelete({ document: visaType, userId: actorId });
  await deps.createAudit({
    req,
    action: AUDIT_ACTIONS.DELETE,
    entity: AUDIT_ENTITIES.VISA_TYPE,
    entityId: visaType._id,
    before,
    after: visaType.toObject(),
    metadata: { module: "visa_types", softDelete: true },
  });
  return visaType;
};
