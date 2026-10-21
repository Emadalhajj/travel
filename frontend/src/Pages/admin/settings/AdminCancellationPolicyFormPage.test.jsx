import fs from "fs";
import path from "path";
import { buildPolicyFormRequest } from "./AdminCancellationPolicyFormPage";
import {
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
  expect(form.code).toBe("");
  expect(form.version).toBe("");
  expect(form.windows).toEqual(policy.windows);
  const request = buildPolicyFormRequest("clone", { ...form, code: "TRIP_COPY", version: "1", effectiveFrom: "2027-01-01" });
  expect(request.code).toBe("TRIP_COPY");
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

test("form uses the detail API and UniversalFormPage for direct routes", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminCancellationPolicyFormPage.jsx"), "utf8");
  expect(source).toContain("getCancellationPolicy(policyId)");
  expect(source).toContain("<UniversalFormPage");
  expect(source).not.toContain("UniversalFormModal");
});
