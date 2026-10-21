import mongoose from "mongoose";
import { pathToFileURL } from "node:url";

import User from "../../models/user-model.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import { createUserSchema } from "../../services/validators/userValidator.js";
import { resisterValidation } from "../../services/validators/auth-validation.js";
import { hashPassword } from "../../utils/passwordUtils.js";
import { getDatabaseConfig } from "./database-safety.js";
import { assertStagingIdentity } from "./dmr-staging-safety-gate.js";

const text = (env, key) => String(env[key] ?? "").trim();

export const assertFirstAdminBootstrapGate = ({
  env = process.env,
  args = process.argv.slice(2),
} = {}) => {
  const identity = assertStagingIdentity({ env });
  if (text(env, "DATA_OPERATION_MODE") !== "execute") {
    throw new Error("DATA_OPERATION_MODE must equal execute");
  }
  if (text(env, "DATA_OPERATION_CONFIRM") !== identity.dbName) {
    throw new Error("DATA_OPERATION_CONFIRM must exactly match DB_NAME");
  }
  if (text(env, "FIRST_ADMIN_BOOTSTRAP_CONFIRM") !== identity.dbName) {
    throw new Error("FIRST_ADMIN_BOOTSTRAP_CONFIRM must exactly match DB_NAME");
  }
  if (args.length !== 1 || args[0] !== "--execute") {
    throw new Error("First-admin bootstrap requires only --execute");
  }
  return Object.freeze(identity);
};

export const readFirstAdminCredentials = (env = process.env) => {
  const candidate = {
    firstName: text(env, "FIRST_ADMIN_FIRST_NAME") || undefined,
    lastName: text(env, "FIRST_ADMIN_LAST_NAME") || undefined,
    username: text(env, "FIRST_ADMIN_USERNAME"),
    email: text(env, "FIRST_ADMIN_EMAIL").toLowerCase(),
    password: String(env.FIRST_ADMIN_PASSWORD ?? ""),
    role: USER_ROLES.SUPER_ADMIN,
    isActive: true,
  };
  const adminValidation = createUserSchema.validate(candidate, {
    abortEarly: false,
    stripUnknown: true,
  });
  const authValidation = resisterValidation.validate(
    {
      firstName: candidate.firstName,
      lastName: candidate.lastName,
      username: candidate.username,
      email: candidate.email,
      password: candidate.password,
    },
    { abortEarly: false, stripUnknown: true },
  );
  if (adminValidation.error || authValidation.error) {
    throw new Error("FIRST_ADMIN credentials are missing or invalid");
  }
  return Object.freeze(adminValidation.value);
};

export const bootstrapFirstAdmin = async ({
  env = process.env,
  userModel = User,
  passwordHasher = hashPassword,
} = {}) => {
  const credentials = readFirstAdminCredentials(env);
  const existing = await userModel.countDocuments({
    role: { $in: [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN] },
  });
  if (existing !== 0)
    throw new Error("An Admin or SuperAdmin already exists; bootstrap refused");

  const password = await passwordHasher(credentials.password);
  const created = await userModel.create({
    firstName: credentials.firstName,
    lastName: credentials.lastName,
    username: credentials.username,
    email: credentials.email,
    password,
    role: USER_ROLES.SUPER_ADMIN,
    isActive: true,
  });
  return Object.freeze({ id: String(created._id), role: created.role });
};

export const runFirstAdminBootstrap = async ({
  env = process.env,
  args = process.argv.slice(2),
  mongooseInstance = mongoose,
} = {}) => {
  const identity = assertFirstAdminBootstrapGate({ env, args });
  // Validate secrets before opening a database connection, without logging them.
  readFirstAdminCredentials(env);
  const { uri, dbName } = getDatabaseConfig(env);
  await mongooseInstance.connect(uri, {
    dbName,
    autoIndex: false,
    autoCreate: false,
  });
  try {
    const result = await bootstrapFirstAdmin({ env });
    return Object.freeze({ ...result, dbName: identity.dbName });
  } finally {
    await mongooseInstance.disconnect();
  }
};

const SAFE_FAILURES = [
  /must equal/,
  /must exactly match/,
  /requires only --execute/,
  /prohibited by PRODUCTION_DB_NAMES/,
  /missing or malformed/,
  /non-empty denylist/,
  /denylist is malformed/,
  /ambiguous duplicate/,
  /credentials are missing or invalid/,
  /already exists; bootstrap refused/,
];

export const safeBootstrapFailure = (error) => {
  const message = String(error?.message || "");
  return SAFE_FAILURES.some((pattern) => pattern.test(message))
    ? message
    : "Bootstrap failed safely";
};

const isDirectRun =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runFirstAdminBootstrap()
    .then(({ id, role }) => {
      console.log(JSON.stringify({ status: "CREATED", id, role }));
    })
    .catch((error) => {
      console.error(
        JSON.stringify({
          status: "REFUSED",
          reason: safeBootstrapFailure(error),
        }),
      );
      process.exitCode = 1;
    });
}
