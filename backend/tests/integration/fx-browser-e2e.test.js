import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { createServer } from "node:http";
import mongoose from "mongoose";
import express from "express";
import bcrypt from "bcrypt";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { chromium } from "../../../frontend/node_modules/playwright/index.mjs";
import User from "../../models/user-model.js";
import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentConfiguration from "../../models/payments/payment-configuration-model.js";
import PaymentCurrencySettings from "../../models/payments/payment-currency-settings-model.js";
import { updateDraftCartService } from "../../services/draft-bookings/draft-booking-service.js";

test("browser: review, FX consent, provider callback and booking on isolated replica", { timeout: 180000 }, async (t) => {
  if (!process.env.TEST_MONGOD_BINARY) return t.skip("TEST_MONGOD_BINARY required");
  const replica = await MongoMemoryReplSet.create({ binary: { systemBinary: process.env.TEST_MONGOD_BINARY }, replSet: { count: 1 }, instanceOpts: [{ launchTimeout: 60000 }] });
  let appServer; let browser; let origin = ""; let callbackStatus = 0; let delayQuoteRequest = false;
  const providerSessions = new Map();
  const provider = createServer((req, res) => {
    let body = ""; req.on("data", (chunk) => { body += chunk; }); req.on("end", async () => {
      if (req.method === "POST") {
        const values = new URLSearchParams(body); const id = `fx-${providerSessions.size + 1}`;
        providerSessions.set(id, { amount: values.get("amount"), currency: values.get("currency"), merchant: values.get("merchantTransactionId"), returnUrl: values.get("shopperResultUrl") });
        return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id, redirectUrl: `http://127.0.0.1:${provider.address().port}/approve?id=${id}`, result: { code: "000.200.100" } }));
      }
      if (req.url.startsWith("/approve")) {
        const entry = providerSessions.get(new URL(req.url, "http://localhost").searchParams.get("id"));
        const callback = new URL(entry.returnUrl);
        const result = await fetch(`${origin}/api/payment/callback?transactionId=${encodeURIComponent(callback.searchParams.get("transactionId"))}`);
        callbackStatus = result.status;
        return res.writeHead(302, { location: entry.returnUrl }).end();
      }
      const id = req.url.match(/checkouts\/([^/]+)\/payment/)?.[1]; const entry = providerSessions.get(id);
      if (!entry) return res.writeHead(404).end();
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `payment-${id}`, result: { code: "000.000.000" }, currency: entry.currency, amount: entry.amount, merchantTransactionId: entry.merchant, paymentType: "DB" }));
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const old = { HYPERPAY_FX_MERCHANT_APPROVALS: process.env.HYPERPAY_FX_MERCHANT_APPROVALS, NODE_ENV: process.env.NODE_ENV, APP_ENV: process.env.APP_ENV, FX_CHECKOUT_ENABLED: process.env.FX_CHECKOUT_ENABLED, FX_CHECKOUT_CONFIG_REVIEWED: process.env.FX_CHECKOUT_CONFIG_REVIEWED, FX_CHECKOUT_PROVIDER_ENVIRONMENT: process.env.FX_CHECKOUT_PROVIDER_ENVIRONMENT, JWT_SECRET: process.env.JWT_SECRET, DB_URL: process.env.DB_URL, DB_NAME: process.env.DB_NAME, FRONTEND_URL: process.env.FRONTEND_URL, EMAIL_ENABLED: process.env.EMAIL_ENABLED };
  process.env.HYPERPAY_FX_MERCHANT_APPROVALS = JSON.stringify(["SAR", "USD"].map((currency) => ({ entityId: "test", environment: "TEST", currency, paymentMethodCode: "CARD", evidenceReference: "test-approval", validUntil: "2099-01-01T00:00:00Z" })));
  process.env.NODE_ENV = "test"; process.env.APP_ENV = "test"; process.env.FX_CHECKOUT_ENABLED = "true"; process.env.FX_CHECKOUT_CONFIG_REVIEWED = "true"; process.env.FX_CHECKOUT_PROVIDER_ENVIRONMENT = "TEST"; process.env.EMAIL_ENABLED = "false"; process.env.JWT_SECRET = "isolated-browser-fx-test-secret"; process.env.DB_URL = replica.getUri(); process.env.DB_NAME = `tr_test_fx_browser_${Date.now()}_${process.pid}`;
  try {
    await mongoose.connect(process.env.DB_URL, { dbName: process.env.DB_NAME });
    const user = await User.create({ firstName: "Browser", lastName: "Test", username: `fx${Date.now()}`, email: `fx${Date.now()}@example.com`, password: await bcrypt.hash("test-only-password", 10), role: "user" });
    const hotel = await Hotel.create({ nameAr: "فندق", nameEn: "Hotel", location: { city: { ar: "مكة", en: "Makkah" } }, isActive: true });
    const room = await RoomType.create({ hotel: hotel._id, nameAr: "غرفة", nameEn: "Room", totalRooms: 4, pricing: { basePrice: 100, currency: "SAR" }, isActive: true });
    const extra = await ExtraService.create({ nameAr: "خدمة", nameEn: "Extra", isActive: true, isAlwaysAvailable: true, pricing: { basePrice: 100, currency: "USD" } });
    await Inventory.create({ inventoryType: "roomType", itemId: room._id, date: new Date(2035, 0, 1), total: 4, reserved: 0, blocked: 0, available: 4, isActive: true });
    let draft = await DraftBooking.create({ user: user._id, status: "draft", customer: { name: "Test Traveler", email: user.email, phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
    draft = await updateDraftCartService({ draftId: draft._id, userId: user._id, expectedVersion: draft.__v, travelersCount: 1, items: [{ type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-02", roomsCount: 1, adults: 1 } }, { type: "EXTRA_SERVICE", productId: extra._id }] });
    await DraftBooking.updateOne({ _id: draft._id }, { $set: { currentStep: "review" } });
    await PaymentCurrencySettings.create({ _id: "global", enabledCurrencies: ["SAR", "USD"], defaultCurrency: "SAR", exchangeRates: [{ fromCurrency: "USD", toCurrency: "SAR", rate: mongoose.Types.Decimal128.fromString("4"), source: "MANUAL", sourceReference: "test", validFrom: new Date(Date.now() - 1000), validUntil: new Date(Date.now() + 600000), isActive: true }, { fromCurrency: "SAR", toCurrency: "USD", rate: mongoose.Types.Decimal128.fromString("0.25"), source: "MANUAL", sourceReference: "test", validFrom: new Date(Date.now() - 1000), validUntil: new Date(Date.now() + 600000), isActive: true }] });
    await PaymentMethod.create({ code: "CARD", nameAr: "بطاقة", nameEn: "Card", type: "online", requiresPaymentProvider: true });
    const paymentProvider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: `http://127.0.0.1:${provider.address().port}`, credentials: { entityId: "test", accessToken: "test" }, supportedPaymentMethods: ["CARD"], supportedCurrencies: ["SAR", "USD"], isActive: true });
    await PaymentConfiguration.create({ sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CARD", configurationType: "PROVIDER", providerId: paymentProvider._id, supportedCurrencies: ["SAR", "USD"], isActive: true });
    let app;
    appServer = createServer((req, res) => app(req, res));
    await new Promise((resolve) => appServer.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${appServer.address().port}`; process.env.FRONTEND_URL = origin;
    ({ app } = await import("../../server.js"));
    const buildDir = path.resolve("../frontend/build"); app.use(express.static(buildDir)); app.get(/.*/, (_req, res) => res.sendFile(path.join(buildDir, "index.html")));
    browser = await chromium.launch({ headless: true }); const page = await browser.newPage();
    await page.route("**/*", async (route) => {
      const target = new URL(route.request().url());
      if (target.hostname === "127.0.0.1" && [String(appServer.address().port), String(provider.address().port)].includes(target.port)) {
        if (delayQuoteRequest && route.request().method() === "POST" && target.pathname.endsWith("/payment-currency-quote")) await new Promise((resolve) => setTimeout(resolve, 800));
        return route.continue();
      }
      console.error("blocked non-test browser request", target.origin);
      return route.abort();
    });
    page.on("pageerror", (error) => console.error("browser error:", error.message));
    page.on("response", (response) => { if (response.status() >= 400) console.error("browser HTTP", response.status(), new URL(response.url()).pathname); });
    await page.goto(`${origin}/authpage`); await page.locator("#login-email").fill(user.email); await page.locator("#login-password").fill("test-only-password");
    const loginResponse = page.waitForResponse((response) => response.url().includes("/api/login") && response.status() === 200);
    await page.locator("#login-email").locator("xpath=ancestor::form").locator('button[type="submit"]').click();
    try { await loginResponse; } catch (error) { console.error("login screen:", (await page.locator("body").innerText()).slice(0, 1800)); throw error; }
    await page.goto(`${origin}/cart?draftId=${draft._id}`);
    const products = page.locator('section[aria-label="المنتجات المختارة"], section[aria-label="Selected products"]');
    await products.locator("article").first().waitFor({ timeout: 15000 });
    assert.equal(await products.locator("article").count(), 2);
    assert.match(await page.locator("body").innerText(), /SAR/);
    assert.match(await page.locator("body").innerText(), /USD/);
    assert.equal(await page.locator('aside[aria-label="Service search and filters"], aside[aria-label="بحث وتصفية الخدمات"]').count(), 0);
    await page.goto(`${origin}/draft-booking/${draft._id}`);
    const acceptPrice = page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i });
    await page.locator("#payment-currency").selectOption("USD", { timeout: 15000 });
    const pricingConsent = (await DraftBooking.findById(draft._id)).priceChangeConsent;
    if (pricingConsent && !pricingConsent.acceptedAt) {
      await acceptPrice.waitFor({ timeout: 10000 }); await acceptPrice.click();
    }
    delayQuoteRequest = true;
    const quoteResponse = page.waitForResponse((response) => response.url().endsWith("/payment-currency-quote") && response.request().method() === "POST");
    await page.getByRole("button", { name: /عرض السعر|get quote/i }).click();
    assert.equal(await page.getByRole("button", { name: /عرض السعر|get quote/i }).isDisabled(), true);
    assert.equal(await page.getByRole("button", { name: /عرض السعر|get quote/i }).getAttribute("aria-busy"), "true");
    assert.equal((await quoteResponse).status(), 200); delayQuoteRequest = false;
    await page.getByRole("button", { name: /أوافق على العرض|accept quote/i }).click();
    await page.getByText(/تمت الموافقة على العرض|quote accepted/i).waitFor();
    await page.locator("#payment-currency").selectOption("SAR");
    await page.getByText(/اطلب عرضًا جديدًا|request a new quote/i).waitFor();
    await page.getByRole("button", { name: /عرض السعر|get quote/i }).click();
    await page.getByRole("button", { name: /أوافق على العرض|accept quote/i }).click();
    await page.getByText(/تمت الموافقة على العرض|quote accepted/i).waitFor();
    await DraftBooking.updateOne({ _id: draft._id }, { $set: { "paymentCurrencyQuote.validUntil": new Date(Date.now() - 1000) } });
    await page.reload();
    await page.getByText(/اطلب عرضًا جديدًا|request a new quote/i).waitFor();
    await page.locator("#payment-currency").selectOption("USD");
    await page.getByRole("button", { name: /عرض السعر|get quote/i }).click();
    await page.getByRole("button", { name: /أوافق على العرض|accept quote/i }).click();
    await page.getByText(/تمت الموافقة على العرض|quote accepted/i).waitFor();
    await page.getByRole("button", { name: /متابعة الحجز|continue booking/i }).first().click();
    await page.waitForURL(/\/booking\/payment\//, { timeout: 15000 });
    await page.locator('input[type="checkbox"]').first().check();
    await page.getByText(/الدفع الإلكتروني|electronic payment|online payment/i).first().click();
    await page.waitForURL(/\/booking\/payment\/.*\/result/, { timeout: 30000 });
    await page.getByRole("button", { name: /عرض الحجز|view booking/i }).waitFor({ timeout: 30000 });
    assert.equal(callbackStatus, 200); assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);
    const booking = await Booking.findOne({ sourceDraft: draft._id }); assert.equal(booking.bookingStatus, "confirmed"); assert.equal(booking.paymentCurrencyQuote.paymentCurrency, "USD");
    assert.equal(booking.paidAmount, 125); assert.equal(booking.pricing.currencyTotals.length, 2);
    assert.equal(providerSessions.size, 1); assert.equal([...providerSessions.values()][0].currency, "USD"); assert.equal([...providerSessions.values()][0].amount, "125.00");
    assert.equal((await InventoryHold.findOne({ draftBooking: draft._id })).status, "committed");
    const sarExtra = await ExtraService.create({ nameAr: "خدمة ريال", nameEn: "SAR Extra", isActive: true, isAlwaysAvailable: true, pricing: { basePrice: 50, currency: "SAR" } });
    let sarDraft = await DraftBooking.create({ user: user._id, status: "draft", customer: { name: "Test Traveler", email: user.email, phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult" }] });
    sarDraft = await updateDraftCartService({ draftId: sarDraft._id, userId: user._id, expectedVersion: sarDraft.__v, travelersCount: 1, items: [{ type: "ROOM_TYPE", productId: room._id, hotel: { checkIn: "2035-01-01", checkOut: "2035-01-02", roomsCount: 1, adults: 1 } }, { type: "EXTRA_SERVICE", productId: sarExtra._id }] });
    await DraftBooking.updateOne({ _id: sarDraft._id }, { $set: { currentStep: "review" } });
    await page.goto(`${origin}/draft-booking/${sarDraft._id}`);
    await page.locator("#payment-currency").waitFor();
    const sarConsent = (await DraftBooking.findById(sarDraft._id)).priceChangeConsent;
    if (sarConsent && !sarConsent.acceptedAt) { const accept = page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i }); await accept.waitFor(); await accept.click(); }
    await page.getByRole("button", { name: /متابعة الحجز|continue booking/i }).first().click();
    await page.waitForURL(/\/booking\/payment\//, { timeout: 15000 });
    await page.locator('input[type="checkbox"]').first().check();
    await page.getByText(/الدفع الإلكتروني|electronic payment|online payment/i).first().click();
    await page.waitForURL(/\/booking\/payment\/.*\/result/, { timeout: 30000 });
    await page.getByRole("button", { name: /عرض الحجز|view booking/i }).waitFor({ timeout: 30000 });
    const sarBooking = await Booking.findOne({ sourceDraft: sarDraft._id }); assert.equal(sarBooking.bookingStatus, "confirmed"); assert.equal(sarBooking.pricing.currency, "SAR"); assert.equal(await Booking.countDocuments({ sourceDraft: sarDraft._id }), 1);
  } finally {
    if (browser) await browser.close();
    if (appServer) await new Promise((resolve) => appServer.close(resolve));
    await mongoose.disconnect(); await replica.stop(); await new Promise((resolve) => provider.close(resolve));
    for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
