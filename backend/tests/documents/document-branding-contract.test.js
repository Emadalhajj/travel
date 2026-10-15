import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import express from "express";
import { once } from "node:events";

import DocumentBranding from "../../models/document-branding-model.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import {
  buildDocumentBrandingAuditSnapshot,
  DEFAULT_BRANDING,
  getDocumentBrandingService,
  projectDocumentBranding,
  updateDocumentBrandingService,
  validateLogoDataUrl,
  validateBrandingImageDataUrl,
} from "../../services/document-branding-service.js";

const ID = "507f1f77bcf86cd799439011";
const USER_ID = "507f1f77bcf86cd799439012";
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]);
const JPEG = `data:image/jpeg;base64,${JPEG_BYTES.toString("base64")}`;

const branding = (overrides = {}) => ({
  _id: ID,
  key: "default",
  companyNameAr: "شركة السفر",
  companyNameEn: "Travel Company",
  addressAr: "الرياض",
  addressEn: "Riyadh",
  phone: "+966500000000",
  whatsapp: "+966500000000",
  email: "info@example.com",
  website: "https://example.com",
  commercialRegistrationNumber: "1010123456",
  taxNumber: "310123456700003",
  logoDataUrl: PNG,
  stampDataUrl: PNG,
  signatureDataUrl: JPEG,
  qrValue: "https://example.com/verify",
  showLogo: true,
  showQr: true,
  showStamp: true,
  showSignature: true,
  updatedBy: USER_ID,
  createdAt: new Date(),
  updatedAt: new Date(),
  __v: 0,
  ...overrides,
});

const dependencies = ({
  before = null,
  after = branding(),
  auditCalls = [],
  persist,
} = {}) => ({
  findBranding: async () => before,
  persistBranding: persist || (async () => after),
  createAudit: async (payload) => {
    auditCalls.push(payload);
  },
});

test("DocumentBranding remains a unique immutable default singleton", () => {
  const key = DocumentBranding.schema.path("key");
  assert.equal(key.options.default, "default");
  assert.equal(key.options.unique, true);
  assert.equal(key.options.immutable, true);
});

test("official issuer fields are bounded schema properties", () => {
  assert.equal(
    DocumentBranding.schema.path("commercialRegistrationNumber").options
      .maxlength,
    80,
  );
  assert.equal(DocumentBranding.schema.path("taxNumber").options.maxlength, 80);
});

