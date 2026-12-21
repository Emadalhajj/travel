import { createPricingPolicyFields } from "./pricingPolicyFields";
import { visaFormConfig } from "../visa/visaFormConfig";
import { vehicleRentalFormConfig } from "../transport/vehicleRentalFormConfig";
import { tripDepartureFormConfig } from "../transport/tripDepartureFormConfig";
import { tripFormConfig } from "../transport/tripFormConfig";
import { roomTypeFormConfig } from "../hotel/roomTypeFormConfig";
import { extraServiceFormConfig } from "../extraServices/extraServiceFormConfig";
import { serializeForApi } from "../../../../Utils/formData/serialize";

const getTaxFields = () => createPricingPolicyFields({ order: 1 });
const getMethodField = () => getTaxFields().find(
  (field) => field.name === "pricingPolicy.tax.calculationMethod",
);

test("room bed type suggests an editable adult capacity", () => {
  const fields = roomTypeFormConfig([]).commonFields;
  const adults = fields.find((field) => field.name === "capacity.maxAdults");
  const bedType = fields.find((field) => field.name === "bedType");
  expect(adults.defaultValue).toBe(4);
  expect(adults.readOnly).not.toBe(true);
  const next = { bedType: "quad", capacity: { maxAdults: 2, maxChildren: 1 } };
  expect(bedType.onValueChange({ value: "quad", next }).capacity).toEqual({ maxAdults: 4, maxChildren: 1 });
  expect(bedType.onValueChange({ value: "suite", next })).toEqual(next);
});

test("room type forms hide discount controls while retaining pricing policy fields", () => {
  const fields = roomTypeFormConfig([]).commonFields;
  const discountFields = fields.filter((field) =>
    field.name.startsWith("pricingPolicy.discount."),
  );
  const legacyDiscountField = fields.find(
    (field) => field.name === "pricing.discountPercent",
  );

  expect(discountFields).toHaveLength(4);
  expect(discountFields.every((field) => field.visibleWhen({}) === false)).toBe(true);
  expect(legacyDiscountField.visibleWhen({})).toBe(false);
  expect(
    fields.some((field) => field.name === "pricingPolicy.tax.calculationMethod"),
  ).toBe(true);
});

describe("shared pricing-policy tax fields", () => {
  it.each([
    ["Visa", () => visaFormConfig([], [])],
    ["Vehicle rental", () => vehicleRentalFormConfig([])],
    ["Trip departure", () => tripDepartureFormConfig([])],
    ["Trip defaults", () => tripFormConfig([])],
    ["Room type", () => roomTypeFormConfig([])],
    ["Extra service", () => extraServiceFormConfig()],
  ])("uses the same tax calculation selector for %s", (_name, createConfig) => {
    const field = createConfig().commonFields.find(
      (item) => item.name === "pricingPolicy.tax.calculationMethod",
    );

    expect(field?.options.map((option) => option.value)).toEqual([
      "NONE",
      "INCLUSIVE",
      "EXCLUSIVE",
    ]);
  });

  it("maps a historical trip effective price to one shared fixed discount on edit", () => {
    const fields = createPricingPolicyFields({
      initialPolicy: (data) => {
        const base = Number(data?.pricing?.basePrice || 0);
        const effective = Number(data?.pricing?.discountPrice || 0);
        return effective > 0 && effective < base
          ? { discount: { enabled: true, type: "FIXED", value: base - effective } }
          : null;
      },
    });

    const getInitialValue = (name) => fields.find((field) => field.name === name).initialValue;
    const legacyTrip = { pricing: { basePrice: 1000, discountPrice: 850 } };
    expect(getInitialValue("pricingPolicy.discount.enabled")(legacyTrip)).toBe(true);
    expect(getInitialValue("pricingPolicy.discount.type")(legacyTrip)).toBe("FIXED");
    expect(getInitialValue("pricingPolicy.discount.value")(legacyTrip)).toBe(150);
  });

  it("derives the displayed method from legacy saved tax fields", () => {
    const field = getMethodField();

    expect(field.initialValue({ pricingPolicy: { tax: { enabled: false, inclusive: true } } })).toBe("NONE");
    expect(field.initialValue({ pricingPolicy: { tax: { enabled: true, inclusive: true } } })).toBe("INCLUSIVE");
    expect(field.initialValue({ pricingPolicy: { tax: { enabled: true, inclusive: false } } })).toBe("EXCLUSIVE");
  });

  it.each([
    ["NONE", { enabled: false, inclusive: false }],
    ["INCLUSIVE", { enabled: true, inclusive: true }],
    ["EXCLUSIVE", { enabled: true, inclusive: false }],
  ])("maps %s to the persisted tax flags without submitting a new API field", (method, tax) => {
    const fields = getTaxFields();
    const field = getMethodField();
    const next = field.onValueChange({
      value: method,
      previous: {},
      next: { pricingPolicy: { tax: { calculationMethod: method, rate: 15 } } },
    });

    expect(next.pricingPolicy.tax).toEqual({
      calculationMethod: method,
      rate: 15,
      ...tax,
    });
    expect(fields.find((item) => item.name === "pricingPolicy.tax.rate").visibleWhen(next)).toBe(method !== "NONE");
    expect(serializeForApi(next, { commonFields: fields })).toEqual({
      pricingPolicy: { tax: { rate: 15, ...tax } },
    });
  });
});
