import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PrivateDocument from "../../models/private-document-model.js";
import { validateFileSignature } from "../../utils/validateFileSignature.js";
import draftBookingRoute from "../../routes/draft-bookings/draft-booking-route.js";
import privateFileRoutes from "../../routes/private-file-routes.js";

test("booking keeps stable traveler identity and a unique source draft", () => {
  assert.equal(Booking.schema.path("pilgrims").schema.path("travelerId").options.required, true);
  assert.ok(Booking.schema.path("pilgrims").schema.path("responsibleAdultTravelerId"));
  assert.equal(Booking.schema.path("sourceDraft").options.ref, "DraftBooking");
  const index = Booking.schema.indexes().find(([fields]) => fields.sourceDraft === 1);
  assert.equal(index?.[1]?.unique, true);
  assert.equal(index?.[1]?.sparse, true);
});

test("draft writes use optimistic concurrency to serialize conversion and edits", () => {
  assert.equal(DraftBooking.schema.options.optimisticConcurrency, true);
});

test("private document ownership is authoritative and owner scoped", () => {
  assert.deepEqual(PrivateDocument.schema.path("ownerType").enumValues, ["DRAFT_BOOKING", "BOOKING"]);
  assert.equal(PrivateDocument.schema.path("ownerId").options.required, true);
  assert.equal(PrivateDocument.schema.path("storageName").options.required, true);
});

test("draft upload authorizes ownership before multer writes", () => {
  const layer = draftBookingRoute.stack.find((item) => item.route?.path === "/draft-bookings/:id/documents");
  const names = layer.route.stack.map((item) => item.name);
  assert.ok(names.indexOf("authorizeDraftDocumentUpload") < names.findIndex((name) => name === "multerMiddleware"));
});

test("private document download uses the document-id contract", () => {
  const paths = privateFileRoutes.stack.filter((item) => item.route).map((item) => item.route.path);
  assert.equal(paths.includes("/private-files/draft-documents/:documentId"), true);
});

test("content signature accepts supported bytes and rejects disguised content", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "travel-doc-signature-"));
  const pdf = path.join(directory, "document.pdf");
  const fake = path.join(directory, "fake.pdf");
  try {
    await fs.writeFile(pdf, Buffer.from("%PDF-1.7\n"));
    await fs.writeFile(fake, Buffer.from("not really a pdf"));
    assert.equal(await validateFileSignature(pdf), true);
    assert.equal(await validateFileSignature(fake), false);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
