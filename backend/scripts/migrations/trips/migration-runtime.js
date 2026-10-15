import mongoose from "mongoose";
import "dotenv/config";
import { getDatabaseConfig } from "../../operations/database-safety.js";
import { connectDmrStagingReadOnly } from "../../operations/dmr-staging-safety-gate.js";

export const withDmrReadOnlyDatabase = async (work) => {
  const { db } = await connectDmrStagingReadOnly();
  try {
    return await work(db);
  } finally {
    await mongoose.disconnect();
  }
};

export const withMigrationDatabase = async (work) => {
  const { uri, dbName } = getDatabaseConfig();

  await mongoose.connect(uri, { dbName });
  try {
    return await work(mongoose.connection.db);
  } finally {
    await mongoose.disconnect();
  }
};

export const printReport = (title, report) => {
  console.log(title);
  console.log(JSON.stringify(report, null, 2));
};
