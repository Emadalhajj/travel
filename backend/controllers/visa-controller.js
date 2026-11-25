import asyncHandler from "express-async-handler";
import Visa from "../models/visa-model.js";
import { deleteImagesFromDisk } from "../utils/imageManager.js";
import {
  getAdminVisaByIdService,
  getAdminVisasService,
  getPublicVisaByIdService,
  getPublicVisasService,
  retireVisaService,
  assertVisaTypeRelation,
  persistVisaUpdateWithMediaSafety,
} from "../services/visas/visa-service.js";
import { createAuditLog } from "../services/audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../constants/audit/audit-entities.js";
import { resolveVisaCountry } from "../services/validators/newVisa-Validation.js";

// 🟢 جلب جميع  التأشيرات
export const getAllVisas = asyncHandler(async (req, res) => {
  const result = await getPublicVisasService({ query: req.query });
  res.status(200).json({ success: true, ...result });
});

export const getAdminVisas = asyncHandler(async (req, res) => {
  const result = await getAdminVisasService({ query: req.query });
  res.status(200).json({ success: true, ...result });
});

// 🟢 إنشاء  تأشيرة جديد
export const createVisa = asyncHandler(async (req, res) => {
  // const data = JSON.parse(req.body.data); // لأننا نرسل data كـ JSON

  const {
    name,
    description,
    price,
    estimatedExternalFees,
    duration,
    validity,
    visaType,
    countryCode,
    isActive,
    isAlwaysAvailable,
    pricingPolicy,
  } = req.body;

  if (
    !name?.ar ||
    !name?.en ||
    !description?.ar ||
    !description?.en ||
    !visaType ||
    !countryCode
  ) {
    return res
      .status(400)
      .json({ message: "جميع الحقول المطلوبة يجب تعبئتها" });
  }
  const country = resolveVisaCountry(countryCode);
  if (!country) {
    return res.status(400).json({ message: "رمز الدولة غير صالح" });
  }

  // جمع مسارات الصور الجديدة
  const imagePaths =
    req.files?.images?.map((file) => `/uploads/visa/${file.filename}`) || [];

  await assertVisaTypeRelation({
    visaTypeId: visaType,
    requireActive: isActive !== false,
  });

  const visa = await Visa.create({
    name,
    description,
    price: parseFloat(price),
    ...(estimatedExternalFees === undefined ? {} : { estimatedExternalFees: parseFloat(estimatedExternalFees) }),
    duration,
    validity,
    createdBy: req.user._id,
    countryCode: country.code,
    country: { ar: country.ar, en: country.en },
    visaType,
    images: imagePaths, // ← مصفوفة من المسارات
    isActive: isActive ?? true, // استخدم القيمة المرسلة أو القيمة الافتراضية true
    isAlwaysAvailable: isAlwaysAvailable ?? true,
    pricingPolicy,
  });

  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.CREATE,
    entity: AUDIT_ENTITIES.VISA,
    entityId: visa._id,
    after: visa.toObject(),
    metadata: { module: "visas" },
  });

  // Populate لإرجاع البيانات الكاملة
  await visa.populate("createdBy", "nameEn username");
  await visa.populate("visaType", "nameEn nameAr");

  res.status(201).json({
    message: "تم إنشاء التأشيرة بنجاح",
    visa,
  });
});

