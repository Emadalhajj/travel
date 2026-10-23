import fs from "fs";
import path from "path";
import { buildPolicyFormRequest } from "./AdminCancellationPolicyFormPage";
import {
  cancellationPolicySectionServices,
  cancellationPolicyToFormData,
  createCancellationPolicyFormConfig,
} from "./cancellationPolicyFormConfig";

const policy = {
  _id: "policy-1", code: "TRIP_STANDARD", version: "1", nameAr: "سياسة رحلة", nameEn: "Trip policy",
  sectionCode: "PROGRAM_BOOKING", serviceType: "TRIP", timezone: "Asia/Riyadh", anchor: "DEPARTURE_AT",
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  windows: [{ minimumHoursBefore: 72, refundType: "PERCENTAGE", refundValue: 100 }],
  noShow: { refundType: "PERCENTAGE", refundValue: 0 }, deductions: { irreversibleSupplierCostsAllowed: false },
};

test("copy starts as an independent policy while retaining reviewed calculation rules", () => {
  const form = cancellationPolicyToFormData(policy, "clone");
  expect(form.version).toBe("");
  expect(form.windows).toEqual(policy.windows);
  const request = buildPolicyFormRequest("clone", { ...form, version: "1", effectiveFrom: "2027-01-01" });
  expect(request).not.toHaveProperty("code");
  expect(request.windows[0].refundValue).toBe(100);
});

test.each(["edit-as-new-version", "newVersion"])("%s sends editable rules but not family scope", (mode) => {
  const form = cancellationPolicyToFormData(policy, mode);
  const request = buildPolicyFormRequest(mode, {
    ...form, version: "2", effectiveFrom: "2027-01-01", windows: [{ ...form.windows[0], refundValue: 50 }],
  });
  expect(request.version).toBe("2");
  expect(request.windows[0].refundValue).toBe(50);
  expect(request).not.toHaveProperty("code");
  expect(request).not.toHaveProperty("serviceType");
  expect(policy.windows[0].refundValue).toBe(100);
});

test("service-specific fields use the UniversalForm conditional contract", () => {
  const config = createCancellationPolicyFormConfig("create");
  expect(config.conditionKey).toBe("serviceType");
  expect(config.conditionalFields.VISA.some((field) => field.name === "beforeStepType")).toBe(true);
  expect(config.conditionalFields.EXTRA_SERVICE.some((field) => field.name === "fulfillmentStartedType")).toBe(true);
  expect(config.conditionalFields.TRIP.some((field) => field.name === "windows" && field.type === "array")).toBe(true);
});

test("section selection restricts and auto-selects one supported service while clearing stale rules", () => {
  const config = createCancellationPolicyFormConfig("create");
  const section = config.commonFields.find((field) => field.name === "sectionCode");
  const changed = section.onValueChange({ value: "VISA_BOOKING", next: {
    sectionCode: "VISA_BOOKING", serviceType: "TRIP", anchor: "DEPARTURE_AT",
    windows: [{ minimumHoursBefore: 72, refundType: "PERCENTAGE", refundValue: 100 }],
    noShowType: "PERCENTAGE",
  } });
  expect(changed.serviceType).toBe("VISA");
  expect(changed.anchor).toBe("VISA_ISSUED");
  expect(changed.windows).toEqual([]);
  expect(changed.noShowType).toBe("");
  expect(cancellationPolicySectionServices.TRANSPORT_BOOKING).toEqual([]);
});

test("scope uses country and product selectors and reports the proven supplier lookup gap", () => {
  const config = createCancellationPolicyFormConfig("create", {
    VISA: [{ value: "visa-1", labelAr: "تأشيرة", labelEn: "Visa" }],
  });
  const country = config.commonFields.find((field) => field.name === "countryCode");
  const supplier = config.commonFields.find((field) => field.name === "supplierId");
  const product = config.commonFields.find((field) => field.name === "productId");
  expect(country).toMatchObject({ type: "searchable-select", countryCodeOnly: true });
  expect(supplier).toMatchObject({ type: "select", disabled: true });
  expect(product.options({ serviceType: "VISA" })).toHaveLength(1);
});

test("anchors and refund types are limited to engine-supported contracts", () => {
  const config = createCancellationPolicyFormConfig("create");
  const anchor = config.commonFields.find((field) => field.name === "anchor");
  expect(anchor.options({ serviceType: "TRIP" }).map(({ value }) => value)).toEqual(["DEPARTURE_AT"]);
  const accommodationWindows = config.conditionalFields.ACCOMMODATION.find((field) => field.name === "windows");
  const tripWindows = config.conditionalFields.TRIP.find((field) => field.name === "windows");
  expect(accommodationWindows.fields.find((field) => field.name === "refundType").options.map(({ value }) => value))
    .toEqual(["PERCENTAGE", "ONE_NIGHT_PENALTY"]);
  expect(tripWindows.fields.find((field) => field.name === "refundType").options.map(({ value }) => value))
    .toEqual(["PERCENTAGE"]);
  const visaAfterValue = config.conditionalFields.VISA.find((field) => field.name === "afterStepValue");
  expect(visaAfterValue.required).toBe(true);
});

test("form uses the detail API and UniversalFormPage for direct routes", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminCancellationPolicyFormPage.jsx"), "utf8");
  expect(source).toContain("getCancellationPolicy(policyId)");
  expect(source).toContain("<UniversalFormPage");
  expect(source).not.toContain("UniversalFormModal");
  expect(source).toContain("savingRef.current");
});