test("admin branding route protects both GET and PATCH", () => {
  const source = fs.readFileSync(
    path.resolve(
      import.meta.dirname,
      "../../routes/document-branding-route.js",
    ),
    "utf8",
  );
  assert.match(
    source,
    /router\.use\(\s*"\/document-branding",\s*protect,\s*authorize\(USER_ROLES\.ADMIN, USER_ROLES\.SUPER_ADMIN\)/s,
  );
  assert.match(
    source,
    /router\.get\("\/document-branding", getDocumentBranding\)/,
  );
  assert.match(
    source,
    /router\.patch\(\s*"\/document-branding",\s*updateDocumentBranding/s,
  );
});

test("branding images get a scoped JSON limit before the global parser", async () => {
  const serverSource = fs.readFileSync(
    path.resolve(import.meta.dirname, "../../server.js"),
    "utf8",
  );
  const brandingParser = serverSource.indexOf(
    'app.use("/api/document-branding", express.json({ limit: "9mb" }));',
  );
  const globalParser = serverSource.indexOf(
    'app.use(express.json({ limit: "1mb" }));',
  );
  assert.ok(brandingParser >= 0);
  assert.ok(globalParser > brandingParser);

  const app = express();
  app.use("/api/document-branding", express.json({ limit: "9mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.post("/api/document-branding", (_req, res) => res.sendStatus(200));
  app.post("/api/other", (_req, res) => res.sendStatus(200));
  app.use((error, _req, res, _next) =>
    res.status(error.statusCode || 500).end(),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const body = JSON.stringify({ payload: "x".repeat(1_100_000) });
    const brandingResponse = await fetch(`${url}/api/document-branding`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const otherResponse = await fetch(`${url}/api/other`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    assert.equal(brandingResponse.status, 200);
    assert.equal(otherResponse.status, 413);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("admin response exposes only the explicit branding contract", () => {
  const result = projectDocumentBranding(branding());
  for (const internal of [
    "_id",
    "key",
    "updatedBy",
    "createdAt",
    "updatedAt",
    "__v",
  ]) {
    assert.equal(internal in result, false, internal);
  }
  assert.equal(result.companyNameEn, "Travel Company");
});

test("empty initial configuration remains a complete safe default", async () => {
  const result = await getDocumentBrandingService({
    dependencies: { findBranding: async () => null },
  });
  assert.deepEqual(result, DEFAULT_BRANDING);
});

test("commercial registration and tax identity survive GET projection", async () => {
  const result = await getDocumentBrandingService({
    dependencies: { findBranding: async () => branding() },
  });
  assert.equal(result.commercialRegistrationNumber, "1010123456");
  assert.equal(result.taxNumber, "310123456700003");
});

test("server-owned key cannot be changed through PATCH data", async () => {
  let persistedUpdate;
  await updateDocumentBrandingService({
    data: { key: "forged", companyNameEn: "Updated" },
    userId: USER_ID,
    dependencies: dependencies({
      persist: async (_filter, update) => {
        persistedUpdate = update;
        return branding({ companyNameEn: "Updated" });
      },
    }),
  });
  assert.equal("key" in persistedUpdate.$set, false);
  assert.equal(persistedUpdate.$setOnInsert.key, "default");
});

test("updatedBy is always derived from the authenticated actor", async () => {
  let persistedUpdate;
  await updateDocumentBrandingService({
    data: { updatedBy: "forged", companyNameEn: "Updated" },
    userId: USER_ID,
    dependencies: dependencies({
      persist: async (_filter, update) => {
        persistedUpdate = update;
        return branding({ companyNameEn: "Updated" });
      },
    }),
  });
  assert.equal(persistedUpdate.$set.updatedBy, USER_ID);
});

test("valid PNG data URL is accepted", () =>
  assert.doesNotThrow(() => validateLogoDataUrl(PNG)));
test("valid JPEG data URL is accepted", () =>
  assert.doesNotThrow(() => validateLogoDataUrl(JPEG)));
test("valid stamp and signature images use the shared secure validator", () => {
  assert.doesNotThrow(() => validateBrandingImageDataUrl(PNG, "Stamp"));
  assert.doesNotThrow(() => validateBrandingImageDataUrl(JPEG, "Signature"));
});

test("invalid stamp and signature image payloads are rejected", () => {
  assert.throws(
    () =>
      validateBrandingImageDataUrl(
        "data:image/png;base64,bm90LWltYWdl",
        "Stamp",
      ),
    /Stamp/,
  );
  assert.throws(
    () =>
      validateBrandingImageDataUrl(
        "data:image/jpeg;base64,bm90LWltYWdl",
        "Signature",
      ),
    /Signature/,
  );
});

test("fake PNG prefix with invalid bytes is rejected", () => {
  assert.throws(() =>
    validateLogoDataUrl(
      `data:image/png;base64,${Buffer.from("not png").toString("base64")}`,
    ),
  );
});

test("fake JPEG prefix with invalid bytes is rejected", () => {
  assert.throws(() =>
    validateLogoDataUrl(
      `data:image/jpeg;base64,${Buffer.from("not jpeg").toString("base64")}`,
    ),
  );
});

test("mismatched image prefix is rejected", () => {
  assert.throws(() =>
    validateLogoDataUrl(PNG.replace("image/png", "image/jpeg")),
  );
});

test("malformed Base64 is rejected", () => {
  assert.throws(() => validateLogoDataUrl("data:image/png;base64,abc*"));
});

test("oversized logo is rejected", () => {
  assert.throws(
    () =>
      validateLogoDataUrl(
        `data:image/png;base64,${"A".repeat(3 * 1024 * 1024)}`,
      ),
    /2 MB/,
  );
});

test("successful initial upsert produces CREATE audit after persistence", async () => {
  const calls = [];
  let persisted = false;
  await updateDocumentBrandingService({
    data: { companyNameEn: "Travel Company" },
    userId: USER_ID,
    dependencies: {
      findBranding: async () => null,
      persistBranding: async () => {
        persisted = true;
        return branding();
      },
      createAudit: async (payload) => {
        assert.equal(persisted, true);
        calls.push(payload);
      },
    },
  });
  assert.equal(calls[0].action, AUDIT_ACTIONS.CREATE);
  assert.equal(calls[0].entity, AUDIT_ENTITIES.DOCUMENT_BRANDING);
});

test("successful update produces bounded before and after audit", async () => {
  const calls = [];
  await updateDocumentBrandingService({
    data: { companyNameEn: "New Name" },
    userId: USER_ID,
    dependencies: dependencies({
      before: branding(),
      after: branding({ companyNameEn: "New Name" }),
      auditCalls: calls,
    }),
  });
  assert.equal(calls[0].action, AUDIT_ACTIONS.UPDATE);
  assert.equal(calls[0].before.companyNameEn, "Travel Company");
  assert.equal(calls[0].after.companyNameEn, "New Name");
});

test("legal identity change is present in audit", async () => {
  const calls = [];
  await updateDocumentBrandingService({
    data: { taxNumber: "NEW-TAX" },
    userId: USER_ID,
    dependencies: dependencies({
      before: branding(),
      after: branding({ taxNumber: "NEW-TAX" }),
      auditCalls: calls,
    }),
  });
  assert.equal(calls[0].before.taxNumber, "310123456700003");
  assert.equal(calls[0].after.taxNumber, "NEW-TAX");
});

test("logo audit stores only bounded presence/change metadata", async () => {
  const calls = [];
  await updateDocumentBrandingService({
    data: { logoDataUrl: PNG },
    userId: USER_ID,
    dependencies: dependencies({
      before: branding({ logoDataUrl: "" }),
      after: branding(),
      auditCalls: calls,
    }),
  });
  assert.equal(calls[0].before.hasLogo, false);
  assert.equal(calls[0].after.hasLogo, true);
  assert.equal(calls[0].metadata.logoChanged, true);
  assert.equal("logoDataUrl" in calls[0].after, false);
});

test("stamp and signature audit stores presence only and excludes raw images", () => {
  const snapshot = buildDocumentBrandingAuditSnapshot(branding());
  assert.equal(snapshot.hasStamp, true);
  assert.equal(snapshot.hasSignature, true);
  assert.equal("stampDataUrl" in snapshot, false);
  assert.equal("signatureDataUrl" in snapshot, false);
});

test("audit projection excludes raw body, credentials, tokens, and internal metadata", () => {
  const snapshot = buildDocumentBrandingAuditSnapshot(
    branding({
      rawBody: { token: "secret" },
      credentials: { apiKey: "secret" },
    }),
  );
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes("secret"), false);
  assert.equal("_id" in snapshot, false);
  assert.equal("updatedBy" in snapshot, false);
});

test("failed logo validation performs no persistence or audit", async () => {
  let persisted = false;
  const calls = [];
  await assert.rejects(() =>
    updateDocumentBrandingService({
      data: { logoDataUrl: "data:image/png;base64,bm90LWltYWdl" },
      userId: USER_ID,
      dependencies: dependencies({
        persist: async () => {
          persisted = true;
        },
        auditCalls: calls,
      }),
    }),
  );
  assert.equal(persisted, false);
  assert.equal(calls.length, 0);
});

test("failed email validation performs no persistence or audit", async () => {
  let persisted = false;
  const calls = [];
  await assert.rejects(() =>
    updateDocumentBrandingService({
      data: { email: "invalid" },
      userId: USER_ID,
      dependencies: dependencies({
        persist: async () => {
          persisted = true;
        },
        auditCalls: calls,
      }),
    }),
  );
  assert.equal(persisted, false);
  assert.equal(calls.length, 0);
});

test("failed persistence creates no successful audit", async () => {
  const calls = [];
  await assert.rejects(
    () =>
      updateDocumentBrandingService({
        data: { companyNameEn: "Updated" },
        userId: USER_ID,
        dependencies: dependencies({
          persist: async () => {
            throw new Error("db failed");
          },
          auditCalls: calls,
        }),
      }),
    /db failed/,
  );
  assert.equal(calls.length, 0);
});

test("service returns legal fields but never server-owned metadata", async () => {
  const result = await updateDocumentBrandingService({
    data: { commercialRegistrationNumber: "CR", taxNumber: "VAT" },
    userId: USER_ID,
    dependencies: dependencies({
      after: branding({ commercialRegistrationNumber: "CR", taxNumber: "VAT" }),
    }),
  });
  assert.equal(result.commercialRegistrationNumber, "CR");
  assert.equal(result.taxNumber, "VAT");
  assert.equal("key" in result, false);
  assert.equal("updatedBy" in result, false);
});
