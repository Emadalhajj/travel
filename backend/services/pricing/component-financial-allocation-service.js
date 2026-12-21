import AppError from "../../utils/AppError.js";
import { roundPrice } from "../../utils/roundPrice.js";

const cents = (value) => Math.round(Number(value || 0) * 100);
const money = (value) => roundPrice(value / 100);
const idOf = (value) => String(value?._id || value?.id || value || "");

export const assertReadyPackageAllocationWeights = (items = []) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError("PACKAGE_ALLOCATION_WEIGHTS_REQUIRED", 409, "items");
  }
  const weights = items.map((item, index) => {
    const weight = Number(item?.refundAllocationWeight);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
      throw new AppError("PACKAGE_ALLOCATION_WEIGHT_INVALID", 409,
        `items.${index}.refundAllocationWeight`);
    }
    return weight;
  });
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 100) > 0.000001) {
    throw new AppError("PACKAGE_ALLOCATION_WEIGHTS_TOTAL_INVALID", 409, "items", { total });
  }
  return weights;
};

// Largest-remainder allocation in minor currency units. Stable index ordering
// makes equal remainders deterministic and guarantees exact reconciliation.
export const allocateMoneyByWeights = (amount, weights) => {
  const totalUnits = cents(amount);
  const raw = weights.map((weight) => totalUnits * (Number(weight) / 100));
  const units = raw.map(Math.floor);
  let remainder = totalUnits - units.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => ({ index, fraction: value - units[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let index = 0; index < remainder; index += 1) units[order[index].index] += 1;
  return units.map(money);
};

const serviceTypeOf = (component = {}) => {
  if (component.componentType === "ROOM_TYPE") return "HOTEL";
  if (component.componentType === "TRIP_DEPARTURE") {
    return String(component.category || "").toLowerCase().includes("ziyarat") ? "ZIYARAT" : "TRIP";
  }
  if (component.componentType === "VISA") return "VISA";
  if (component.componentType === "EXTRA_SERVICE") return "EXTRA_SERVICE";
  return component.componentType || String(component.category || "").toUpperCase();
};

const nightlyAllocation = ({ component, finalAllocated, currency }) => {
  if (component.componentType !== "ROOM_TYPE") return undefined;
  const nights = component.pricingBasis?.nightlyRates;
  if (!Array.isArray(nights) || !nights.length) {
    throw new AppError("PACKAGE_HOTEL_NIGHTLY_ALLOCATION_REQUIRED", 409, "items");
  }
  const weights = nights.map(({ subtotal }) => Number(subtotal || 0));
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) {
    throw new AppError("PACKAGE_HOTEL_NIGHTLY_ALLOCATION_INVALID", 409, "items");
  }
  const percentages = weights.map((value) => (value / total) * 100);
  const allocations = allocateMoneyByWeights(finalAllocated, percentages);
  return nights.map((night, index) => ({
    date: night.date,
    rooms: Number(night.rooms || night.roomsCount || 1),
    weight: Number(percentages[index].toFixed(8)),
    allocatedAmount: allocations[index],
    currency,
  }));
};

const readyPackageSnapshots = ({ quote, composition }) => {
  const weights = assertReadyPackageAllocationWeights(composition);
  if (!Array.isArray(quote?.lines) || quote.lines.length !== 1 || quote.lines[0].sourceType !== "UMRAH_PROGRAM") {
    throw new AppError("PACKAGE_AUTHORITATIVE_PRICING_LINE_REQUIRED", 409, "pricing.lines");
  }
  const fields = {
    grossAllocated: quote.subtotal,
    adminDiscountAllocated: quote.adminDiscountAmount,
    couponDiscountAllocated: quote.couponDiscountAmount,
    netAllocated: quote.taxableAmount,
    taxAllocated: quote.taxAmount,
    finalAllocated: quote.total,
  };
  const allocations = Object.fromEntries(
    Object.entries(fields).map(([key, amount]) => [key, allocateMoneyByWeights(amount, weights)]),
  );
  return composition.map((component, index) => {
    const currency = quote.currency;
    const finalAllocated = allocations.finalAllocated[index];
    return {
      sourceType: component.componentType,
      sourceId: idOf(component.productId || component.refId),
      serviceType: serviceTypeOf(component),
      allocationWeight: weights[index],
      grossAllocated: allocations.grossAllocated[index],
      adminDiscountAllocated: allocations.adminDiscountAllocated[index],
      couponDiscountAllocated: allocations.couponDiscountAllocated[index],
      netAllocated: allocations.netAllocated[index],
      taxAllocated: allocations.taxAllocated[index],
      finalAllocated,
      currency,
      breakdown: {
        nightlyAllocation: nightlyAllocation({ component, finalAllocated, currency }),
      },
    };
  });
};

const customSnapshots = (quote, draft = {}) => (quote?.lines || []).map((line) => {
  const policySnapshot = (draft.componentCancellationPolicies || []).find((component) =>
    String(component.sourceType || "").toUpperCase() === String(line.sourceType || "").toUpperCase() &&
    (!component.sourceId || String(component.sourceId) === idOf(line.sourceId)));
  return ({
  sourceType: line.sourceType,
  sourceId: idOf(line.sourceId),
  serviceType: policySnapshot?.serviceType || serviceTypeOf({ componentType: line.sourceType }),
  allocationWeight: null,
  grossAllocated: Number(line.subtotal || 0),
  adminDiscountAllocated: Number(line.adminDiscount?.amount || 0) + Number(line.draftAdminDiscountAmount || 0),
  couponDiscountAllocated: Number(line.couponDiscountAmount || 0),
  netAllocated: Number(line.taxableAmount || 0),
  taxAllocated: Number(line.tax?.amount || 0),
  finalAllocated: Number(line.total || 0),
  currency: line.currency || quote.currency,
  breakdown: line.breakdown?.nightlyRates ? {
    nightlyAllocation: (() => {
      const rates = line.breakdown.nightlyRates;
      const total = rates.reduce((sum, night) => sum + Number(night.subtotal || 0), 0);
      if (!(total > 0)) return undefined;
      const weights = rates.map((night) => (Number(night.subtotal || 0) / total) * 100);
      const amounts = allocateMoneyByWeights(line.total, weights);
      return rates.map((night, index) => ({ date: night.date,
        rooms: Number(night.roomsCount || 1), weight: Number(weights[index].toFixed(8)),
        allocatedAmount: amounts[index], currency: line.currency || quote.currency }));
    })(),
  } : {},
  });
});

export const buildComponentPricingSnapshots = ({ draft, quote = draft?.pricing }) =>
  String(draft?.bookingContext || "").toUpperCase() === "READY_PACKAGE"
    ? readyPackageSnapshots({ quote, composition: draft?.readyPackageComposition || [] })
    : customSnapshots(quote, draft);

export const applyComponentPricingSnapshots = (draft, quote = draft?.pricing) => {
  draft.componentPricingSnapshots = buildComponentPricingSnapshots({ draft, quote });
  return draft.componentPricingSnapshots;
};
