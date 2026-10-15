import asyncHandler from "express-async-handler";

import {
  archiveOfficialLetter,
  createOfficialLetterDraft,
  deleteOfficialLetterDraft,
  getOfficialLetter,
  listOfficialLetters,
  unarchiveOfficialLetter,
  updateOfficialLetterDraft,
  voidOfficialLetter,
} from "../../services/official-letters/official-letter-service.js";
import {
  getOfficialLetterDownload,
  issueOfficialLetter,
  previewOfficialLetter,
} from "../../services/official-letters/official-letter-finalization-service.js";

export const index = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    ...(await listOfficialLetters({ query: req.validatedQuery || req.query })),
  });
});

export const show = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await getOfficialLetter({ id: req.params.id }),
  });
});

export const preview = asyncHandler(async (req, res) => {
  const pdf = await previewOfficialLetter({
    id: req.params.id,
    role: req.user.role,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    'inline; filename="official-letter-draft-preview.pdf"',
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).end(pdf);
});

export const issue = asyncHandler(async (req, res) => {
  const data = await issueOfficialLetter({
    id: req.params.id,
    userId: req.user._id,
    role: req.user.role,
    req,
  });
  res.json({ success: true, data });
});

export const download = asyncHandler(async (req, res) => {
  const document = await getOfficialLetterDownload({
    id: req.params.id,
    role: req.user.role,
  });
  res.setHeader("Content-Type", document.mimeType);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  await new Promise((resolve, reject) => {
    res.download(document.filePath, document.downloadName, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
});

export const store = asyncHandler(async (req, res) => {
  const data = await createOfficialLetterDraft({
    data: req.body,
    userId: req.user._id,
    role: req.user.role,
    req,
  });
  res.status(201).json({ success: true, data });
});

export const update = asyncHandler(async (req, res) => {
  const data = await updateOfficialLetterDraft({
    id: req.params.id,
    data: req.body,
    userId: req.user._id,
    role: req.user.role,
    req,
  });
  res.json({ success: true, data });
});

export const destroy = asyncHandler(async (req, res) => {
  const data = await deleteOfficialLetterDraft({ id: req.params.id, req });
  res.json({ success: true, data });
});

export const archive = asyncHandler(async (req, res) => {
  const data = await archiveOfficialLetter({
    id: req.params.id,
    userId: req.user._id,
    role: req.user.role,
    req,
  });
  res.json({ success: true, data });
});

export const unarchive = asyncHandler(async (req, res) => {
  const data = await unarchiveOfficialLetter({
    id: req.params.id,
    userId: req.user._id,
    role: req.user.role,
    req,
  });
  res.json({ success: true, data });
});

export const voidLetter = asyncHandler(async (req, res) => {
  const data = await voidOfficialLetter({
    id: req.params.id,
    voidReason: req.body.voidReason,
    userId: req.user._id,
    role: req.user.role,
    req,
  });
  res.json({ success: true, data });
});
