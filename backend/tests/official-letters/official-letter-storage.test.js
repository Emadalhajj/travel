import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  checksumPdf,
  removeOfficialLetterPdf,
  resolveOfficialLetterPdf,
  writeOfficialLetterPdfAtomic,
} from "../../services/official-letters/official-letter-storage-service.js";

const ID = "507f1f77bcf86cd799439011";
const NUMBER = "MR-2026-000001";

test("private PDF storage writes atomically with safe metadata and checksum", async (context) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "official-letter-"));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const buffer = Buffer.from("%PDF-1.7 test artifact");
  const metadata = await writeOfficialLetterPdfAtomic({
    buffer,
    letterId: ID,
    letterNumber: NUMBER,
    dependencies: { directory },
  });
  assert.equal(metadata.originalName, `${NUMBER}.pdf`);
  assert.equal(metadata.mimeType, "application/pdf");
  assert.equal(metadata.size, buffer.length);
  assert.equal(metadata.checksum, checksumPdf(buffer));
  assert.equal(metadata.storageName, `${ID}-${NUMBER}.pdf`);
  const filePath = await resolveOfficialLetterPdf({ storageName: metadata.storageName, dependencies: { directory } });
  assert.deepEqual(await fs.readFile(filePath), buffer);
  assert.deepEqual((await fs.readdir(directory)).sort(), [metadata.storageName]);
  await removeOfficialLetterPdf({ storageName: metadata.storageName, dependencies: { directory } });
  await assert.rejects(() => resolveOfficialLetterPdf({ storageName: metadata.storageName, dependencies: { directory } }));
});

test("storage rejects traversal and invalid persistence identities", async () => {
  await assert.rejects(() => resolveOfficialLetterPdf({ storageName: "../secret.pdf" }), (error) => error.statusCode === 404);
  await assert.rejects(() => writeOfficialLetterPdfAtomic({
    buffer: Buffer.from("pdf"), letterId: "invalid", letterNumber: NUMBER,
  }), (error) => error.code === "OFFICIAL_LETTER_FINALIZATION_FAILED");
});
