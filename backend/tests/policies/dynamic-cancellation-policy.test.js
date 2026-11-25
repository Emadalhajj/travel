import test from "node:test";
import assert from "node:assert/strict";

import {
  assertCancellationPolicyCalculation,
  buildCancellationPolicyVersionData,
  createCancellationPolicy,
  resolveEffectiveCancellationPolicy,
  selectMostSpecificCancellationPolicy,
} from "../../services/cancellation-policy-admin-service.js";
import { cloneCancellationPolicyValidation } from "../../services/validators/cancellation-policy-validation.js";
import { resolveDraftCancellationPolicies } from "../../services/policies/cancellation-policy-service.js";
import CancellationPolicy from "../../models/cancellation-policy-model.js";

const policy = (overrides = {}) => ({
  _id: overrides._id || "policy-default",
  code: "TRIP_DYNAMIC",
  version: "1",
  sectionCode: "FLIGHT_BOOKING",
  serviceType: "TRIP",
  anchor: "DEPARTURE_AT",
  timezone: "Asia/Riyadh",
  effectiveFrom: new Date("2026-01-01"),
  windows: [
    { minimumHoursBefore: 72, refundType: "PERCENTAGE", refundValue: 100 },
  ],
  noShow: { refundType: "PERCENTAGE", refundValue: 0 },
  deductions: {},
  supplierCancellation: { resolutions: ["FULL_REFUND"] },
  ...overrides,
});

test("resolver applies product, supplier, country, then default specificity", () => {
  const policies = [
    policy(),
    policy({ _id: "country", countryCode: "SA" }),
    policy({ _id: "supplier", supplierId: "supplier-1" }),
    policy({ _id: "product", productId: "product-1" }),
  ];
  assert.equal(
    selectMostSpecificCancellationPolicy({
      policies,
      context: { countryCode: "SA" },
    })._id,
    "country",
  );
  assert.equal(
    selectMostSpecificCancellationPolicy({
      policies,
      context: { supplierId: "supplier-1" },
    })._id,
    "supplier",
  );
  assert.equal(
    selectMostSpecificCancellationPolicy({
      policies,
      context: { productId: "product-1" },
    })._id,
    "product",
  );
  assert.equal(
    selectMostSpecificCancellationPolicy({ policies, context: {} })._id,
    "policy-default",
  );
});

test("equally specific policy conflict fails closed", () => {
  assert.throws(
    () =>
      selectMostSpecificCancellationPolicy({
        policies: [
          policy({ _id: "a", countryCode: "SA" }),
          policy({ _id: "b", countryCode: "SA" }),
        ],
        context: { countryCode: "SA" },
      }),
    (error) => error.message === "CANCELLATION_POLICY_CONFLICT",
  );
});

test("effective resolver queries active period and returns deterministic winner", async () => {
  let query;
  const model = {
    find: (value) => ({
      lean: async () => {
        query = value;
        return [policy()];
      },
    }),
  };
  const result = await resolveEffectiveCancellationPolicy({
    sectionCode: "FLIGHT_BOOKING",
    serviceType: "TRIP",
    at: new Date("2026-07-01"),
    model,
  });
  assert.equal(result.code, "TRIP_DYNAMIC");
  assert.equal(query.isActive, true);
  assert.ok(query.effectiveFrom.$lte);
});

test("calculation validation rejects invalid dates, windows and percentages", () => {
  assert.throws(() =>
    assertCancellationPolicyCalculation(
      policy({ effectiveTo: new Date("2025-01-01") }),
    ),
  );
  assert.throws(() =>
    assertCancellationPolicyCalculation(
      policy({
        windows: [
          { minimumHoursBefore: 24, refundType: "PERCENTAGE", refundValue: 50 },
          {
            minimumHoursBefore: 72,
            refundType: "PERCENTAGE",
            refundValue: 100,
          },
        ],
      }),
    ),
  );
  assert.throws(() =>
    assertCancellationPolicyCalculation(
      policy({
        windows: [
          {
            minimumHoursBefore: 72,
            refundType: "PERCENTAGE",
            refundValue: 101,
          },
        ],
      }),
    ),
  );
});

test("Visa policy versions require independent 0-100 percentage rules", () => {
  const visa = policy({
    sectionCode: "VISA_BOOKING", serviceType: "VISA", anchor: "VISA_ISSUED", windows: [],
    beforeFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true },
    atOrAfterFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 10, deductVerifiedExternalFees: false },
  });
  assert.doesNotThrow(() => assertCancellationPolicyCalculation(visa));
  assert.throws(
    () => assertCancellationPolicyCalculation({
      ...visa,
      atOrAfterFulfillmentStep: { ...visa.atOrAfterFulfillmentStep, refundValue: 101 },
    }),
    (error) => error.message === "CANCELLATION_POLICY_REFUND_TYPE_INVALID",
  );
});

test("draft receives a full admin policy snapshot and old snapshot remains immutable", async () => {
  const current = policy();
  const draft = {
    _id: "draft",
    bookingContext: "SERVICE",
    serviceType: "TRIP",
    trip: { departureId: "product-1", departureAt: new Date("2027-01-01") },
  };
  const first = await resolveDraftCancellationPolicies(draft, {
    policyResolver: async () => current,
    allowLegacyFallback: false,
  });
  assert.equal(
    first.cancellationPolicySnapshot.resolutionSource,
    "ADMIN_POLICY",
  );
  assert.equal(first.cancellationPolicySnapshot.policyCode, "TRIP_DYNAMIC");
  const historical = structuredClone(first.cancellationPolicySnapshot);
  current.version = "2";
  current.windows[0].refundValue = 50;
  assert.equal(historical.version, "1");
  assert.equal(historical.windows[0].refundValue, 100);
});

