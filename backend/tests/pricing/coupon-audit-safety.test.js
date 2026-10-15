import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCouponAuditSnapshot,
  createCoupon,
  deleteCoupon,
  updateCoupon,
} from "../../services/pricing/coupon-admin-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";

const ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439012";
const ACTOR_ID = "507f1f77bcf86cd799439013";
const request = { user: { _id: ACTOR_ID }, ip: "127.0.0.1", headers: {} };

const coupon = (overrides = {}) => ({
  _id: ID,
  code: "SAVE20",
  discountType: "PERCENTAGE",
  value: 20,
  currency: null,
  minimumAmount: 100,
  usageLimit: 50,
  perCustomerLimit: 1,
  startsAt: new Date("2026-01-01T00:00:00.000Z"),
  expiresAt: new Date("2026-12-31T00:00:00.000Z"),
  isActive: true,
  isDeleted: false,
  applicableTo: {
    scope: "SELECTED",
    serviceTypes: ["PROGRAM"],
    productIds: [PRODUCT_ID],
  },
  ...overrides,
});

const captureAudit = () => {
  const calls = [];
  return {
    calls,
    createAudit: async (payload) => {
      calls.push(payload);
      return payload;
    },
  };
};

test("coupon is a canonical audit entity", () => {
  assert.equal(AUDIT_ENTITIES.COUPON, "coupon");
});

test("coupon audit snapshot contains the bounded commercial contract", () => {
  assert.deepEqual(Object.keys(buildCouponAuditSnapshot(coupon())), [
    "code", "discountType", "value", "currency", "minimumAmount",
    "usageLimit", "perCustomerLimit", "startsAt", "expiresAt",
    "isActive", "isDeleted", "applicableTo",
  ]);
});

test("coupon audit snapshot normalizes product ids to strings", () => {
  const snapshot = buildCouponAuditSnapshot(coupon({
    applicableTo: { scope: "SELECTED", serviceTypes: ["PROGRAM"], productIds: [{ toString: () => PRODUCT_ID }] },
  }));
  assert.deepEqual(snapshot.applicableTo.productIds, [PRODUCT_ID]);
});

test("coupon audit snapshot excludes claim and usage records", () => {
  const snapshot = buildCouponAuditSnapshot(coupon({
    usageCount: 9,
    usageRecords: [{ user: ACTOR_ID, state: "COMMITTED", pricingSnapshot: { total: 10 } }],
  }));
  assert.equal("usageCount" in snapshot, false);
  assert.equal("usageRecords" in snapshot, false);
});

test("coupon audit snapshot excludes payment, provider, and customer evidence", () => {
  const snapshot = buildCouponAuditSnapshot(coupon({
    paymentTransaction: ID,
    providerPayload: { token: "secret" },
    customer: { email: "person@example.com" },
  }));
  assert.equal("paymentTransaction" in snapshot, false);
  assert.equal("providerPayload" in snapshot, false);
  assert.equal("customer" in snapshot, false);
});

test("coupon audit snapshot supports mongoose-like documents", () => {
  const snapshot = buildCouponAuditSnapshot({ toObject: () => coupon() });
  assert.equal(snapshot.code, "SAVE20");
});

test("create records one successful audit after persistence", async () => {
  const audit = captureAudit();
  let persisted = false;
  await createCoupon({
    data: coupon(), userId: ACTOR_ID, req: request,
    dependencies: {
      validateTargets: async () => undefined,
      createCoupon: async (payload) => { persisted = true; return coupon(payload); },
      createAudit: async (payload) => { assert.equal(persisted, true); return audit.createAudit(payload); },
    },
  });
  assert.equal(audit.calls.length, 1);
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.CREATE);
});

test("create audit carries actor request, entity, and entity id", async () => {
  const audit = captureAudit();
  await createCoupon({
    data: coupon(), userId: ACTOR_ID, req: request,
    dependencies: { validateTargets: async () => undefined, createCoupon: async () => coupon(), createAudit: audit.createAudit },
  });
  assert.equal(audit.calls[0].req, request);
  assert.equal(audit.calls[0].entity, AUDIT_ENTITIES.COUPON);
  assert.equal(audit.calls[0].entityId, ID);
});

