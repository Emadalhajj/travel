const TAX_CALCULATION_METHODS = {
  NONE: "NONE",
  INCLUSIVE: "INCLUSIVE",
  EXCLUSIVE: "EXCLUSIVE",
};

const getTaxCalculationMethod = (tax = {}) => {
  if (tax.enabled !== true) return TAX_CALCULATION_METHODS.NONE;
  return tax.inclusive === true
    ? TAX_CALCULATION_METHODS.INCLUSIVE
    : TAX_CALCULATION_METHODS.EXCLUSIVE;
};

const taxEnabled = (state = {}) =>
  getTaxCalculationMethod(state.pricingPolicy?.tax) !== TAX_CALCULATION_METHODS.NONE;
const discountEnabled = (state = {}) => state.pricingPolicy?.discount?.enabled === true;

const initialPolicyFor = (initialData, initialPolicy) =>
  initialData?.pricingPolicy || initialPolicy?.(initialData) || {};

/*
 * `discountPrice` was historically the effective (already discounted) price
 * for trips and departures.  A pricing policy uses a discount amount instead,
 * so convert only a valid historical reduction when an administrator opens
 * that old record.  Existing records are not migrated or changed until saved.
 */
export const deriveLegacyDiscountPolicyFromPrice = (initialData = {}) => {
  if (initialData?.pricingPolicy) return null;

  const basePrice = Number(initialData?.pricing?.basePrice);
  const discountPrice = Number(initialData?.pricing?.discountPrice);
  if (
    !Number.isFinite(basePrice) ||
    !Number.isFinite(discountPrice) ||
    discountPrice <= 0 ||
    discountPrice >= basePrice
  ) {
    return null;
  }

  return {
    discount: {
      enabled: true,
      type: "FIXED",
      value: basePrice - discountPrice,
      expiresAt: null,
    },
  };
};

export const createPricingPolicyFields = ({
  order = 50,
  visibleWhen,
  initialPolicy,
} = {}) => {
  const withVisibility = (field, fieldVisibleWhen) => ({
    ...field,
    ...(visibleWhen || fieldVisibleWhen
      ? {
          visibleWhen: (state) =>
            (!visibleWhen || visibleWhen(state)) &&
            (!fieldVisibleWhen || fieldVisibleWhen(state)),
        }
      : {}),
  });
  const policy = (initialData) => initialPolicyFor(initialData, initialPolicy);

  return [
  withVisibility({
    name: "pricingPolicy.tax.calculationMethod",
    labelAr: "طريقة احتساب الضريبة",
    labelEn: "Tax Calculation Method",
    type: "select",
    col: 6,
    submit: false,
    initialValue: (initialData) =>
      getTaxCalculationMethod(policy(initialData).tax),
    options: [
      { value: TAX_CALCULATION_METHODS.NONE, labelAr: "بدون ضريبة", labelEn: "No tax" },
      { value: TAX_CALCULATION_METHODS.INCLUSIVE, labelAr: "السعر شامل الضريبة", labelEn: "Tax included in price" },
      { value: TAX_CALCULATION_METHODS.EXCLUSIVE, labelAr: "إضافة الضريبة إلى السعر", labelEn: "Add tax to price" },
    ],
    order,
    onValueChange: ({ value, next }) => {
      const method = Object.values(TAX_CALCULATION_METHODS).includes(value)
        ? value
        : TAX_CALCULATION_METHODS.NONE;

      return {
        ...next,
        pricingPolicy: {
          ...next.pricingPolicy,
          tax: {
            ...next.pricingPolicy?.tax,
            enabled: method !== TAX_CALCULATION_METHODS.NONE,
            inclusive: method === TAX_CALCULATION_METHODS.INCLUSIVE,
          },
        },
      };
    },
  }),
  withVisibility({
    name: "pricingPolicy.tax.rate",
    labelAr: "نسبة الضريبة %",
    labelEn: "Tax Rate %",
    type: "number",
    col: 4,
    min: 0,
    max: 100,
    step: 0.01,
    defaultValue: 0,
    initialValue: (initialData) => policy(initialData).tax?.rate,
    order,
  }, taxEnabled),
  withVisibility({
    name: "pricingPolicy.discount.enabled",
    labelAr: "تطبيق خصم إداري",
    labelEn: "Apply Admin Discount",
    type: "checkbox",
    col: 4,
    defaultValue: false,
    initialValue: (initialData) => policy(initialData).discount?.enabled,
    order: order + 1,
  }),
  withVisibility({
    name: "pricingPolicy.discount.type",
    labelAr: "نوع الخصم",
    labelEn: "Discount Type",
    type: "select",
    col: 4,
    defaultValue: "PERCENTAGE",
    initialValue: (initialData) => policy(initialData).discount?.type,
    options: [{ value: "PERCENTAGE", labelAr: "نسبة مئوية", labelEn: "Percentage" }, { value: "FIXED", labelAr: "مبلغ ثابت", labelEn: "Fixed Amount" }],
    order: order + 1,
  }, discountEnabled),
  withVisibility({
    name: "pricingPolicy.discount.value",
    labelAr: "قيمة الخصم",
    labelEn: "Discount Value",
    type: "number",
    col: 4,
    min: 0,
    step: 0.01,
    defaultValue: 0,
    initialValue: (initialData) => policy(initialData).discount?.value,
    order: order + 1,
  }, discountEnabled),
  withVisibility({
    name: "pricingPolicy.discount.expiresAt",
    labelAr: "تاريخ انتهاء الخصم",
    labelEn: "Discount Expiry Date",
    type: "date",
    col: 6,
    initialValue: (initialData) => policy(initialData).discount?.expiresAt,
    order: order + 2,
  }, discountEnabled),
  withVisibility({
    name: "pricingPolicy.couponEligible",
    labelAr: "السماح للعملاء باستخدام كوبونات الخصم النشطة على هذا المنتج أثناء الحجز",
    labelEn: "Allow customers to use active discount coupons on this product during booking",
    type: "checkbox",
    col: 6,
    defaultValue: false,
    initialValue: (initialData) => policy(initialData).couponEligible,
    order: order + 2,
  }),
];
};
