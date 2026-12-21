import path from "node:path";

const splitOrigins = (value = "") =>
  String(value).split(",").map((item) => item.trim()).filter(Boolean);

// Explicit environment and provider pairing prevents a test flag, malformed
// value, or staging configuration from enabling live payment collection.
export const getFxCheckoutConfiguration = (env = process.env) => {
  const appEnvironment = String(env.APP_ENV || "").trim().toLowerCase();
  const providerEnvironment = String(env.FX_CHECKOUT_PROVIDER_ENVIRONMENT || "").trim();
  const runtime = String(env.NODE_ENV || "").trim();
  const validPair = (appEnvironment === "test" && runtime === "test" && providerEnvironment === "TEST") ||
    (appEnvironment === "staging" && runtime === "production" && providerEnvironment === "TEST") ||
    (appEnvironment === "production" && runtime === "production" && providerEnvironment === "LIVE");
  return { enabled: env.FX_CHECKOUT_ENABLED === "true" && env.FX_CHECKOUT_CONFIG_REVIEWED === "true" && validPair,
    providerEnvironment: validPair ? providerEnvironment : null };
};

export const getServiceDocumentStorageConfiguration = ({
  env = process.env,
  cwd = process.cwd(),
} = {}) => {
  const mode = String(env.SERVICE_DOCUMENT_STORAGE_MODE || "").trim().toLowerCase();
  const configuredDirectory = String(env.SERVICE_DOCUMENT_STORAGE_PATH || "").trim();
  return {
    mode: mode || "development-local",
    configuredDirectory,
    directory: configuredDirectory
      ? path.resolve(configuredDirectory)
      : path.resolve(cwd, "private-uploads", "service-documents"),
  };
};

export const validateServiceDocumentStorageEnvironment = ({ env = process.env } = {}) => {
  const configuration = getServiceDocumentStorageConfiguration({ env });
  if (env.NODE_ENV !== "production") return configuration;
  if (!["single-node", "shared"].includes(configuration.mode)) {
    throw new Error("SERVICE_DOCUMENT_STORAGE_MODE must be single-node or shared in production");
  }
  if (!configuration.configuredDirectory) {
    throw new Error("SERVICE_DOCUMENT_STORAGE_PATH is required in production");
  }
  if (!path.isAbsolute(configuration.configuredDirectory)) {
    throw new Error("SERVICE_DOCUMENT_STORAGE_PATH must be an absolute path in production");
  }
  return configuration;
};

export const getAllowedOrigins = () => {
  const origins = splitOrigins(process.env.FRONTEND_URL);
  if (origins.length) return origins;
  if (process.env.NODE_ENV === "production") {
    throw new Error("FRONTEND_URL is required in production");
  }
  return ["http://localhost:3000"];
};

export const getTrustProxy = () => {
  const value = String(process.env.TRUST_PROXY || "").trim();
  if (!value) return false;
  if (value === "true") return 1;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
};

export const validateStartupEnvironment = () => {
  const required = ["DB_URL", "DB_NAME", "JWT_SECRET"];
  if (process.env.NODE_ENV === "production") {
    required.push("FRONTEND_URL", "JWT_EXPIRES_IN");
    if (String(process.env.VAT_CONFIGURATION_REVIEWED || "").toLowerCase() !== "true") {
      throw new Error("VAT_CONFIGURATION_REVIEWED=true is required in production");
    }
  }
  const missing = required.filter((key) => !String(process.env[key] || "").trim());
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(", ")}`);

  const authCookieSameSite = String(process.env.AUTH_COOKIE_SAME_SITE || "lax").toLowerCase();
  if (!["lax", "strict", "none"].includes(authCookieSameSite)) {
    throw new Error("AUTH_COOKIE_SAME_SITE must be lax, strict, or none");
  }

  const googleValues = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_CALLBACK_URL"];
  const configuredGoogleValues = googleValues.filter((key) => process.env[key]);
  if (configuredGoogleValues.length > 0 && configuredGoogleValues.length < googleValues.length) {
    throw new Error("Google OAuth configuration is incomplete");
  }

  if (
    process.env.NODE_ENV === "production" &&
    process.env.DUFFEL_ACCESS_TOKEN &&
    !String(process.env.DUFFEL_WEBHOOK_SECRET || "").trim()
  ) {
    throw new Error("DUFFEL_WEBHOOK_SECRET is required when Duffel is enabled in production");
  }

  const emailEnabled = String(process.env.EMAIL_ENABLED ?? "true").toLowerCase() !== "false";
  const emailValues = ["EMAIL_HOST", "EMAIL_USER", "EMAIL_PASS", "EMAIL_FROM"];
  const configuredEmailValues = emailValues.filter((key) =>
    String(process.env[key] || "").trim(),
  );
  if (emailEnabled && process.env.NODE_ENV === "production" && configuredEmailValues.length < emailValues.length) {
    throw new Error("Email configuration is incomplete while email notifications are enabled");
  }
  if (configuredEmailValues.length > 0 && configuredEmailValues.length < emailValues.length) {
    throw new Error("Email configuration is incomplete");
  }
  if (process.env.EMAIL_PORT && (!Number.isInteger(Number(process.env.EMAIL_PORT)) || Number(process.env.EMAIL_PORT) <= 0)) {
    throw new Error("EMAIL_PORT must be a positive integer");
  }
  if (process.env.EMAIL_SECURE && !["true", "false"].includes(String(process.env.EMAIL_SECURE).toLowerCase())) {
    throw new Error("EMAIL_SECURE must be true or false");
  }

  const whatsappEnabled = String(process.env.WHATSAPP_ENABLED || "false").toLowerCase() === "true";
  const whatsappValues = ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"];
  const configuredWhatsAppValues = whatsappValues.filter((key) =>
    String(process.env[key] || "").trim(),
  );
  if ((whatsappEnabled || configuredWhatsAppValues.length > 0) && configuredWhatsAppValues.length < whatsappValues.length) {
    throw new Error("WhatsApp Cloud API configuration is incomplete");
  }

  validateServiceDocumentStorageEnvironment();
  getAllowedOrigins();
};
