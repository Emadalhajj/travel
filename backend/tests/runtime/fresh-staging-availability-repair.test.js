import assert from "node:assert/strict";
import test from "node:test";

import { assertFreshAvailabilityRepairGate } from "../../scripts/operations/repair-fresh-staging-availability.js";

const environment = {
  NODE_ENV: "production",
  APP_ENV: "staging",
  DB_ENVIRONMENT_ID: "staging",
  DB_URL: "mongodb://example.invalid/travel_staging",
  DB_NAME: "travel_staging",
  STAGING_DB_NAME: "travel_staging",
  PRODUCTION_DB_NAMES: "umrahDB,travel_production",
  DATA_OPERATION_MODE: "execute",
  DATA_OPERATION_CONFIRM: "travel_staging",
};

test("fresh availability repair is explicitly restricted to confirmed travel_staging execution", () => {
  assert.equal(assertFreshAvailabilityRepairGate({ env: environment, args: ["--execute"] }).dbName, "travel_staging");
  assert.throws(() => assertFreshAvailabilityRepairGate({
    env: { ...environment, DATA_OPERATION_CONFIRM: "" }, args: ["--execute"],
  }), /DATA_OPERATION_CONFIRM/);
  assert.throws(() => assertFreshAvailabilityRepairGate({ env: environment, args: [] }), /requires only --execute/);
});