test("create audit has no before snapshot", async () => {
  const audit = captureAudit();
  await createCoupon({
    data: coupon(), userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, createCoupon: async () => coupon(), createAudit: audit.createAudit },
  });
  assert.equal(audit.calls[0].before, null);
  assert.equal(audit.calls[0].after.code, "SAVE20");
});

test("target validation failure creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => createCoupon({
    data: coupon(), userId: ACTOR_ID,
    dependencies: {
      validateTargets: async () => { throw new Error("invalid target"); },
      createCoupon: async () => coupon(),
      createAudit: audit.createAudit,
    },
  }), /invalid target/);
  assert.equal(audit.calls.length, 0);
});

test("create persistence failure creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => createCoupon({
    data: coupon(), userId: ACTOR_ID,
    dependencies: {
      validateTargets: async () => undefined,
      createCoupon: async () => { throw new Error("db failed"); },
      createAudit: audit.createAudit,
    },
  }), /db failed/);
  assert.equal(audit.calls.length, 0);
});

test("update records bounded before and after snapshots", async () => {
  const audit = captureAudit();
  const before = coupon();
  const after = coupon({ value: 25, minimumAmount: 200 });
  await updateCoupon({
    id: ID, data: after, userId: ACTOR_ID, req: request,
    dependencies: {
      validateTargets: async () => undefined,
      findCoupon: async () => before,
      updateCoupon: async () => after,
      createAudit: audit.createAudit,
    },
  });
  assert.equal(audit.calls[0].before.value, 20);
  assert.equal(audit.calls[0].after.value, 25);
  assert.equal(audit.calls[0].after.minimumAmount, 200);
});

test("update audit includes eligibility and active changes", async () => {
  const audit = captureAudit();
  const before = coupon();
  const after = coupon({ isActive: false, applicableTo: { scope: "ALL", serviceTypes: [], productIds: [] } });
  await updateCoupon({
    id: ID, data: after, userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, findCoupon: async () => before, updateCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.UPDATE);
  assert.equal(audit.calls[0].after.isActive, false);
  assert.equal(audit.calls[0].after.applicableTo.scope, "ALL");
});

test("update audit records discount type, value, and fixed currency changes", async () => {
  const audit = captureAudit();
  const before = coupon();
  const after = coupon({ discountType: "FIXED", value: 150, currency: "SAR" });
  await updateCoupon({
    id: ID, data: after, userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, findCoupon: async () => before, updateCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.deepEqual(
    [audit.calls[0].before.discountType, audit.calls[0].before.value, audit.calls[0].before.currency],
    ["PERCENTAGE", 20, null],
  );
  assert.deepEqual(
    [audit.calls[0].after.discountType, audit.calls[0].after.value, audit.calls[0].after.currency],
    ["FIXED", 150, "SAR"],
  );
});

test("update audit records usage and per-customer limit changes", async () => {
  const audit = captureAudit();
  const before = coupon();
  const after = coupon({ usageLimit: 100, perCustomerLimit: 3 });
  await updateCoupon({
    id: ID, data: after, userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, findCoupon: async () => before, updateCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.deepEqual([audit.calls[0].after.usageLimit, audit.calls[0].after.perCustomerLimit], [100, 3]);
});

test("update audit records validity window changes", async () => {
  const audit = captureAudit();
  const before = coupon();
  const after = coupon({
    startsAt: new Date("2026-02-01T00:00:00.000Z"),
    expiresAt: new Date("2026-11-30T00:00:00.000Z"),
  });
  await updateCoupon({
    id: ID, data: after, userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, findCoupon: async () => before, updateCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.equal(audit.calls[0].after.startsAt, after.startsAt);
  assert.equal(audit.calls[0].after.expiresAt, after.expiresAt);
});

test("update audit records service and product target changes", async () => {
  const audit = captureAudit();
  const nextProductId = "507f1f77bcf86cd799439014";
  const before = coupon();
  const after = coupon({
    applicableTo: { scope: "SELECTED", serviceTypes: ["VISA"], productIds: [nextProductId] },
  });
  await updateCoupon({
    id: ID, data: after, userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, findCoupon: async () => before, updateCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.deepEqual(audit.calls[0].after.applicableTo.serviceTypes, ["VISA"]);
  assert.deepEqual(audit.calls[0].after.applicableTo.productIds, [nextProductId]);
});

test("audit snapshots never copy the raw request body", async () => {
  const audit = captureAudit();
  const req = { ...request, body: { password: "never-store", providerPayload: { token: "never-store" } } };
  await createCoupon({
    data: coupon(), userId: ACTOR_ID, req,
    dependencies: { validateTargets: async () => undefined, createCoupon: async () => coupon(), createAudit: audit.createAudit },
  });
  assert.equal("body" in audit.calls[0].after, false);
  assert.equal(JSON.stringify(audit.calls[0].after).includes("never-store"), false);
});

test("update target validation failure creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => updateCoupon({
    id: ID, data: coupon(), userId: ACTOR_ID,
    dependencies: { validateTargets: async () => { throw new Error("invalid target"); }, createAudit: audit.createAudit },
  }), /invalid target/);
  assert.equal(audit.calls.length, 0);
});

test("missing update target creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => updateCoupon({
    id: ID, data: coupon(), userId: ACTOR_ID,
    dependencies: { validateTargets: async () => undefined, findCoupon: async () => null, createAudit: audit.createAudit },
  }), (error) => error.statusCode === 404);
  assert.equal(audit.calls.length, 0);
});

test("update persistence failure creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => updateCoupon({
    id: ID, data: coupon(), userId: ACTOR_ID,
    dependencies: {
      validateTargets: async () => undefined,
      findCoupon: async () => coupon(),
      updateCoupon: async () => { throw new Error("db failed"); },
      createAudit: audit.createAudit,
    },
  }), /db failed/);
  assert.equal(audit.calls.length, 0);
});

