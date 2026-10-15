import asyncHandler from "express-async-handler";
import { isArabicRequest } from "../../utils/getRequestLanguage.js";
import {
  createExtraServiceMutationService,
  getAdminExtraServiceByIdService,
  getAdminExtraServicesService,
  getPublicExtraServiceByIdService,
  getPublicExtraServicesService,
  retireExtraServiceService,
  toggleExtraServiceStatusService,
  updateExtraServiceMutationService,
} from "../../services/extra-services/extra-service-service.js";

const getUploadedImages = (req) =>
  (req.files?.images || []).map(
    (file) => `/uploads/extra-service/${file.filename}`,
  );

const normalizeImages = (images = []) => {
  if (Array.isArray(images)) return images.filter(Boolean);
  return images ? [images] : [];
};

const getDeletedImages = (body = {}) => {
  const deleted =
    body["deleteImages[]"] ||
    body.deleteImages ||
    body["imagesDeleted[]"] ||
    [];

  if (Array.isArray(deleted)) return deleted;
  return deleted ? [deleted] : [];
};

export const getAllExtraServices = asyncHandler(async (req, res) => {
  const result = await getPublicExtraServicesService({ query: req.query });
  res.status(200).json({ success: true, ...result });
});

export const getAdminExtraServices = asyncHandler(async (req, res) => {
  const result = await getAdminExtraServicesService({ query: req.query });
  res.status(200).json({ success: true, ...result });
});

export const getOneExtraService = asyncHandler(async(req , res)=>{
  const service = await getPublicExtraServiceByIdService({
    extraServiceId: req.params.id,
  });
  res.status(200).json({ success: true, data: service });
})

export const getAdminExtraService = asyncHandler(async (req, res) => {
  const service = await getAdminExtraServiceByIdService({
    extraServiceId: req.params.id,
  });
  res.status(200).json({ success: true, data: service });
});

export const createExtraService = asyncHandler(async(req , res)=>{
    const isArabic = isArabicRequest(req);
    const uploadedImages = getUploadedImages(req);

    const service = await createExtraServiceMutationService({
      data: req.body,
      images: [...normalizeImages(req.body.images), ...uploadedImages],
      cleanupImages: uploadedImages,
      actorId: req.user?._id,
      req,
    });
    res.status(201).json({
        success : true ,
          message: isArabic
      ? "تم إنشاء الخدمة بنجاح"
      : "Extra service created successfully",
        data: service
    })
})

export const updateExtraService = asyncHandler(async(req , res)=>{
     const isArabic = isArabicRequest(req);
  const uploadedImages = getUploadedImages(req);
  const deletedImages = getDeletedImages(req.body);
  const service = await updateExtraServiceMutationService({
    extraServiceId: req.params.id,
    data: req.body,
    uploadedImages,
    deletedImages,
    actorId: req.user?._id,
    req,
  });

  res.status(200).json({
     success: true,
    message: isArabic
      ? "تم تحديث الخدمة بنجاح"
      : "Extra service updated successfully",
    data: service,
  
  })
})

export const deleteExtraService = asyncHandler(async(req , res)=>{
    const isArabic = isArabicRequest(req);
  await retireExtraServiceService({
    extraServiceId: req.params.id,
    actorId: req.user?._id,
    req,
  });
  res.status(200).json({
    success: true,
    message: isArabic
      ? "تم حذف الخدمة بنجاح"
      : "Extra service deleted successfully",
  });

})

export const toggleExtraServiceStatus = asyncHandler(async(req , res)=>{
    const isArabic = isArabicRequest(req);
    const service = await toggleExtraServiceStatusService({
      extraServiceId: req.params.id,
      actorId: req.user?._id,
      req,
    });
    res.status(200).json({
        success : true ,
        data : service ,
        message : isArabic
      ? "تم تحديث الخدمة بنجاح"
      : "Extra service updated successfully",
  
    })
})
