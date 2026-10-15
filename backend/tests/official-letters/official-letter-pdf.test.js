import assert from "node:assert/strict";
import test from "node:test";

import {
  buildOfficialLetterRenderView,
  OFFICIAL_LETTER_RENDER_MODES,
  prepareOfficialLetterPdfText,
  renderOfficialLetterPdf,
} from "../../services/official-letters/official-letter-pdf-service.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const branding = (overrides = {}) => ({
  companyNameAr: "شركة السفر",
  companyNameEn: "Travel Company",
  addressAr: "الرياض",
  addressEn: "Riyadh",
  logoDataUrl: PNG,
  stampDataUrl: PNG,
  signatureDataUrl: PNG,
  qrValue: "https://example.test/letters/MR-2026-000001",
  showLogo: true,
  showStamp: true,
  showSignature: true,
  showQr: true,
  ...overrides,
});
const letter = (overrides = {}) => ({
  language: "en",
  letterDate: new Date("2026-10-09T00:00:00.000Z"),
  recipient: { organization: "Ministry", name: "Recipient" },
  subject: "Official subject",
  signatoryName: "Authorized Signatory",
  signatoryTitle: "General Manager",
  contentBlocks: [
    { type: "heading", text: "Heading", level: 2 },
    { type: "paragraph", text: "A bounded paragraph for the official letter." },
    { type: "list", ordered: true, items: ["First", "Second"] },
    { type: "table", columns: [{ key: "a", title: "Column A" }, { key: "b", title: "Column B" }], rows: [["One", "Two"]] },
    { type: "spacer", size: "small" },
  ],
  includeStamp: true,
  includeSignature: true,
  letterNumber: "MR-2026-000001",
  ...overrides,
});

const pageCount = (pdf) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length;

test("preview hides legal identity and applies a DRAFT watermark", () => {
  const view = buildOfficialLetterRenderView({
    letter: letter(), issuerIdentity: branding(), mode: OFFICIAL_LETTER_RENDER_MODES.PREVIEW,
  });
  assert.equal(view.letterNumber, "");
  assert.equal(view.watermark, "DRAFT");
  assert.equal(view.issuer.stamp, null);
  assert.equal(view.issuer.signature, null);
  assert.equal(view.issuer.qrValue, "");
});

test("final rendering respects both letter and Branding media flags", () => {
  const enabled = buildOfficialLetterRenderView({
    letter: letter(), issuerIdentity: branding(), mode: OFFICIAL_LETTER_RENDER_MODES.FINAL,
  });
  assert.equal(enabled.letterNumber, "MR-2026-000001");
  assert.ok(Buffer.isBuffer(enabled.issuer.stamp));
  assert.ok(Buffer.isBuffer(enabled.issuer.signature));
  assert.ok(enabled.issuer.qrValue);
  const disabled = buildOfficialLetterRenderView({
    letter: letter({ includeStamp: false, includeSignature: false }),
    issuerIdentity: branding({ showLogo: false, showQr: false }),
    mode: OFFICIAL_LETTER_RENDER_MODES.FINAL,
  });
  assert.equal(disabled.issuer.logo, null);
  assert.equal(disabled.issuer.stamp, null);
  assert.equal(disabled.issuer.signature, null);
  assert.equal(disabled.issuer.qrValue, "");
});

test("one renderer supports all structured blocks and paginates long table cells", async () => {
  const pdf = await renderOfficialLetterPdf({
    letter: letter({
      contentBlocks: [
        ...letter().contentBlocks,
        {
          type: "table",
          columns: [{ key: "long", title: "Long content" }, { key: "value", title: "Value" }],
          rows: [["word ".repeat(700), "stable"]],
        },
      ],
    }),
    issuerIdentity: branding(),
    mode: OFFICIAL_LETTER_RENDER_MODES.FINAL,
  });
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(pdf.length > 1_000);
});

test("Arabic preview renders through the same PDF pipeline", async () => {
  const pdf = await renderOfficialLetterPdf({
    letter: letter({ language: "ar", subject: "خطاب رسمي", contentBlocks: [{ type: "paragraph", text: "نص عربي رسمي" }] }),
    issuerIdentity: branding(),
    mode: OFFICIAL_LETTER_RENDER_MODES.PREVIEW,
  });
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.equal(pageCount(pdf), 1);
});

test("Arabic text is reordered centrally without reversing letters", () => {
  assert.equal(prepareOfficialLetterPdfText("المملكة العربية السعودية", true), "السعودية العربية المملكة");
  assert.equal(prepareOfficialLetterPdfText("Natural English", false), "Natural English");
});

test("one-page preview chrome does not create footer or watermark pages", async () => {
  const pdf = await renderOfficialLetterPdf({
    letter: letter({ contentBlocks: [{ type: "paragraph", text: "Short one-page letter." }] }),
    issuerIdentity: branding(),
    mode: OFFICIAL_LETTER_RENDER_MODES.PREVIEW,
  });
  assert.equal(pageCount(pdf), 1);
});

test("final Arabic metadata, branding media and long footer stay on one short-content page", async () => {
  const pdf = await renderOfficialLetterPdf({
    letter: letter({
      language: "ar",
      recipient: {
        organization: "وزارة الحج والعمرة",
        organizationSuffix: "المحترمين",
        title: "المهندس",
        name: "محمد أحمد",
        position: "مدير الإدارة",
        personSuffix: "الموقر",
      },
      recipientFormatting: {
        personIdentity: { alignment: "start", fontSize: 12 },
        personSuffix: { bold: true },
      },
      subject: "موضوع رسمي مختصر",
      contentBlocks: [{ type: "paragraph", text: "نص خطاب مختصر" }],
    }),
    issuerIdentity: branding({
      addressAr: "المملكة العربية السعودية، الرياض، حي تجاري",
      phone: "+966566438781",
      email: "alnukhbahw@gmail.com",
      website: "https://alnukhbahwold.com",
      commercialRegistrationNumber: "43030",
      taxNumber: "3007506605000",
    }),
    mode: OFFICIAL_LETTER_RENDER_MODES.FINAL,
  });
  assert.equal(pageCount(pdf), 1);
});

test("long content paginates without trailing chrome-only page", async () => {
  const pdf = await renderOfficialLetterPdf({
    letter: letter({ contentBlocks: Array.from({ length: 30 }, (_, index) => ({
      type: "paragraph", text: `Paragraph ${index + 1} ${"content ".repeat(30)}`,
    })) }),
    issuerIdentity: branding(),
    mode: OFFICIAL_LETTER_RENDER_MODES.PREVIEW,
  });
  assert.ok(pageCount(pdf) > 1);
  assert.ok(pageCount(pdf) < 15);
});

test("PDF renderer supports bounded inline styles without HTML rendering", async () => {
  const pdf = await renderOfficialLetterPdf({
    letter: letter({ contentBlocks: [
      { type: "heading", level: 2, runs: [{ text: "Styled ", bold: true }, { text: "heading", italic: true, color: "#2563EB" }] },
      { type: "paragraph", runs: [{ text: "Underlined", underline: true, fontSize: 15 }, { text: " default" }] },
      { type: "list", items: [{ runs: [{ text: "Bold item", bold: true }] }] },
      { type: "table", columns: [{ key: "a", title: "Column" }], rows: [[{ runs: [{ text: "Colored cell", color: "#B91C1C" }] }]] },
    ] }),
    issuerIdentity: branding(),
    mode: OFFICIAL_LETTER_RENDER_MODES.PREVIEW,
  });
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(pdf.length > 1_000);
});
