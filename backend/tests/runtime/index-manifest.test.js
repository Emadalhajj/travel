import assert from "node:assert/strict";
import test from "node:test";

import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import { buildPaymentProviderReferenceIndexContract } from "../../constants/payments/payment-index-contracts.js";
import {
  buildExpectedIndexManifest,
  compareIndexManifest,
} from "../../scripts/operations/index-manifest-lib.js";

test("index manifest is derived from schemas and compares important options, not count alone", () => {
  const model = {
    modelName: "Example",
    collection: { name: "examples" },
    schema: { indexes: () => [[{ expiresAt: 1 }, { name: "expiry", expireAfterSeconds: 0 }]] },
  };
  const manifest = buildExpectedIndexManifest([model]);
  assert.deepEqual(manifest, [{
    model: "Example", collection: "examples", key: { expiresAt: 1 },
    options: { name: "expiry", expireAfterSeconds: 0 },
  }]);
  assert.equal(compareIndexManifest({ expected: manifest, actualByCollection: {
    examples: [{ name: "expiry", key: { expiresAt: 1 }, expireAfterSeconds: 0 }],
  } }).ok, true);
  const conflict = compareIndexManifest({ expected: manifest, actualByCollection: {
    examples: [{ name: "expiry", key: { expiresAt: 1 }, expireAfterSeconds: 3600 }],
  } });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.conflicting.length, 1);
});

test("payment provider reference uses the canonical unique partial contract", () => {
  const contract = buildPaymentProviderReferenceIndexContract();
  const found = PaymentTransaction.schema.indexes().find(([keys]) =>
    keys.providerCode === 1 && keys.providerReference === 1);
  assert.ok(found);
  assert.deepEqual(found[0], contract.keys);
  assert.equal(found[1].unique, true);
  assert.equal(found[1].name, contract.name);
  assert.deepEqual(found[1].partialFilterExpression,
    contract.options.partialFilterExpression);
});

test("InventoryHold has only the active unique idempotency index", () => {
  const indexes = InventoryHold.schema.indexes().filter(([keys]) => keys.idempotencyKey === 1);
  assert.equal(indexes.length, 1);
  assert.equal(indexes[0][1].unique, true);
  assert.deepEqual(indexes[0][1].partialFilterExpression, { isActive: true });
});
