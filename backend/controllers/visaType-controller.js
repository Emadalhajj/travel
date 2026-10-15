import asyncHandler from "express-async-handler";
import {
  getAdminVisaTypesService,
  getPublicVisaTypesService,
  retireVisaTypeService,
  createVisaTypeService,
  updateVisaTypeService,
} from "../services/visas/visa-type-service.js";

// 🟢 جلب كل الأنواع
export const getAllVisaTypes = asyncHandler(async (req, res) => {
  const visaTypes = await getPublicVisaTypesService();
  res.status(200).json({ visaTypes });
});

export const getAdminVisaTypes = asyncHandler(async (req, res) => {
  const visaTypes = await getAdminVisaTypesService({
    includeDeleted: String(req.query.includeDeleted) === "true",
  });
  res.status(200).json({ visaTypes });
});

// 🟢 إنشاء نوع تأشيرة
export const createVisaType = asyncHandler(async (req, res) => {
  const { nameEn, nameAr, isActive } = req.body;
  
  if (!nameEn || !nameAr) {
    res.status(400);
    throw new Error("Both Arabic and English names are required");
  }

  const visaType = await createVisaTypeService({
    data: { nameEn, nameAr, isActive },
    actorId: req.user?._id,
    req,
  });
  res.status(201).json({ message: "تم إنشاء نوع التأشيرة بنجاح", visaType });
});
// 🟢 تحديث نوع تأشيرة
export const updateVisaType = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { nameEn, nameAr, isActive } = req.body;
  const updatedVisaType = await updateVisaTypeService({
    visaTypeId: id,
    data: { nameEn, nameAr, isActive },
    actorId: req.user?._id,
    req,
  });
  res.status(200).json({ message: "تم التحديث بنجاح", updatedVisaType })

});
// 🟢 حذف نوع تأشيرة

export const deleteVisaType  = asyncHandler(async(req , res)=>{
  const visaType = await retireVisaTypeService({
    visaTypeId: req.params.id,
    actorId: req.user?._id,
    req,
  });
  res.status(200).json({
    message: "تم إيقاف نوع التأشيرة بنجاح",
    id: visaType._id,
  });

})
