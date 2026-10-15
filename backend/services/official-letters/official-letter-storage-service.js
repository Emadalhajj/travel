import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import AppError from "../../utils/AppError.js";

export const OFFICIAL_LETTER_STORAGE_DIRECTORY = path.resolve(
  "private-uploads",
  "official-letters",
);

const assertSafeStorageName = (storageName) => {
  const value = String(storageName || "");
  if (!/^[a-f\d]{24}-MR-\d{4}-\d{6,}\.pdf$/i.test(value) || path.basename(value) !== value) {
    throw new AppError("OFFICIAL_LETTER_DOCUMENT_MISSING", 404);
  }
  return value;
};

export const buildOfficialLetterStorageName = ({ letterId, letterNumber }) => {
  const id = String(letterId || "");
  const number = String(letterNumber || "");
  if (!/^[a-f\d]{24}$/i.test(id) || !/^MR-\d{4}-\d{6,}$/.test(number)) {
    throw new AppError("OFFICIAL_LETTER_FINALIZATION_FAILED", 500);
  }
  return `${id}-${number}.pdf`;
};

export const checksumPdf = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

export const writeOfficialLetterPdfAtomic = async ({
  buffer,
  letterId,
  letterNumber,
  generatedAt = new Date(),
  dependencies = {},
}) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError("OFFICIAL_LETTER_FINALIZATION_FAILED", 500);
  }
  const storageName = buildOfficialLetterStorageName({ letterId, letterNumber });
  const directory = dependencies.directory || OFFICIAL_LETTER_STORAGE_DIRECTORY;
  const finalPath = path.resolve(directory, storageName);
  if (path.dirname(finalPath) !== path.resolve(directory)) {
    throw new AppError("OFFICIAL_LETTER_FINALIZATION_FAILED", 500);
  }
  const temporaryPath = `${finalPath}.${crypto.randomUUID()}.tmp`;
  const mkdir = dependencies.mkdir || fs.mkdir;
  const open = dependencies.open || fs.open;
  const rename = dependencies.rename || fs.rename;
  const unlink = dependencies.unlink || fs.unlink;
  await mkdir(directory, { recursive: true });
  try {
    const handle = await open(temporaryPath, "wx");
    try {
      await handle.writeFile(buffer);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporaryPath, finalPath);
    } catch (error) {
      if (!["EEXIST", "EPERM"].includes(error?.code)) throw error;
      await unlink(finalPath).catch((unlinkError) => {
        if (unlinkError?.code !== "ENOENT") throw unlinkError;
      });
      await rename(temporaryPath, finalPath);
    }
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
  return {
    storageName,
    originalName: `${letterNumber}.pdf`,
    mimeType: "application/pdf",
    size: buffer.length,
    checksum: checksumPdf(buffer),
    generatedAt,
  };
};

export const removeOfficialLetterPdf = async ({ storageName, dependencies = {} }) => {
  const safeName = assertSafeStorageName(storageName);
  const directory = dependencies.directory || OFFICIAL_LETTER_STORAGE_DIRECTORY;
  const unlink = dependencies.unlink || fs.unlink;
  await unlink(path.resolve(directory, safeName)).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
};

export const resolveOfficialLetterPdf = async ({ storageName, dependencies = {} }) => {
  const safeName = assertSafeStorageName(storageName);
  const directory = dependencies.directory || OFFICIAL_LETTER_STORAGE_DIRECTORY;
  const filePath = path.resolve(directory, safeName);
  if (path.dirname(filePath) !== path.resolve(directory)) {
    throw new AppError("OFFICIAL_LETTER_DOCUMENT_MISSING", 404);
  }
  const stat = dependencies.stat || fs.stat;
  try {
    const details = await stat(filePath);
    if (!details.isFile()) throw new Error("not a file");
  } catch (_error) {
    throw new AppError("OFFICIAL_LETTER_DOCUMENT_MISSING", 404);
  }
  return filePath;
};
