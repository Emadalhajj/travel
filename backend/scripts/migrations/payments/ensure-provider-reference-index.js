import dotenv from "dotenv";
import mongoose from "mongoose";

import { connectDB } from "../../../DB/mongoose.js";
import PaymentTransaction from "../../../models/payments/paymentTransaction-model.js";
import {
  assertExecuteApproved,
  getDatabaseConfig,
} from "../../operations/database-safety.js";
import {
  PROVIDER_REFERENCE_INDEX_FILTER,
} from "./provider-reference-index-lib.js";
import { buildPaymentProviderReferenceIndexContract } from "../../../constants/payments/payment-index-contracts.js";
import { connectDmrStagingReadOnly } from "../../operations/dmr-staging-safety-gate.js";

dotenv.config();

const providerReferenceIndex = buildPaymentProviderReferenceIndexContract();
const INDEX_NAME = providerReferenceIndex.name;
const keysMatch = (key = {}) =>
  key.providerCode === 1 &&
  key.providerReference === 1 &&
  Object.keys(key).length === 2;

const run = async () => {
  const execute = process.argv.includes("--execute");
  getDatabaseConfig();
  assertExecuteApproved({
    execute,
    operation: "payment provider reference index migration",
  });
  if (execute) await connectDB();
  else await connectDmrStagingReadOnly();

  const collection = PaymentTransaction.collection;
  const indexes = await collection.indexes();
  const current = indexes.find(({ key }) => keysMatch(key));
  const duplicates = await collection.aggregate([
    {
      $match: PROVIDER_REFERENCE_INDEX_FILTER,
    },
    {
      $group: {
        _id: {
          providerCode: "$providerCode",
          providerReference: "$providerReference",
        },
        count: { $sum: 1 },
        transactionIds: { $push: "$_id" },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: 100 },
  ]).toArray();

  if (duplicates.length) {
    console.error(JSON.stringify({
      mode: execute ? "execute" : "dry-run",
      duplicateGroups: duplicates,
    }));
    throw new Error(
      "Duplicate provider references must be resolved before enforcing uniqueness",
    );
  }

  if (current?.unique && current.name === INDEX_NAME) {
    console.log(JSON.stringify({ mode: execute ? "execute" : "dry-run", pending: 0 }));
    return;
  }

  if (!execute) {
    console.log(JSON.stringify({ mode: "dry-run", pending: 1, duplicateGroups: [] }));
    return;
  }

  if (current) await collection.dropIndex(current.name);
  await collection.createIndex(
    providerReferenceIndex.keys,
    providerReferenceIndex.options,
  );
  console.log(JSON.stringify({ mode: "execute", changed: 1 }));
};

try {
  await run();
} finally {
  await mongoose.disconnect();
}
