import fs from "fs";
import path from "path";
import { buildCancellationPolicyPayload, cancellationPolicyAnchorOptions,
  cancellationPolicyRefundOptions, cancellationPolicyServiceOptions,
  policyDisplayName, policyScopeLabel } from "./AdminCancellationPoliciesPage";

test("builds ordered structured financial rules without free-text calculation", () => {
  const result = buildCancellationPolicyPayload({
    code: "TRIP_STANDARD", version: "2", serviceType: "TRIP",
    windows: [
      { minimumHoursBefore: "24", refundType: "PERCENTAGE", refundValue: "50" },
      { minimumHoursBefore: "72", refundType: "PERCENTAGE", refundValue: "100" },
    ],
    noShowType: "PERCENTAGE", noShowValue: "0",
    irreversibleSupplierCostsAllowed: false,
  });
  expect(result.windows.map((rule) => rule.minimumHoursBefore)).toEqual([72, 24]);
  expect(result.noShow).toEqual({ refundType: "PERCENTAGE", refundValue: 0 });
  expect(result.windows[0].refundValue).toBe(100);
});

test("builds Visa fulfillment-step rules as structured data", () => {
  const result = buildCancellationPolicyPayload({
    beforeStep: "VISA_ISSUED", beforeStepType: "LESS_EXTERNAL_FEES",
    afterStep: "VISA_ISSUED", afterStepType: "PERCENTAGE", afterStepValue: "0",
  });
  expect(result.beforeFulfillmentStep).toEqual({ step: "VISA_ISSUED", refundType: "LESS_EXTERNAL_FEES" });
  expect(result.atOrAfterFulfillmentStep.refundValue).toBe(0);
});

test("omits an empty optional effective-to date instead of sending an invalid date", () => {
  const result = buildCancellationPolicyPayload({ effectiveTo: "" });
  expect(result).not.toHaveProperty("effectiveTo");
});

test("uses the real policy response fields with localized fallbacks and readable scope", () => {
  const policy = { code: "STAGING_TRIP", nameAr: "سياسة الرحلة", nameEn: "Trip policy",
    version: "v1", sectionCode: "PROGRAM_BOOKING", serviceType: "TRIP", countryCode: "SA" };
  expect(policyDisplayName(policy, true)).toBe("سياسة الرحلة");
  expect(policyDisplayName({ code: "FALLBACK" }, false)).toBe("FALLBACK");
  expect(policyScopeLabel(policy, false)).toBe("SA");
  expect(policyScopeLabel({}, true)).toBe("عام");
});

test("table uses UniversalTable accessor/header contract and details do not dump windows JSON", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminCancellationPoliciesPage.jsx"), "utf8");
  expect(source).toContain('accessor: "code"');
  expect(source).toContain('accessor: "version"');
  expect(source).toContain('accessor: "sectionCode"');
  expect(source).toContain('accessor: "serviceType"');
  expect(source).toContain("Cancellation windows");
  expect(source).toContain("One-night penalty");
  expect(source).not.toContain("JSON.stringify(viewing.windows)");
});

test("policy selects keep canonical codes and expose localized Arabic labels", () => {
  expect(cancellationPolicyServiceOptions.find((item) => item.value === "VISA")?.labelAr).toBe("التأشيرة");
  expect(cancellationPolicyRefundOptions.find((item) => item.value === "ONE_NIGHT_PENALTY")?.labelAr).toBe("خصم ليلة واحدة");
  expect(cancellationPolicyAnchorOptions.find((item) => item.value === "SERVICE_START")?.labelAr).toBe("بدء الخدمة");
  expect(cancellationPolicyAnchorOptions.find((item) => item.value === "SERVICE_START")?.labelEn).toBe("Service start");
});

test("list exposes create, independent copy and one clear edit-as-new-version action", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminCancellationPoliciesPage.jsx"), "utf8");
  expect(source).toContain('navigate("new")');
  expect(source).toContain('`${row._id}/clone`');
  expect(source).toContain('`${row._id}/edit`');
  expect(source).toContain("تعديل السياسة بإصدار جديد");
  expect(source).not.toContain('onClick={() => navigate(`${row._id}/versions/new`)}');
  expect(source).not.toContain("UniversalFormModal");
});

test("list reuses the shared responsive state layout without changing row actions", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminCancellationPoliciesPage.jsx"), "utf8");

  expect(source).toContain('className="container-fluid py-app-4"');
  expect(source).toContain('className="relative space-y-app-4"');
  expect(source).toContain('className="flex flex-wrap gap-app-2"');
  expect(source).toContain('action="retry"');
  expect(source).toContain('emptyMessage={ar ? "لا توجد سياسات إلغاء" : "No cancellation policies"}');
  expect(source).toContain('aria-busy={loading}');
});

test("read-only details modal uses full list rows and renders Visa rules separately", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminCancellationPoliciesPage.jsx"), "utf8");

  expect(source).toContain('show={Boolean(viewing)}');
  expect(source).toContain('contentClassName="overflow-hidden !rounded-app-lg border-0 bg-surface shadow-app-lg"');
  expect(source).toContain('value={viewing.isActive ? "active" : "inactive"}');
  expect(source).toContain('viewing.serviceType === "VISA"');
  expect(source).toContain("Before visa issuance");
  expect(source).toContain("Verified external fees are deducted");
  expect(source).toContain('action="close"');
  expect(source).not.toContain("getCancellationPolicy(");
});
