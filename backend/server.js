import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";
import { connectDB } from "./DB/mongoose.js";
import cookieParser from "cookie-parser";
import passport from "./config/passport.js";
import authRouter from "./routes/auth-routes.js";
import visaRouter from "./routes/visa/visa-routes.js";
import visaTypeRouter from "./routes/visa/visaType-routes.js";
import RoomTypeRoute from "./routes/hotel/roomtype-route.js";
import HotelsRoute from "./routes/hotel/hotel-route.js";
import TransportRoutes from "./routes/transport-routes.js";
import tripRoutes, { adminTripRoutes } from "./routes/trips/trip-routers.js";
import tripDepartureRoutes, {
  adminTripDepartureRoutes,
} from "./routes/trips/trip-departure-routes.js";
import duffelProviderRoutes from "./routes/trips/duffel-provider-route.js";
import publicFlightRoutes from "./routes/trips/public-flight-route.js";
import userRoutes from "./routes/users-routes.js";
import { errorHandler } from "./middleware/errorHandler.js";
import BookingRoute from "./routes/booking/booking-route.js";
import InventoryRoute from "./routes/inventory/inventory-route.js";
import PaymentTransactionRoute from "./routes/payment/paymentTransaction-route.js";
import BookingLogRoute from "./routes/booking/booking-log-route.js";
import NotificationRoute from "./routes/notifications/notification-route.js";
import voucherRoute from "./routes/voucher-route.js";
import DraftBookingRoute from "./routes/draft-bookings/draft-booking-route.js";
import couponRoutes from "./routes/pricing/coupon-routes.js";
import SoftDeleteRoute from "./routes/soft-delete-route.js";
import AuditLogRoute from "./routes/audit/audit-log-route.js";
import SecurityEventRoute from "./routes/audit/security-event-route.js";
import BookingOperationsRoute from "./routes/operations/booking-operations-route.js";
import ReportRoute from "./routes/reports/report-route.js";
import DocumentBrandingRoute from "./routes/document-branding-route.js";
import OfficialLetterRoute from "./routes/official-letters/official-letter-route.js";
import LegalDocumentRoute from "./routes/legal-document-routes.js";
import CancellationPolicyRoute from "./routes/cancellation-policy-routes.js";
import UmrahProgramRoute from "./routes/umrah-programs/umrah-program-route.js";
import AvailabilityRoute from "./routes/availability/availability-route.js";
import ExtraService from "./routes/extra-services/extra-service-route.js";
import VehicleRentalRoute from "./routes/transports/vehicle-rental-route.js";
import paymentCheckoutRoutes from "./routes/payment/payment-checkout-routes.js";
import paymentCallbackRoutes from "./routes/payment/payment-callback-routes.js";
import bankAccountRoutes from "./routes/payment/bank-account-routes.js";
import paymentMethodRoutes from "./routes/payment/payment-method-routes.js";
import paymentProviderRoutes from "./routes/payment/payment-provider-routes.js";
import paymentConfigurationRoutes from "./routes/payment/payment-configuration-routes.js";
import publicPaymentConfigurationRoutes from "./routes/payment/public-payment-configuration-routes.js";
import publicPaymentRoutes from "./routes/payment/public-payment-routes.js";
import advanceBalanceRoutes from "./routes/payment/advance-balance-routes.js";
import AdminLookupRoute from "./routes/lookups/admin-lookup-route.js";
import PrivateFileRoute from "./routes/private-file-routes.js";
import {
  getAllowedOrigins,
  getTrustProxy,
  validateStartupEnvironment,
} from "./config/environment.js";
import { assertServiceDocumentStorageStartupReady } from "./services/operations/service-document-storage-service.js";
import { paymentCallbackRateLimiter } from "./middleware/security/rate-limiters.js";
import { rejectDangerousMongoKeys } from "./middleware/security/reject-dangerous-mongo-keys.js";
import { handleStripeWebhook } from "./controllers/payment/stripe-webhook-controller.js";
import { handleHyperPayWebhook } from "./controllers/payment/hyperpay-webhook-controller.js";
import { handleDuffelWebhook } from "./controllers/trips/duffel-webhook-controller.js";
import { requestContext } from "./middleware/request-context.js";
import {
  operationalLogger,
  safeErrorContext,
} from "./utils/operational-logger.js";