test("missing dynamic policy only uses the explicitly enabled legacy path", async () => {
  const draft = {
    bookingContext: "SERVICE",
    serviceType: "TRIP",
    trip: { departureId: "p" },
  };
  const legacy = await resolveDraftCancellationPolicies(draft, {
    policyResolver: async () => null,
  });
  assert.equal(
    legacy.cancellationPolicySnapshot.resolutionSource,
    "LEGACY_REGISTRY",
  );
  await assert.rejects(
    () =>
      resolveDraftCancellationPolicies(draft, {
        policyResolver: async () => null,
        allowLegacyFallback: false,
      }),
    (error) => error.message === "CANCELLATION_POLICY_NOT_FOUND",
  );
});

test("a persisted policy version rejects in-place financial rule mutation", async () => {
  const source = policy();
  delete source._id;
  const document = new CancellationPolicy({
    ...source,
    sectionCode: "FLIGHT_BOOKING",
    nameAr: "سياسة رحلة",
    nameEn: "Trip policy",
    isActive: true,
  });
  document.isNew = false;
  document.nameEn = "Mutated policy";
  await assert.rejects(() => document.save(), /CANCELLATION_POLICY_IMMUTABLE/);
});

test("new version can change calculation rules without mutating its source", () => {
  const source = policy({ nameAr: "سياسة الرحلة", nameEn: "Trip policy" });
  const original = structuredClone(source);
  const next = buildCancellationPolicyVersionData(source, {
    version: "2",
    effectiveFrom: "2027-01-01T00:00:00.000Z",
    isActive: false,
    windows: [
      { minimumHoursBefore: 48, refundType: "PERCENTAGE", refundValue: 75 },
    ],
    noShow: { refundType: "PERCENTAGE", refundValue: 0 },
  });
  assert.equal(next.code, source.code);
  assert.equal(next.version, "2");
  assert.equal(next.windows[0].refundValue, 75);
  assert.deepEqual(source, original);
});

test("new-version validation accepts reviewed rules and rejects invalid percentages", () => {
  const valid = cloneCancellationPolicyValidation.validate({
    version: "2",
    effectiveFrom: "2027-01-01T00:00:00.000Z",
    isActive: false,
    windows: [
      { minimumHoursBefore: 48, refundType: "PERCENTAGE", refundValue: 75 },
    ],
  });
  assert.equal(valid.error, undefined);
  const invalid = cloneCancellationPolicyValidation.validate({
    version: "2",
    effectiveFrom: "2027-01-01T00:00:00.000Z",
    windows: [
      { minimumHoursBefore: 48, refundType: "PERCENTAGE", refundValue: 101 },
    ],
  });
  assert.ok(invalid.error);
});

test("section/service, anchor and refund-type contracts fail closed", () => {
  assert.throws(
    () =>
      assertCancellationPolicyCalculation(
        policy({ sectionCode: "VISA_BOOKING" }),
      ),
    (error) => error.message === "CANCELLATION_POLICY_SECTION_SERVICE_INVALID",
  );
  assert.throws(
    () => assertCancellationPolicyCalculation(policy({ anchor: "CHECK_IN" })),
    (error) => error.message === "CANCELLATION_POLICY_ANCHOR_INVALID",
  );
  assert.throws(
    () =>
      assertCancellationPolicyCalculation(
        policy({
          windows: [
            { minimumHoursBefore: 72, refundType: "ONE_NIGHT_PENALTY" },
          ],
        }),
      ),
    (error) => error.message === "CANCELLATION_POLICY_REFUND_TYPE_INVALID",
  );
});

test("new independent policies receive a generated code and retry a concurrent collision", async () => {
  let calls = 0;
  const model = {
    exists: async () => null,
    create: async (data) => {
      calls += 1;
      if (calls === 1)
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      return { ...data, _id: "created" };
    },
  };
  const source = policy({ nameAr: "سياسة الرحلة", nameEn: "Trip policy" });
  delete source._id;
  delete source.code;
  const generated = ["CP_TRIP_COLLISION", "CP_TRIP_UNIQUE"];
  const result = await createCancellationPolicy({
    data: source,
    userId: null,
    model,
    audit: async () => {},
    codeGenerator: (_data, attempt) => generated[attempt],
  });
  assert.equal(calls, 2);
  assert.equal(result.code, "CP_TRIP_UNIQUE");
});

test("empty supplier and product scope ids are stored as null", async () => {
  let saved;
  const model = {
    exists: async () => null,
    create: async (data) => {
      saved = data;
      return { ...data, _id: "created" };
    },
  };
  const source = policy({ supplierId: "", productId: "" });
  delete source._id;
  delete source.code;
  await createCancellationPolicy({
    data: source,
    userId: null,
    model,
    audit: async () => {},
  });
  assert.equal(saved.supplierId, null);
  assert.equal(saved.productId, null);
});
