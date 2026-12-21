import asyncHandler from "express-async-handler";
import Transport from "../models/transportition/transport-model.js";

import {
  extractUploadedImages,
  deleteImagesFromDisk,
  updateImageArray,
} from "../utils/imageManager.js";
import AppError from "../utils/AppError.js";

import { buildSearchQuery } from "../utils/Builders/buildSearchQuery.js";
import { buildSort } from "../utils/Builders/buildSort.js";
import { buildPagination } from "../utils/Builders/buildPagination.js";
import { assertTransportCapacityCanBeReduced } from "../services/transports/transport-capacity-service.js";
import { retireTransportService } from "../services/transports/transport-service.js";

//get all transportations
const PUBLIC_TRANSPORT_FIELDS =
  "_id vehicleType nameAr nameEn descriptionAr descriptionEn capacity specs features customFeatures images isAlwaysAvailable";

const buildTransportListFilter = (req, { publicRead = false } = {}) => {
  const { search, vehicleType, type, fromCity, toCity, isActive } = req.query;
  //  1️⃣ بناء search
  const filter = {
    ...buildSearchQuery({
      search,
      searchFields: ["nameEn", "nameAr"],
    }),
  };
  // 2️⃣ Filters إضافية
  const requestedVehicleType = vehicleType || type;
  if (requestedVehicleType) filter.vehicleType = requestedVehicleType;

  filter.isDeleted = { $ne: true };
  if (publicRead) {
    filter.isActive = true;
  } else if (isActive !== undefined) {
    filter.isActive = isActive === "true";
  }
  return filter;
};

const listTransports = async (req, res, { publicRead = false } = {}) => {
  const filter = buildTransportListFilter(req, { publicRead });
  //  3️⃣ Sort + Pagination
  const sortOption = buildSort(req.query);
  const { page, skip, limit } = buildPagination(req.query);
  //    4️⃣ Query
  const transportQuery = Transport.find(filter)
    .sort(sortOption)
    .skip(skip)
    .limit(limit);
  if (publicRead) transportQuery.select(PUBLIC_TRANSPORT_FIELDS);

  const [transports, total] = await Promise.all([
    transportQuery,

    Transport.countDocuments(filter),
  ]);

  //    5️⃣ Response
  res.status(200).json({
    success: true,
    total,
    page,
    limit,
    transports,
  });
};

export const getAllTransports = asyncHandler(async (req, res) => {
  await listTransports(req, res, { publicRead: true });
});

export const getAllAdminTransports = asyncHandler(async (req, res) => {
  await listTransports(req, res);
});

//get transport by id

export const getTransportById = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const oneTransport = await Transport.findOne({
    _id: id,
    isActive: true,
    isDeleted: { $ne: true },
  }).select(PUBLIC_TRANSPORT_FIELDS);
  if (!oneTransport) {
    throw new AppError("TRANSPORT_NOT_FOUND", 404);
  }
  res.status(200).json({
    success: true,
    oneTransport,
  });
});

export const getAdminTransportById = asyncHandler(async (req, res) => {
  const oneTransport = await Transport.findOne({
    _id: req.params.id,
    isDeleted: { $ne: true },
  });
  if (!oneTransport) throw new AppError("TRANSPORT_NOT_FOUND", 404);
  res.status(200).json({ success: true, oneTransport });
});

// create new transport

export const createTransport = asyncHandler(async (req, res) => {
  const {
    nameAr,
    nameEn,
    descriptionAr,
    descriptionEn,
    isActive,
    isAlwaysAvailable,
    // specs,
    vehicleType,
    capacity,
    customFeatures: rawCustomFeatures,
    // price,
    // from,
    // to,
  } = req.body;

  const features =
    typeof req.body.features === "string"
      ? JSON.parse(req.body.features)
      : req.body.features || {};

  const specs =
    typeof req.body.specs === "string"
      ? JSON.parse(req.body.specs)
      : req.body.specs || {};
  const customFeatures =
    typeof rawCustomFeatures === "string"
      ? JSON.parse(rawCustomFeatures)
      : rawCustomFeatures || [];

  const images = extractUploadedImages(req, "transport");

  const newTransport = await Transport.create({
    nameAr: nameAr?.trim(),
    nameEn: nameEn?.trim(),
    descriptionAr: descriptionAr?.trim(),
    descriptionEn: descriptionEn?.trim(),
    isActive: isActive !== false,
    isAlwaysAvailable: isAlwaysAvailable !== false,
    features,
    customFeatures,
    vehicleType,
    capacity,
    specs,
    // price,
    // from,
    // to,
    images,
  });
  res.status(200).json({
    success: true,
    message: "تم إنشاء  بنجاح",
    newTransport,
  });
});