//use packages
dotenv.config();
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", getTrustProxy());
const port = process.env.PORT || 3000;
const shutdownTimeoutMs = Math.max(
  1000,
  Number(process.env.SHUTDOWN_TIMEOUT_MS) || 10000,
);
let httpServer = null;
let shutdownPromise = null;
let isShuttingDown = false;
// use middleware

// 1️⃣ CORS أول شيء
const allowedOrigins = getAllowedOrigins();
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin))
        return callback(null, true);
      return callback(new Error("Origin is not allowed by CORS"));
    },
    credentials: true,
  }),
);
app.use(
  helmet({
    contentSecurityPolicy: {
      reportOnly: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://cdn.jsdelivr.net"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        fontSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "https:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
    crossOriginResourcePolicy: false,
  }),
);
app.use(requestContext);

/*
Stripe يحتاج Raw Body للتحقق من Stripe-Signature.
يجب تسجيل هذا المسار قبل express.json().
*/
app.post(
  "/api/payment/webhooks/stripe",
  paymentCallbackRateLimiter,
  express.raw({ type: "application/json" }),
  handleStripeWebhook,
);
/*
HyperPay يرسل body مشفرًا (plain hex أو JSON wrapper).
يجب إبقاؤه خامًا قبل express.json() لكي يتحقق AES-GCM من سلامته.
*/
app.post(
  "/api/payment/webhooks/hyperpay",
  paymentCallbackRateLimiter,
  express.raw({ type: ["text/plain", "application/json"], limit: "256kb" }),
  handleHyperPayWebhook,
);
app.post(
  "/api/webhooks/flight-providers/duffel",
  paymentCallbackRateLimiter,
  express.raw({ type: "application/json", limit: "256kb" }),
  handleDuffelWebhook,
);

// قراءة البيانات المتداخلة
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

app.use("/api/document-branding", express.json({ limit: "9mb" }));

// 2️⃣ JSON Parser
app.use(express.json({ limit: "1mb" }));
// 3️⃣ Cookie Parser
app.use(cookieParser()); // لتحليل الكوكيز في الريكوست
app.use(rejectDangerousMongoKeys);

// Only product/profile media is public. Every other upload path fails closed.
const publicUploadDirectories = Object.freeze([
  "users", "hotels", "room-types", "transport", "visa",
  "umrah-programs", "extra-service", "payment-methods",
]);
for (const directory of publicUploadDirectories) {
  app.use(
    `/uploads/${directory}`,
    express.static(path.resolve("uploads", directory), {
      dotfiles: "deny",
      index: false,
    }),
  );
}
app.use("/uploads", (_req, res) => res.sendStatus(404));
// Stateless Passport initialization for Google OAuth.
app.use(passport.initialize());

app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

export const getReadinessState = ({
  connectionState = mongoose.connection.readyState,
  shuttingDown = isShuttingDown,
} = {}) => {
  const ready = !shuttingDown && connectionState === 1;
  return {
    statusCode: ready ? 200 : 503,
    body: {
      status: ready ? "ready" : "not_ready",
      database: ready ? "connected" : "disconnected",
    },
  };
};

app.get("/ready", (req, res) => {
  const readiness = getReadinessState();
  res.status(readiness.statusCode).json(readiness.body);
});

// 7️⃣ Routers
app.use("/api/", authRouter); // ربط راوتر الاوثنتيكيشن

// app.use("/api/visa" , visaRouter)
app.use("/api/visa", visaRouter); // صحيح

app.use("/api/", visaTypeRouter);

app.use("/api/", RoomTypeRoute);

app.use("/api/", HotelsRoute);

app.use("/api/transport", TransportRoutes);

app.use("/api/trip", tripRoutes);
app.use("/api/trip-departures", tripDepartureRoutes);
app.use("/api/admin/trips", adminTripRoutes);
app.use("/api/admin/trip-departures", adminTripDepartureRoutes);
app.use("/api/admin/trips/providers", duffelProviderRoutes);

app.use("/api/users", userRoutes);

app.use("/api/extra-services", ExtraService);
app.use("/api", VehicleRentalRoute);

app.use("/api", BookingRoute);

app.use("/api", InventoryRoute);

app.use("/api", PaymentTransactionRoute);
app.use("/api", advanceBalanceRoutes);

app.use("/api", BookingLogRoute);

app.use("/api", NotificationRoute);

app.use("/api/vouchers", voucherRoute);

app.use("/api", DraftBookingRoute);
app.use("/api/admin/coupons", couponRoutes);

app.use("/api", SoftDeleteRoute);

app.use("/api", AuditLogRoute);

app.use("/api", SecurityEventRoute);

app.use("/api", BookingOperationsRoute);

app.use("/api", ReportRoute);
app.use("/api", DocumentBrandingRoute);
app.use("/api", OfficialLetterRoute);
app.use("/api", LegalDocumentRoute);
app.use("/api", CancellationPolicyRoute);

app.use("/api", UmrahProgramRoute);

app.use("/api", AvailabilityRoute);

app.use("/api/payment", paymentCheckoutRoutes);

app.use("/api/payment", paymentCallbackRoutes);

app.use("/api/bank-accounts", bankAccountRoutes);
app.use("/api/payment-methods", paymentMethodRoutes);
app.use("/api/admin/payment-providers", paymentProviderRoutes);
app.use("/api/payments/configurations", paymentConfigurationRoutes);
app.use("/api/public/payments", publicPaymentConfigurationRoutes);
app.use("/api/public/payments", publicPaymentRoutes);
app.use("/api/public/flights", publicFlightRoutes);
app.use("/api", AdminLookupRoute);
app.use("/api", PrivateFileRoute);

app.use(errorHandler);

const closeHttpServer = async (server) => {
  if (!server?.listening) return;

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timeout = setTimeout(() => {
      server.closeAllConnections?.();
      finish();
    }, shutdownTimeoutMs);
    timeout.unref?.();

    server.close(() => {
      clearTimeout(timeout);
      finish();
    });
    server.closeIdleConnections?.();
  });
};

