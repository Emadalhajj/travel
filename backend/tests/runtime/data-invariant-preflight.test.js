import assert from "node:assert/strict";
import test from "node:test";

import User from "../../models/user-model.js";
import { getAuthoritativeUserCollectionName } from "../../scripts/operations/data-invariant-preflight.js";

test("data invariant preflight derives the authoritative User collection", () => {
  assert.equal(getAuthoritativeUserCollectionName(), User.collection.name);
  assert.equal(getAuthoritativeUserCollectionName(), "User");
});