test("soft delete records before and inactive after snapshots", async () => {
  const audit = captureAudit();
  const before = coupon();
  const after = coupon({ isActive: false, isDeleted: true });
  await deleteCoupon({
    id: ID, userId: ACTOR_ID, req: request,
    dependencies: { findCoupon: async () => before, deleteCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.equal(audit.calls[0].action, AUDIT_ACTIONS.DELETE);
  assert.equal(audit.calls[0].before.isActive, true);
  assert.equal(audit.calls[0].after.isActive, false);
  assert.equal(audit.calls[0].after.isDeleted, true);
  assert.equal(audit.calls[0].metadata.softDelete, true);
});

test("soft delete audit does not expose deletion internals", async () => {
  const audit = captureAudit();
  const after = coupon({ isActive: false, isDeleted: true, deletedBy: ACTOR_ID, deletedAt: new Date() });
  await deleteCoupon({
    id: ID, userId: ACTOR_ID,
    dependencies: { findCoupon: async () => coupon(), deleteCoupon: async () => after, createAudit: audit.createAudit },
  });
  assert.equal("deletedBy" in audit.calls[0].after, false);
  assert.equal("deletedAt" in audit.calls[0].after, false);
});

test("missing delete target creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => deleteCoupon({
    id: ID, userId: ACTOR_ID,
    dependencies: { findCoupon: async () => null, createAudit: audit.createAudit },
  }), (error) => error.statusCode === 404);
  assert.equal(audit.calls.length, 0);
});

test("delete persistence failure creates no success audit", async () => {
  const audit = captureAudit();
  await assert.rejects(() => deleteCoupon({
    id: ID, userId: ACTOR_ID,
    dependencies: {
      findCoupon: async () => coupon(),
      deleteCoupon: async () => { throw new Error("db failed"); },
      createAudit: audit.createAudit,
    },
  }), /db failed/);
  assert.equal(audit.calls.length, 0);
});
