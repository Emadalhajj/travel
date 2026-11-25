/*
=====================================================
Availability Routes
=====================================================

مسارات عرض المنتجات المتاحة حسب فترة برنامج العمرة.

تستخدم في:
- إنشاء برنامج عمرة من لوحة الإدارة
- عرض المنتجات المتاحة حسب startDate و endDate

=====================================================
*/

import express from "express";
import { USER_ROLES } from "../../constants/auth/roles.js";

import { protect, authorize } from "../../middleware/authMiddleware.js";

import {
  getAvailablePackageProducts,
  getPublicAvailablePackageProducts,
  searchPublicAccommodationsController,
} from "../../controllers/availability/availability-controller.js";

const AvailabilityRoute = express.Router();

// Public, projection-limited accommodation catalogue. Mutations remain protected.
AvailabilityRoute.get(
  "/public/accommodations/search",
  searchPublicAccommodationsController,
);

AvailabilityRoute.get(
  "/availability/public/products",
  getPublicAvailablePackageProducts,
);

/*
=====================================================
GET /api/availability/products
=====================================================

Query Params:
- startDate
- endDate
- pilgrimsCount

مثال:
GET /api/availability/products?startDate=2026-05-01&endDate=2026-05-10&pilgrimsCount=2

يرجع:
- التأشيرات المتاحة
- أنواع الغرف المتاحة
- الرحلات المتاحة
- النقل المتاح
- الفنادق المرتبطة بالغرف المتاحة
=====================================================
*/

AvailabilityRoute.get(
  "/availability/products",
  protect,
  authorize(USER_ROLES.USER, USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
  getAvailablePackageProducts,
);

export default AvailabilityRoute;
