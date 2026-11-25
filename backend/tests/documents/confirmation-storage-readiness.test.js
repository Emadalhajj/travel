import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import Booking from "../../models/booking/booking-model.js";
import {
  validateServiceDocumentStorageEnvironment,
} from "../../config/environment.js";
import {
  assertServiceDocumentStorageStartupReady,
  resolveServiceDocumentStorageFile,
} from "../../services/operations/service-document-storage-service.js";
import { downloadServiceDocument } from "../../controllers/private-file-controller.js";

const withProductionStorageEnvironment = async (directory, work) => {
  const original = { ...process.env };
  try {
    Object.assign(process.env, {
      NODE_ENV: "production",
      SERVICE_DOCUMENT_STORAGE_MODE: "shared",
      SERVICE_DOCUMENT_STORAGE_PATH: directory,
    });
    await work();
  } finally {
    process.env = original;
  }
};

test("production storage configuration requires an explicit absolute mount and approved mode", () => {
  assert.throws(
    () => validateServiceDocumentStorageEnvironment({ env: { NODE_ENV: "production" } }),
    /SERVICE_DOCUMENT_STORAGE_MODE/,
  );
  assert.throws(
    () => validateServiceDocumentStorageEnvironment({
      env: { NODE_ENV: "production", SERVICE_DOCUMENT_STORAGE_MODE: "shared" },
    }),
    /SERVICE_DOCUMENT_STORAGE_PATH is required/,
  );
  assert.throws(
    () => validateServiceDocumentStorageEnvironment({
      env: {
        NODE_ENV: "production",
        SERVICE_DOCUMENT_STORAGE_MODE: "single-node",
        SERVICE_DOCUMENT_STORAGE_PATH: "relative/private-documents",
      },
    }),
    /must be an absolute path/,
  );
});

test("startup storage check fails safely for a missing or unreadable mount", async () => {
  const directory = path.join(os.tmpdir(), "travel-missing-storage");
  await withProductionStorageEnvironment(directory, async () => {
    await assert.rejects(
      () => assertServiceDocumentStorageStartupReady({
        dependencies: { stat: async () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); } },
      }),
      (error) => error.code === "SERVICE_DOCUMENT_STORAGE_UNAVAILABLE" && error.statusCode === 503,
    );
    await assert.rejects(
      () => assertServiceDocumentStorageStartupReady({
        dependencies: {
          stat: async () => ({ isDirectory: () => true }),
          access: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); },
        },
      }),
      (error) => error.code === "SERVICE_DOCUMENT_STORAGE_UNAVAILABLE",
    );
  });
});

test("a worker process writes a confirmation PDF that the API process resolves from the same configured mount", { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "travel-confirmation-shared-"));
  const differentDirectory = await mkdtemp(path.join(os.tmpdir(), "travel-confirmation-other-"));
  const storageName = "booking-confirmation-507f1f77bcf86cd799439011-11111111-1111-4111-8111-111111111111.pdf";
  const moduleUrl = new URL("../../services/voucher-pdf-service.js", import.meta.url).href;
  const childSource = `
    import { generateVoucherPdf } from ${JSON.stringify(moduleUrl)};
    const result = await generateVoucherPdf({
      voucherNumber: ${JSON.stringify(storageName.slice(0, -4))},
      booking: {
        bookingNumber: "BK-SHARED-1", bookingStatus: "confirmed",
        confirmedAt: new Date("2026-01-01T00:00:00.000Z"),
        customer: { name: "Test Customer", email: "customer@example.test" },
        pilgrims: [], serviceDocuments: [], bookingItems: {},
        pricing: { subtotal: 100, taxableAmount: 100, taxAmount: 15, total: 115, currency: "SAR" },
      },
      locale: "en", privateDocument: true, documentKind: "confirmation",
      issuerIdentity: { companyNameEn: "Historical Company", logoDataUrl: "", showLogo: false },
    });
    process.stdout.write(JSON.stringify(result));
  `;
  try {
    await withProductionStorageEnvironment(directory, async () => {
      const startup = await assertServiceDocumentStorageStartupReady();
      assert.equal(startup.mode, "shared");
      assert.equal(startup.directory, path.resolve(directory));
      const worker = spawnSync(process.execPath, ["--input-type=module", "-e", childSource], {
        cwd: path.resolve("."),
        env: { ...process.env },
        encoding: "utf8",
      });
      assert.equal(worker.status, 0, worker.stderr);
      const generated = JSON.parse(worker.stdout);
      assert.equal(generated.storageName, storageName);

      const resolved = await resolveServiceDocumentStorageFile({ storageName });
      assert.equal(resolved.exists, true);
      assert.equal(path.dirname(resolved.filePath), path.resolve(directory));

      process.env.SERVICE_DOCUMENT_STORAGE_PATH = differentDirectory;
      await assert.rejects(
        () => resolveServiceDocumentStorageFile({ storageName }),
        (error) => error.code === "DOCUMENT_NOT_FOUND" && !String(error.message).includes(directory),
      );
      process.env.SERVICE_DOCUMENT_STORAGE_PATH = directory;

      const originalFindOne = Booking.findOne;
      try {
        Booking.findOne = () => ({
          select: () => ({
            lean: async () => ({
              serviceDocuments: [{
                _id: "507f1f77bcf86cd799439012",
                originalName: "booking-confirmation-BK-SHARED-1.pdf",
                storageName,
              }],
            }),
          }),
        });
        const response = { headers: {}, setHeader(key, value) { this.headers[key] = value; }, download(filePath, name) { this.filePath = filePath; this.name = name; } };
        await downloadServiceDocument({
          user: { _id: "507f1f77bcf86cd799439013", role: "client" },
          params: { bookingId: "507f1f77bcf86cd799439011", documentId: "507f1f77bcf86cd799439012" },
        }, response, (error) => { throw error; });
        assert.equal(response.filePath, resolved.filePath);
        assert.equal(response.name, "booking-confirmation-BK-SHARED-1.pdf");
        assert.equal(response.headers["Cache-Control"], "private, no-store");
      } finally {
        Booking.findOne = originalFindOne;
      }
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
    await rm(differentDirectory, { recursive: true, force: true });
  }
});
