// routes/umrah-programs/umrah-program-route.js

/*
=====================================================
Umrah Program Routes
=====================================================

مسارات برامج العمرة.

العميل:
-----------------------------------------------------
- عرض البرامج المتاحة
- عرض تفاصيل برنامج

الإدارة:
-----------------------------------------------------
- إنشاء برنامج
- تحديث برنامج
- تغيير حالة برنامج
- حجز أو إرجاع مقاعد
- حذف ناعم
- استرجاع محذوف

ملاحظة:
-----------------------------------------------------
البرامج هي الأساس الذي ستُبنى عليه الحجوزات لاحقًا.
=====================================================
*/

import express from "express";

import { protect, authorize } from "../../middleware/authMiddleware.js";
import { validate } from "../../middleware/validate.js";
import parseFormData from "../../middleware/parseFormData.js";
import { uploadUmrahProgram } from "../../middleware/upload/index.js";
import {
  createUmrahProgramValidation,
  updateUmrahProgramValidation,
  updateUmrahProgramStatusValidation,
  previewUmrahProgramPricingValidation,
} from "../../services/validators/umrah-programs/umrah-program-validation.js";

import {
  createProgram,
  previewProgramPricing,
  getPrograms,
  getPublicProgramDetails,
  getPublicPrograms,
  getProgramById,
  updateProgram,
  updateProgramStatus,
  deleteProgram,
  restoreProgram,
} from "../../controllers/umrah-programs/umrah-program-controller.js";

const UmrahProgramRoute = express.Router();

const umrahProgramUploadMiddleware = [
  uploadUmrahProgram.fields([
    { name: "images", maxCount: 10 },
  ]),
  parseFormData({
    imagesField: "images",
    uploadPath: "/uploads/umrah-programs",
  }),
];

/*
=====================================================
Public Programs
=====================================================

عرض البرامج المتاحة للعملاء.
=====================================================
*/

UmrahProgramRoute.get(
  "/umrah-programs/public",
  getPublicPrograms,
);

UmrahProgramRoute.get(
  "/umrah-programs/public/:id",
  getPublicProgramDetails,
);

/*
=====================================================
Get Program By ID
=====================================================

عرض تفاصيل برنامج واحد.
=====================================================
*/

UmrahProgramRoute.get(
  "/umrah-programs/:id",
  protect,
  authorize("admin", "superAdmin"),
  getProgramById,
);

/*
=====================================================
Admin Get All Programs
=====================================================

عرض جميع البرامج للإدارة.
=====================================================
*/

UmrahProgramRoute.get(
  "/umrah-programs",
  protect,
  authorize("admin", "superAdmin"),
  getPrograms,
);

/*
=====================================================
Create Program
=====================================================

إنشاء برنامج جديد.
=====================================================
*/

UmrahProgramRoute.post(
  "/umrah-programs/pricing-preview",
  protect,
  authorize("admin", "superAdmin"),
  validate(previewUmrahProgramPricingValidation),
  previewProgramPricing,
);

UmrahProgramRoute.post(
  "/umrah-programs",
  protect,
  authorize("admin", "superAdmin"),
  ...umrahProgramUploadMiddleware,
  validate(createUmrahProgramValidation),
  createProgram,
);

/*
=====================================================
Update Program
=====================================================

تحديث بيانات البرنامج.
=====================================================
*/

UmrahProgramRoute.patch(
  "/umrah-programs/:id",
  protect,
  authorize("admin", "superAdmin"),
  ...umrahProgramUploadMiddleware,
  validate(updateUmrahProgramValidation),
  updateProgram,
);

/*
=====================================================
Update Program Status
=====================================================

تغيير حالة البرنامج.
=====================================================
*/

UmrahProgramRoute.patch(
  "/umrah-programs/:id/status",
  protect,
  authorize("admin", "superAdmin"),
  validate(updateUmrahProgramStatusValidation),
  updateProgramStatus,
);

/*
=====================================================
Soft Delete Program
=====================================================

حذف البرنامج حذفًا ناعمًا.
=====================================================
*/

UmrahProgramRoute.delete(
  "/umrah-programs/:id",
  protect,
  authorize("admin", "superAdmin"),
  deleteProgram,
);

/*
=====================================================
Restore Program
=====================================================

استرجاع البرنامج المحذوف.
=====================================================
*/

UmrahProgramRoute.patch(
  "/umrah-programs/:id/restore",
  protect,
  authorize("admin", "superAdmin"),
  restoreProgram,
);

export default UmrahProgramRoute;
