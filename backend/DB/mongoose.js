// import mongoose from 'mongoose';
// import dotenv from "dotenv"

// dotenv.config();

// export function connectDB() {
//     try
//     {
//         mongoose.connect(process.env.DB_URL).then(() => {
//         console.log("Connected to MongoDB ✅")
//     }).catch((err) => {
//         console.log("Error connecting to MongoDB ❌", err);
//     })
//     }catch(err){
//         console.log("Error connecting to MongoDB ❌", err);
//     }      
// }

import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

const value = (input) => String(input || "").trim();
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export const isTransientMongoConnectionError = (error) => {
  const code = String(error?.code || "").toUpperCase();
  const message = String(error?.message || "");
  return [
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "ENOTFOUND",
  ].includes(code) || /querySrv|server selection|connection .*timed out/i.test(message);
};

export const getMongoConnectionConfig = ({ env = process.env } = {}) => {
  const dbUrl = value(env.DB_URL);
  const dbName = value(env.DB_NAME);
  const missing = [
    !dbUrl && "DB_URL",
    !dbName && "DB_NAME",
  ].filter(Boolean);

  if (missing.length) {
    throw new Error(`Missing required MongoDB environment variables: ${missing.join(", ")}`);
  }

  const maxPoolSize = Math.max(1, Number(env.DB_MAX_POOL_SIZE) || 20);
  const minPoolSize = Math.min(
    maxPoolSize,
    Math.max(0, Number(env.DB_MIN_POOL_SIZE) || 0),
  );
  const maxConnectAttempts = Math.min(
    5,
    Math.max(1, Number(env.DB_CONNECT_MAX_ATTEMPTS) || 3),
  );
  const retryDelayMs = Math.min(
    10000,
    Math.max(100, Number(env.DB_CONNECT_RETRY_DELAY_MS) || 1000),
  );

  return {
    dbUrl,
    maxConnectAttempts,
    retryDelayMs,
    options: {
      dbName,
      maxPoolSize,
      minPoolSize,
      serverSelectionTimeoutMS: Math.max(
        1000,
        Number(env.DB_SERVER_SELECTION_TIMEOUT_MS) || 10000,
      ),
      socketTimeoutMS: Math.max(
        1000,
        Number(env.DB_SOCKET_TIMEOUT_MS) || 45000,
      ),
    },
  };
};

export async function connectDB({
  env = process.env,
  mongooseClient = mongoose,
  sleep = wait,
  isTransientError = isTransientMongoConnectionError,
} = {}) {
  const {
    dbUrl,
    options,
    maxConnectAttempts,
    retryDelayMs,
  } = getMongoConnectionConfig({ env });

  if (mongooseClient.connection?.readyState === 1) {
    return mongooseClient.connection;
  }

  if (mongooseClient.connection?.readyState === 2) {
    if (typeof mongooseClient.connection.asPromise === "function") {
      await mongooseClient.connection.asPromise();
      return mongooseClient.connection;
    }
    throw new Error("MongoDB connection is already in progress");
  }

  let lastError;
  for (let attempt = 1; attempt <= maxConnectAttempts; attempt += 1) {
    try {
      await mongooseClient.connect(dbUrl, options);
      console.log("✅ Connected to MongoDB Database:", mongooseClient.connection.name);
      return mongooseClient.connection;
    } catch (error) {
      lastError = error;
      const canRetry =
        attempt < maxConnectAttempts && isTransientError(error);
      if (!canRetry) break;

      const delay = retryDelayMs * attempt;
      console.warn(
        `MongoDB connection attempt ${attempt} failed; retrying in ${delay}ms (${String(error?.code || "transient")})`,
      );
      await sleep(delay);
    }
  }

  console.error(
    "❌ MongoDB connection failed:",
    String(lastError?.code || lastError?.name || "unknown"),
  );
  throw lastError;
}
