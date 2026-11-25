import assert from "node:assert/strict";
import test from "node:test";

import { buildSalesAttributionSnapshot } from "../../services/booking/sales-attribution-service.js";

const ownerId = "507f1f77bcf86cd799439011";

test("sales attribution is derived only from the authenticated actor", () => {
  const capturedAt = new Date("2026-11-19T09:00:00.000Z");
  const website = buildSalesAttributionSnapshot({
    actor: { _id: ownerId, email: "customer@example.test", role: "user" },
    bookingOwnerUserId: ownerId,
    now: capturedAt,
  });
  const admin = buildSalesAttributionSnapshot({
    actor: { _id: "507f1f77bcf86cd799439012", email: "admin@example.test", role: "admin" },
    bookingOwnerUserId: ownerId,
    now: capturedAt,
  });
  const agent = buildSalesAttributionSnapshot({
    actor: {
      _id: "507f1f77bcf86cd799439013",
      email: "agent@example.test",
      firstName: "Agent",
      lastName: "One",
      role: "user",
      commercialProfile: { accountType: "AGENT" },
    },
    bookingOwnerUserId: ownerId,
    now: capturedAt,
  });

  assert.equal(website.channel, "WEBSITE");
  assert.equal(website.salesAgent, null);
  assert.equal(admin.channel, "ADMIN");
  assert.equal(admin.salesAgent, null);
  assert.deepEqual(agent, {
    version: 1,
    channel: "AGENT",
    salesAgent: {
      userId: "507f1f77bcf86cd799439013",
      displayName: "Agent One",
      email: "agent@example.test",
    },
    bookingOwnerUserId: ownerId,
    recordCreatorUserId: "507f1f77bcf86cd799439013",
    capturedAt,
  });
  assert.equal(buildSalesAttributionSnapshot({ actor: null, bookingOwnerUserId: ownerId }), null);
});
