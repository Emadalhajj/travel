import express from "express";

import {
  protect,
  authorize,
} from "../../middleware/authMiddleware.js";

import {
  getAllInventory,
  getInventoryPeriods,
  createInventory,
  upsertInventoryPeriod,
  deleteInventoryPeriod,
  updateInventory,
  deleteInventory,
} from "../../controllers/inventory/inventory-controller.js";

const InventoryRoute = express.Router();

InventoryRoute.route("/inventory")
  .get(protect, authorize("admin", "superAdmin"), getAllInventory)
  .post(protect, authorize("admin", "superAdmin"), createInventory);

InventoryRoute.get(
  "/inventory/periods",
  protect,
  authorize("admin", "superAdmin"),
  getInventoryPeriods,
);

InventoryRoute.post(
  "/inventory/period",
  protect,
  authorize("admin", "superAdmin"),
  upsertInventoryPeriod,
);

InventoryRoute.delete(
  "/inventory/period",
  protect,
  authorize("admin", "superAdmin"),
  deleteInventoryPeriod,
);

InventoryRoute.route("/inventory/:id")
  .patch(protect, authorize("admin", "superAdmin"), updateInventory)
  .delete(protect, authorize("admin", "superAdmin"), deleteInventory);

export default InventoryRoute;
