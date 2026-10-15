import mongoose from "mongoose";
import "dotenv/config";

import { connectDmrStagingReadOnly } from "./dmr-staging-safety-gate.js";
import { loadAllModels } from "./load-models.js";
import {
  buildExpectedIndexManifest,
  compareIndexManifest,
} from "./index-manifest-lib.js";

await loadAllModels();
const models = mongoose.modelNames().map((name) => mongoose.model(name));
const manifest = buildExpectedIndexManifest(models);

await connectDmrStagingReadOnly();
const actualByCollection = {};
const failedCollections = [];
try {
  for (const model of models) {
    try {
      actualByCollection[model.collection.name] = await model.collection.indexes();
    } catch (error) {
      if (error?.codeName === "NamespaceNotFound") actualByCollection[model.collection.name] = [];
      else failedCollections.push({ collection: model.collection.name, code: error?.codeName || "INDEX_READ_FAILED" });
    }
  }
} finally {
  await mongoose.disconnect();
}

const report = {
  ...compareIndexManifest({ expected: manifest, actualByCollection }),
  failedCollections,
};
report.ok = report.ok && failedCollections.length === 0;
console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