//update transport
export const updateTransport = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const transport = await Transport.findById(id);

  if (!transport) {
    return res.status(404).json({
      success: false,
      message: "وسيلة النقل غير موجودة",
    });
  }
  /* 1️⃣ الحقول المسموح تعديلها */
  const allowedFields = [
    "nameEn",
    "nameAr",
    "descriptionEn",
    "descriptionAr",
    "vehicleType",
    "capacity",
    "isActive",
    "isAlwaysAvailable",
    "features",
    "customFeatures",
    "specs",
  ];

  const updateTransport = {};

  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) {
      updateTransport[field] = req.body[field];
    }
  });

  /* 2️⃣ معالجة features */
  if (updateTransport.features) {
    let featuresData = updateTransport.features;

    if (typeof featuresData === "string") {
      try {
        featuresData = JSON.parse(featuresData);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Invalid features format",
        });
      }
    }

    // تنظيف القيم غير boolean
    Object.keys(featuresData).forEach((key) => {
      if (typeof featuresData[key] !== "boolean") {
        delete featuresData[key];
      }
    });

    updateTransport.features = featuresData;
  }

  /* 3️⃣ معالجة specs */
  if (typeof updateTransport.customFeatures === "string") {
    updateTransport.customFeatures = JSON.parse(updateTransport.customFeatures);
  }

  if (updateTransport.specs) {
    let specsData = updateTransport.specs;

    if (typeof specsData === "string") {
      try {
        specsData = JSON.parse(specsData);
      } catch {
        return res.status(400).json({
          success: false,
          message: "Invalid specs format",
        });
      }
    }

    updateTransport.specs = specsData;
  }

  /* 4️⃣ الصور الجديدة */
  if (
    updateTransport.capacity !== undefined &&
    Number(updateTransport.capacity) < Number(transport.capacity || 0)
  ) {
    await assertTransportCapacityCanBeReduced({
      transportId: transport._id,
      nextCapacity: updateTransport.capacity,
    });
  }

  /* 4️⃣ الصور الجديدة */
  const newImages = extractUploadedImages(req, "transport");

  /* 5️⃣ الصور المراد حذفها */
  let imagesToDelete = req.body["deletedImages[]"] ?? [];

  if (!Array.isArray(imagesToDelete)) {
    imagesToDelete = [imagesToDelete];
  }

  /* 6️⃣ تحديث الصور في DB */
  transport.images = updateImageArray({
    currentImages: transport.images,
    imagesToDelete,
    newImages,
  });

  /* 7️⃣ تحديث باقي الحقول */
  Object.assign(transport, updateTransport);

  try {
    await transport.save();
  } catch (error) {
    await deleteImagesFromDisk(newImages).catch(() => undefined);
    throw error;
  }

  await deleteImagesFromDisk(imagesToDelete).catch((error) => {
    console.error("Transport media cleanup failed after persistence", error);
  });

  res.status(200).json({
    success: true,
    message: "updated successfully",
    updatedTransport: transport,
  });
});
// delte tranasport
export const deleteTransport = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await retireTransportService({
    transportId: id,
    actorId: req.user?._id,
  });

  res.status(200).json({
    success: true,
    id,
    message: "تم إيقاف وسيلة النقل بنجاح",
  });
});

// toggel trasport actine
export const toggleTransportStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const transport = await Transport.findById(id);
  if (!transport) {
    return res
      .status(404)
      .json({ success: false, message: "وسيلة النقل غير موجودة" });
  }
  transport.isActive = !transport.isActive;

  await transport.save();

  res.status(200).json({
    success: true,
    message: "تم التغيير بنجاح",
    updatedTransport: transport,
  });
});