export const shutdown = ({ reason = "shutdown", exitCode = 0 } = {}) => {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async () => {
    isShuttingDown = true;
    operationalLogger.info("api_shutdown_started", { reason, exitCode });
    await closeHttpServer(httpServer);
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    process.exitCode = exitCode;
  })().catch((error) => {
    operationalLogger.error(
      "api_shutdown_failed",
      safeErrorContext(error, { reason }),
    );
    process.exitCode = 1;
  });

  return shutdownPromise;
};

export const startServer = async ({
  connect = connectDB,
  listen = () =>
    app.listen(port, () => {
      operationalLogger.info("api_started", {
        operation: "listen",
        status: "ready",
      });
    }),
} = {}) => {
  validateStartupEnvironment();
  await assertServiceDocumentStorageStartupReady();
  isShuttingDown = false;
  await connect();
  httpServer = listen();
  return httpServer;
};

export const installProcessHandlers = () => {
  process.once("SIGTERM", () => void shutdown({ reason: "SIGTERM" }));
  process.once("SIGINT", () => void shutdown({ reason: "SIGINT" }));
  process.once("unhandledRejection", (error) => {
    operationalLogger.error("unhandled_rejection", safeErrorContext(error));
    void shutdown({ reason: "unhandledRejection", exitCode: 1 });
  });
  process.once("uncaughtException", (error) => {
    operationalLogger.error("uncaught_exception", safeErrorContext(error));
    void shutdown({ reason: "uncaughtException", exitCode: 1 });
  });
};

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  installProcessHandlers();
  startServer().catch((error) => {
    operationalLogger.error("api_startup_failed", safeErrorContext(error));
    void shutdown({ reason: "startupFailure", exitCode: 1 });
  });
}

export { app };
