import { spawn } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";

import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import { bootstrapFirstAdmin } from "../operations/first-admin-bootstrap.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const backend = path.join(root, "backend");
const frontend = path.join(root, "frontend");
const crossModule = process.argv.includes("--cross-module");
const priceConsent = process.argv.includes("--price-consent");
const cart = process.argv.includes("--cart");
const visaCart = process.argv.includes("--visa-cart");
const duffelTest = process.argv.includes("--duffel-test");
const manualTrip = process.argv.includes("--manual-trip");
const restoreTrip = process.argv.includes("--restore-trip");
const paymentRecovery = process.argv.includes("--payment-recovery");
const tripFirst = process.argv.includes("--trip-first");
const tripleCart = process.argv.includes("--triple");
const playwrightSpec = cart ? "e2e/unified-cart.spec.mjs" : priceConsent ? "e2e/price-consent.spec.mjs" : crossModule
  ? "e2e/cross-module-regression.spec.mjs"
  : "e2e/cancellation-policies.spec.mjs";
const testDbName = `travel_e2e_${Date.now()}`;
const testEmail = `e2e-admin-${Date.now()}@example.com`;
const testPassword = crypto.randomBytes(24).toString("base64url");
const testWriteAcknowledgement = "isolated-cancellation-policy-test";

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const findFreeLoopbackPort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close((error) => (error ? reject(error) : resolve(String(port))));
  });
});

const run = (command, args, { cwd, env, label }) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const collect = (data) => { output = `${output}${data}`.slice(-8000); if (manualTrip || restoreTrip || paymentRecovery || cart) process.stdout.write(data); };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.once("error", reject);
  child.once("close", (code) => {
    if (code === 0) resolve(output);
    else reject(new Error(`${label} exited with code ${code}.\n${output}`));
  });
});

const start = (command, args, { cwd, env, label }) => {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const collect = (data) => {
    output = `${output}${data}`.slice(-8000);
    if (duffelTest && label === "Backend") {
      String(data).split(/\r?\n/).filter((line) => line.includes('"event":"http_request_failed"')).forEach((line) => process.stdout.write(`${line}\n`));
    }
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.once("error", (error) => { output = `${output}${error.message}`; });
  return { child, label, output: () => output };
};

const stop = async ({ child } = {}) => {
  if (!child || child.exitCode !== null || child.killed) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("close", resolve)),
    wait(5000),
  ]);
  if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
};