// 🟢 تتحديث تأشيرة (يدعم إضافة + حذف صور)
export const updateVisa = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const data = req.body;
  const existingVisa = await Visa.findOne({ _id: id, isDeleted: { $ne: true } });

  if (!existingVisa) {
    return res.status(404).json({ message: "لم يتم العثور على التأشيرة" });
  }

  const targetVisaType = data.visaType || existingVisa.visaType;
  const targetIsActive = data.isActive ?? existingVisa.isActive;
  await assertVisaTypeRelation({
    visaTypeId: targetVisaType,
    requireActive: targetIsActive !== false,
  });
  const beforeUpdate = existingVisa.toObject();
  const country = data.countryCode
    ? resolveVisaCountry(data.countryCode)
    : null;
  if (data.countryCode && !country) {
    return res.status(400).json({ message: "رمز الدولة غير صالح" });
  }

  // 1. الصور الجديدة
  const newImagePaths =
    req.files?.images?.map((file) => `/uploads/visa/${file.filename}`) || [];

  // 2. الصور القديمة المحذوفة (نستقبلها كـ مصفوفة)
  let deleteImages =
    req.body["imagesDeleted[]"] || req.body["deleteImages[]"] || [];
  if (!Array.isArray(deleteImages)) {
    deleteImages = [deleteImages];
  }

  // const deleteImages = Array.isArray(req.body["deleteImages[]"])
  //   ? req.body["deleteImages[]"]
  //   : req.body.deleteImages
  //     ? [req.body.deleteImages]
  //     : [];

  // // حذف الصور من السيرفر
  // deleteImages.forEach((imgPath) => {
  //   const fullPath = path.join(
  //     process.cwd(),
  //     "public",
  //     imgPath.replace(/^\/uploads/, ""),
  //   );
  //   if (fs.existsSync(fullPath)) {
  //     fs.unlinkSync(fullPath);
  //   }
  // });

  // تحديث قاعدة البيانات

  const updateData = {
    ...data,
    price: data.price === undefined ? undefined : parseFloat(data.price),
    ...(country
      ? {
        countryCode: country.code,
        country: { ar: country.ar, en: country.en },
      }
      : {}),
    updatedBy: req.user._id,
  };

  Object.keys(updateData).forEach((key) => {
    if (updateData[key] === undefined) delete updateData[key];
  });
  delete updateData["imagesDeleted[]"];
  delete updateData["deleteImages[]"];
  updateData.images = [
    ...(existingVisa.images || []).filter(
      (image) => !deleteImages.includes(String(image)),
    ),
    ...newImagePaths,
  ];

  const updatevisa = await persistVisaUpdateWithMediaSafety({
    persist: () => Visa.findByIdAndUpdate(id, updateData, { new: true })
      .populate({ path: "visaType", select: "nameAr nameEn" })
      .populate("createdBy", "nameEn username")
      .populate("updatedBy", "nameEn username"),
    audit: (updated) => createAuditLog({
      req,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.VISA,
      entityId: updated._id,
      before: beforeUpdate,
      after: updated.toObject(),
      metadata: { module: "visas" },
    }),
    deleteImages: deleteImagesFromDisk,
    oldImages: deleteImages,
    newImages: newImagePaths,
  });

  res.status(200).json({
    message: "تم تحديث التأشيرة بنجاح",
    updatevisa,
  });
});

// 🟢 حذف التأشيرة
export const deleteVisa = asyncHandler(async (req, res) => {
  const visa = await retireVisaService({
    visaId: req.params.id,
    actorId: req.user?._id,
    req,
  });
  res.status(200).json({
    success: true,
    message: "تم إيقاف التأشيرة بنجاح",
    id: visa._id,
  });
});

// 🟢 جلب تأشيرة معينة
export const getVisaById = asyncHandler(async (req, res) => {
  const visa = await getPublicVisaByIdService({ visaId: req.params.id });
  res.status(200).json({ visa });
});

export const getAdminVisaById = asyncHandler(async (req, res) => {
  const visa = await getAdminVisaByIdService({ visaId: req.params.id });
  res.status(200).json({ visa });
});

// 🟢 تبديل حالة التأشيرة (نشطة / متوقفة)

export const toggleVisaStatus = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const visa = await Visa.findOne({ _id: id, isDeleted: { $ne: true } });

  if (!visa) {
    return res.status(404).json({ message: "لم يتم العثور على التأشيرة ❌" });
  }

  if (!visa.isActive) {
    await assertVisaTypeRelation({
      visaTypeId: visa.visaType,
      requireActive: true,
    });
  }

  const before = visa.toObject();
  visa.isActive = !visa.isActive;
  visa.updatedBy = req.user._id;
  await visa.save();

  await createAuditLog({
    req,
    action: AUDIT_ACTIONS.STATUS_CHANGE,
    entity: AUDIT_ENTITIES.VISA,
    entityId: visa._id,
    before,
    after: visa.toObject(),
    metadata: { module: "visas" },
  });

  // Populate
  await visa.populate("createdBy", "nameEn username");
  await visa.populate("updatedBy", "nameEn username");
  await visa.populate("visaType", "nameEn nameAr");

  res.status(200).json({
    message: "تم تبديل حالة التأشيرة بنجاح ✅",
    visa,
  });
});

// عند الإنشاء أو التعديل
