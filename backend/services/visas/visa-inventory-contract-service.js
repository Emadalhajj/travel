import Inventory from "../../models/inventory-model.js";
import Visa from "../../models/visa-model.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import AppError from "../../utils/AppError.js";
import { checkInventoryForWholePeriod } from "../availability/inventory-availability-service.js";

const normalizeKey = (value) =>
  String(value || "").replace(/[^a-z]/gi, "").toLowerCase();

export const selectedVisaOf = (draft = {}) => {
  const products =
    draft.data?.selectedProducts || draft.data?.selectedProductsList || [];

  if (!Array.isArray(products)) return null;

  return products.find((item) =>
    ["visa", "visas"].includes(
      normalizeKey(item?.category || item?.type || item?.productType),
    ),
  ) || null;
};

const visaIdOf = (selection = {}) =>
  selection.visaId ||
  selection.refId ||
  selection.productId ||
  selection._id ||
  selection.id ||
  null;

const periodOf = (draft = {}) => ({
  startDate:
    draft.program?.startDate || draft.data?.searchCriteria?.startDate || null,
  endDate:
    draft.program?.endDate || draft.data?.searchCriteria?.endDate || null,
});

const travelerQuantityOf = (draft = {}) =>
  Math.max(
    1,
    Number(
      draft.travelers?.length ||
        draft.data?.searchCriteria?.travelersCount ||
        1,
    ) || 1,
  );

export const assertDraftVisaInventoryContract = async ({
  draft,
  dependencies = {},
  session = null,
}) => {
  const selection = selectedVisaOf(draft);
  if (!selection) return null;

  const visaId = visaIdOf(selection);
  const findVisa = dependencies.findVisa || ((filter) => {
    const query = Visa.findOne(filter);
    if (session) query.session(session);
    return query.lean();
  });
  const checkAvailability =
    dependencies.checkAvailability || checkInventoryForWholePeriod;

  const visa = await findVisa({
    _id: visaId,
    isActive: true,
    isDeleted: { $ne: true },
  });

  if (!visa) {
    throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "visa.visaId");
  }

  if (visa.isAlwaysAvailable === true) {
    return {
      visaId: visa._id,
      isAlwaysAvailable: true,
      quantity: travelerQuantityOf(draft),
    };
  }

  const { startDate, endDate } = periodOf(draft);
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (!startDate || !endDate || !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) || end <= start) {
    throw new AppError("VISA_INVENTORY_PERIOD_REQUIRED", 400, "program");
  }

  const quantity = travelerQuantityOf(draft);
  const availability = await checkAvailability({
    Inventory: dependencies.InventoryModel || Inventory,
    inventoryType: INVENTORY_TYPES.VISA,
    itemId: visa._id,
    startDate,
    endDate,
    requestedQuantity: quantity,
    ...(session ? { session } : {}),
  });

  if (!availability?.isAvailable) {
    throw new AppError("VISA_INVENTORY_UNAVAILABLE", 409, "visa.visaId", {
      reason: availability?.reason || "NOT_ENOUGH",
    });
  }

  return {
    visaId: visa._id,
    isAlwaysAvailable: false,
    startDate,
    endDate,
    quantity,
    availability,
  };
};