const waitForHealthy = async (url, label) => {
  let lastError = null;
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (response.ok) return;
      lastError = new Error(`${label} returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await wait(1000);
  }
  throw new Error(`${label} did not start: ${lastError?.message || "unknown error"}`);
};

const assertIsolatedDatabase = ({ uri, dbName }) => {
  const host = new URL(uri).hostname;
  if (!/^travel_e2e_\d+$/.test(dbName)) {
    throw new Error("E2E database name does not match the disposable naming contract");
  }
  if (!new Set(["127.0.0.1", "localhost", "::1"]).has(host)) {
    throw new Error("E2E MongoDB must be loopback-only");
  }
};

let mongo;
let backendProcess;
let frontendProcess;
const failures = [];

try {
  const backendPort = await findFreeLoopbackPort();
  const frontendPort = await findFreeLoopbackPort();
  mongo = await MongoMemoryReplSet.create({
    ...(process.env.TEST_MONGOD_BINARY ? { binary: { systemBinary: process.env.TEST_MONGOD_BINARY } } : {}),
    instanceOpts: [{ ip: "127.0.0.1", launchTimeout: 120000 }],
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const mongoUri = mongo.getUri(testDbName);
  assertIsolatedDatabase({ uri: mongoUri, dbName: testDbName });

  const env = {
    ...process.env,
    NODE_ENV: "test",
    DB_URL: mongoUri,
    DB_NAME: testDbName,
    JWT_SECRET: crypto.randomBytes(48).toString("base64url"),
    JWT_EXPIRES_IN: "1h",
    PORT: backendPort,
    FRONTEND_URL: `http://127.0.0.1:${frontendPort}`,
    EMAIL_ENABLED: "false",
    WHATSAPP_ENABLED: "false",
    AUTH_COOKIE_SECURE: "false",
    // The isolated runner uses HTTP loopback origins; do not inherit a
    // production cross-site cookie mode that would require HTTPS.
    AUTH_COOKIE_SAME_SITE: "lax",
    AUTH_RATE_LIMIT_MAX: "200",
    PAYMENT_INITIALIZE_RATE_LIMIT_MAX: "100",
    E2E_TEST_DB_NAME: testDbName,
    E2E_ALLOW_ISOLATED_WRITES: testWriteAcknowledgement,
    VISA_CART_TEST_ENABLED: visaCart ? "true" : "false",
    REACT_APP_VISA_CART_TEST_ENABLED: visaCart ? "true" : "false",
  };
  if (duffelTest) {
    const localEnv = dotenv.parse(readFileSync(path.join(backend, ".env")));
    const testToken = String(process.env.DUFFEL_ACCESS_TOKEN || localEnv.DUFFEL_ACCESS_TOKEN || "").trim();
    if (!testToken.startsWith("duffel_test_")) throw new Error("Duffel browser test requires a test-mode token");
    env.DUFFEL_ACCESS_TOKEN = testToken;
    env.DUFFEL_BASE_URL = "https://api.duffel.com";
    env.PUBLIC_FLIGHT_PROVIDER = "DUFFEL";
    env.E2E_DUFFEL_TEST = "true";
  }

  await mongoose.connect(mongoUri, { dbName: testDbName });
  if (mongoose.connection.name !== testDbName) throw new Error("MongoDB identity verification failed");
  await bootstrapFirstAdmin({
    env: {
      ...env,
      FIRST_ADMIN_FIRST_NAME: "E2E",
      FIRST_ADMIN_LAST_NAME: "Administrator",
      FIRST_ADMIN_USERNAME: "e2e-admin",
      FIRST_ADMIN_EMAIL: testEmail,
      FIRST_ADMIN_PASSWORD: testPassword,
    },
  });
  if (priceConsent) {
    const [{ default: User }, { default: Hotel }, { default: RoomType }, { default: Inventory }, { default: DraftBooking }, { default: LegalDocument }, { default: PaymentMethod }, { default: PaymentConfiguration }, { buildAuthoritativeDraftQuote }] = await Promise.all([
      import("../../models/user-model.js"), import("../../models/hotels/hotel-model.js"), import("../../models/hotels/roomType-model.js"), import("../../models/inventory-model.js"), import("../../models/draft-bookings/draft-booking-model.js"), import("../../models/legal-document-model.js"), import("../../models/payments/payment-method-model.js"), import("../../models/payments/payment-configuration-model.js"), import("../../services/pricing/draft-pricing-service.js"),
    ]);
    const user = await User.findOne({ email: testEmail });
    const hotel = await Hotel.create({ nameAr: "فندق اختبار", nameEn: "E2E Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة اختبار", nameEn: "E2E Room", capacity: { maxAdults: 2, maxChildren: 0 }, totalRooms: 6, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
    const checkIn = new Date("2030-10-02T00:00:00.000Z");
    const checkOut = new Date("2030-10-04T00:00:00.000Z");
    for (const day of [2, 3]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(Date.UTC(2030, 9, day)), total: 6, reserved: 0, blocked: 0, available: 6, isActive: true });
    const draft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", user: user._id, customer: { name: "E2E Customer", email: testEmail, phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "E2E Traveler", passengerCategory: "adult" }], hotel: { hotelId: hotel._id, roomTypeId: room._id, checkIn, checkOut, nights: 2, roomsCount: 1, adults: 1 }, data: { selectedProducts: [{ type: "room", productId: room._id }] }, status: "draft", currentStep: "review" });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    await draft.save();
    for (const scenario of ["REJECT", "UNAVAILABLE", "LEGACY"]) {
      const scenarioRoom = await RoomType.create({ hotel: hotel._id, nameAr: `غرفة ${scenario}`, nameEn: `E2E Room ${scenario}`, capacity: { maxAdults: 2, maxChildren: 0 }, totalRooms: 6, pricing: { basePrice: 100, currency: "SAR" }, ...(scenario === "LEGACY" ? { pricingPolicy: { tax: { enabled: true, rate: 15, inclusive: false }, discount: { enabled: true, type: "PERCENTAGE", value: 10 } } } : {}), isActive: true });
      for (const day of [2, 3]) await Inventory.create({ inventoryType: "roomType", itemId: scenarioRoom._id, date: new Date(Date.UTC(2030, 9, day)), total: 6, reserved: 0, blocked: 0, available: 6, isActive: true });
      const scenarioDraft = await DraftBooking.create({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", user: user._id, customer: { name: `E2E ${scenario}`, email: testEmail, phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "E2E Traveler", passengerCategory: "adult" }], hotel: { hotelId: hotel._id, roomTypeId: scenarioRoom._id, checkIn, checkOut, nights: 2, roomsCount: 1, adults: 1 }, data: { selectedProducts: [{ type: "room", productId: scenarioRoom._id }] }, status: "draft", currentStep: "review" });
      scenarioDraft.pricing = await buildAuthoritativeDraftQuote({ draft: scenarioDraft });
      await scenarioDraft.save();
      if (scenario === "LEGACY") await DraftBooking.collection.updateOne({ _id: scenarioDraft._id }, { $set: { "pricing.version": null, "pricing.total": 125 } });
      env[`E2E_${scenario}_DRAFT_ID`] = String(scenarioDraft._id);
      env[`E2E_${scenario}_ROOM_ID`] = String(scenarioRoom._id);
    }
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "HOTEL_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "e2e-1", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const configuration = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true });
    env.E2E_ROOM_ID = String(room._id);
    env.E2E_DRAFT_ID = String(draft._id);
    env.E2E_PAYMENT_CONFIGURATION_ID = String(configuration._id);
  }
  if (cart) {
    const [{ default: ExtraService }, { default: LegalDocument }, { default: PaymentMethod }, { default: PaymentConfiguration }] = await Promise.all([
      import("../../models/extra-services/extra-service-model.js"), import("../../models/legal-document-model.js"), import("../../models/payments/payment-method-model.js"), import("../../models/payments/payment-configuration-model.js"),
    ]);
    const products = await ExtraService.create([100, 200].map((amount, index) => ({ nameAr: `خدمة السلة ${index + 1}`, nameEn: `Cart service ${index + 1}`, descriptionAr: "اختبار", descriptionEn: "Test", pricing: { basePrice: amount, currency: "SAR" }, pricingPolicy: { tax: { enabled: true, rate: 15, inclusive: false } }, isAlwaysAvailable: true, isActive: true })));
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "EXTRA_SERVICE_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "e2e-1", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    await PaymentMethod.create({ code: "CASH", nameAr: "نقد", nameEn: "Cash", type: "cash" });
    const configuration = await PaymentConfiguration.create({ sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true });
    const [{ default: Hotel }, { default: RoomType }, { default: Inventory }, { default: DraftBooking }, { default: User }, { buildAuthoritativeDraftQuote }] = await Promise.all([import("../../models/hotels/hotel-model.js"), import("../../models/hotels/roomType-model.js"), import("../../models/inventory-model.js"), import("../../models/draft-bookings/draft-booking-model.js"), import("../../models/user-model.js"), import("../../services/pricing/draft-pricing-service.js")]);
    const hotel = await Hotel.create({ nameAr: "فندق السلة", nameEn: "Cart Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة السلة", nameEn: "Cart Room", capacity: { maxAdults: 2 }, totalRooms: 6, pricing: { basePrice: 100, currency: "SAR" }, pricingPolicy: { tax: { enabled: true, rate: 15, inclusive: false } }, isActive: true });
    for (const day of [2, 3]) await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2030, 9, day), total: 6, available: 6, isActive: true });
    if (restoreTrip) {
      const alternateRoom = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة بديلة", nameEn: "Alternate Room", capacity: { maxAdults: 2 }, totalRooms: 6, pricing: { basePrice: 140, currency: "SAR" }, isActive: true });
      for (const day of [2, 3]) await Inventory.create({ inventoryType: "roomType", itemId: alternateRoom._id, date: new Date(2030, 9, day), total: 6, available: 6, isActive: true });
      env.E2E_CART_SECOND_ROOM_ID = String(alternateRoom._id);
    }
    const user = await User.findOne({ email: testEmail });
    if (visaCart) {
      const [{ default: Visa }, { default: VisaType }] = await Promise.all([import("../../models/visa-model.js"), import("../../models/visaType-model.js")]);
      const type = await VisaType.create({ nameAr: "اختبار", nameEn: "Test" });
      const visa = await Visa.create({ name: { ar: "تأشيرة السلة", en: "Cart Visa" }, description: { ar: "اختبار", en: "Test" }, duration: "30", validity: "30", price: 100, visaType: type._id, createdBy: user._id, isAlwaysAvailable: true, isActive: true });
      env.E2E_CART_VISA_ID = String(visa._id);
      const secondVisa = await Visa.create({ name: { ar: "تأشيرة بديلة", en: "Alternative Visa" }, description: { ar: "اختبار", en: "Test" }, duration: "30", validity: "30", price: 120, visaType: type._id, createdBy: user._id, isAlwaysAvailable: true, isActive: true });
      env.E2E_CART_SECOND_VISA_ID = String(secondVisa._id);
    }
    const [{ default: Trip }, { default: TripDeparture }] = await Promise.all([import("../../models/transportition/trip-model.js"), import("../../models/transportition/trip-departure-model.js")]);
    const trip = await Trip.create({ nameAr: "رحلة السلة", nameEn: "Cart Trip", type: "LAND", subtype: "TRANSPORT", source: "MANUAL", pricing: { basePrice: 150, currency: "SAR" }, createdBy: user._id, isActive: true });
    const departure = await TripDeparture.create({ tripId: trip._id, departureAt: new Date(2030, 9, 3, 12), status: "SCHEDULED", source: "MANUAL", pricing: { basePrice: 150, currency: "SAR" }, isActive: true });
    await Inventory.create({ inventoryType: "tripDeparture", itemId: departure._id, date: new Date(2030, 9, 3), total: 10, available: 10, isActive: true });
    if (restoreTrip) {
      const otherTrip = await Trip.create({ nameAr: "رحلة ثانية", nameEn: "Second Trip", type: "LAND", subtype: "TRANSPORT", source: "MANUAL", pricing: { basePrice: 125, currency: "SAR" }, createdBy: user._id, isActive: true });
      const otherDeparture = await TripDeparture.create({ tripId: otherTrip._id, departureAt: new Date(2030, 9, 3, 13), status: "SCHEDULED", source: "MANUAL", pricing: { basePrice: 125, currency: "SAR" }, isActive: true });
      env.E2E_CART_SECOND_DEPARTURE_ID = String(otherDeparture._id);
      await Inventory.create({ inventoryType: "tripDeparture", itemId: otherDeparture._id, date: new Date(2030, 9, 3), total: 10, available: 10, isActive: true });
    }
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "FLIGHT_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "e2e-1", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    const tripConfiguration = await PaymentConfiguration.create({ sectionCode: "FLIGHT_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: duffelTest ? ["SAR", "USD", "GBP", "EUR"] : ["SAR"], isActive: true });
    env.E2E_CART_TRIP_ID = String(trip._id);
    env.E2E_CART_DEPARTURE_ID = String(departure._id);
    env.E2E_CART_TRIP_CONFIGURATION_ID = String(tripConfiguration._id);
    const draft = await DraftBooking.create({ user: user._id, status: "draft", bookingContext: "SERVICE", serviceType: "ACCOMMODATION", customer: { name: "Cart Customer", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Cart Customer", passengerCategory: "adult" }], hotel: { hotelId: hotel._id, roomTypeId: room._id, checkIn: new Date("2030-10-02"), checkOut: new Date("2030-10-04"), nights: 2, roomsCount: 1, adults: 1 }, data: { selectedProducts: [{ type: "room", productId: room._id }] } });
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    await draft.save();
    for (const documentType of ["TERMS", "PRIVACY"]) await LegalDocument.create({ sectionCode: "HOTEL_BOOKING", documentType, titleAr: "اختبار", titleEn: "Test", contentAr: "نص", contentEn: "Test", version: "e2e-1", publicationStatus: "PUBLISHED", publishedAt: new Date("2020-01-01"), effectiveFrom: new Date("2020-01-01"), isActive: true });
    const hotelConfiguration = await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH", configurationType: "MANUAL", supportedCurrencies: ["SAR"], isActive: true });
    env.E2E_CART_HOTEL_DRAFT_ID = String(draft._id);
    env.E2E_CART_ROOM_ID = String(room._id);
    env.E2E_CART_HOTEL_CONFIGURATION_ID = String(hotelConfiguration._id);
    env.E2E_CART_SERVICE_IDS = products.map((item) => String(item._id)).join(",");
    env.E2E_CART_PAYMENT_CONFIGURATION_ID = String(configuration._id);
  }
  await mongoose.disconnect();

  const backendEntry = path.join(backend, "server.js");
  backendProcess = start(process.execPath, [backendEntry], { cwd: backend, env, label: "Backend" });
  console.log("Waiting for backend readiness");
  await waitForHealthy(`http://127.0.0.1:${backendPort}/ready`, "Backend");

  if (crossModule) {
    try {
      await run(process.execPath, ["--test", "tests/integration/cross-module-regression.test.js"], {
        cwd: backend,
        env: {
          ...env,
          CROSS_MODULE_DB_URL: mongoUri,
          CROSS_MODULE_DB_NAME: testDbName,
          CROSS_MODULE_API_URL: `http://127.0.0.1:${backendPort}/api`,
          CROSS_MODULE_ADMIN_EMAIL: testEmail,
        },
        label: "Cross-module backend integration",
      });
    } catch (error) {
      failures.push(String(error?.message || error));
    }
  }

  const reactScripts = path.join(frontend, "node_modules", "react-scripts", "bin", "react-scripts.js");
  frontendProcess = start(process.execPath, [reactScripts, "start"], {
    cwd: frontend,
    env: {
      ...env,
      PORT: frontendPort,
      BROWSER: "none",
      REACT_APP_API_URL: `http://127.0.0.1:${backendPort}/api`,
    },
    label: "Frontend",
  });
  console.log("Waiting for frontend readiness");
  await waitForHealthy(`http://127.0.0.1:${frontendPort}`, "Frontend");

  const playwrightCli = path.join(frontend, "node_modules", "@playwright", "test", "cli.js");
  if (!priceConsent && !cart) await run(process.execPath, [playwrightCli, "install", "chromium"], {
    cwd: frontend,
    env,
    label: "Playwright browser installation",
  });
  try {
    const testOutput = await run(process.execPath, [playwrightCli, "test", playwrightSpec, ...(process.env.E2E_REPEAT_EACH ? ["--repeat-each", process.env.E2E_REPEAT_EACH, "--workers", "1"] : []), ...(process.env.E2E_TEST_GREP ? ["--grep", process.env.E2E_TEST_GREP] : tripFirst ? ["--grep", "trip first"] : paymentRecovery ? ["--grep", "recover existing payment"] : tripleCart ? ["--grep", "triple cart browser"] : restoreTrip ? ["--grep", "saved trip browser restoration"] : manualTrip ? ["--grep", "manual trip cart"] : [])], {
      cwd: frontend,
      env: {
        ...env,
        E2E_API_URL: `http://127.0.0.1:${backendPort}/api`,
        E2E_BASE_URL: `http://127.0.0.1:${frontendPort}`,
        E2E_ADMIN_EMAIL: testEmail,
        E2E_ADMIN_PASSWORD: testPassword,
        E2E_TRACE_DRAFT_VERSIONS: tripFirst ? "1" : "",
      },
      label: priceConsent ? "Price consent E2E" : crossModule ? "Cross-module Playwright" : "Cancellation policy E2E",
    });
    if (priceConsent || cart) console.log(testOutput);
  } catch (error) {
    failures.push(String(error?.message || error));
  }
  if (failures.length) throw new Error(failures.join("\n\n"));
  console.log(JSON.stringify({ status: "PASS", dbName: testDbName, suite: cart ? "cart" : priceConsent ? "price-consent" : crossModule ? "cross-module" : "cancellation" }));
} catch (error) {
  console.error(JSON.stringify({ status: "FAIL", reason: String(error?.message || error) }));
  if (backendProcess?.output()) console.error(`Backend output:\n${backendProcess.output()}`);
  if (frontendProcess?.output()) console.error(`Frontend output:\n${frontendProcess.output()}`);
  process.exitCode = 1;
} finally {
  await stop(frontendProcess);
  await stop(backendProcess);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await mongo.stop();
}
