import assert from "node:assert/strict";
import test from "node:test";

import OfficialLetter from "../../models/official-letters/official-letter-model.js";
import {
  createOfficialLetterSchema,
  updateOfficialLetterSchema,
  voidOfficialLetterSchema,
} from "../../validations/official-letters/official-letter-validation.js";
import { OFFICIAL_LETTER_LIMITS } from "../../constants/official-letters/official-letter-constants.js";

const paragraph = (text = "Official letter text") => ({ type: "paragraph", text, alignment: "start" });
const payload = (overrides = {}) => ({
  language: "ar",
  letterDate: "2026-10-09",
  recipient: { organization: "وزارة الحج والعمرة", name: "إدارة المراسلات" },
  subject: "موضوع الخطاب",
  contentBlocks: [paragraph("محتوى الخطاب")],
  ...overrides,
});

const validate = (value) => createOfficialLetterSchema.validate(value, { abortEarly: false });

test("valid letter payload accepts all five structured block types", () => {
  const result = validate(payload({ contentBlocks: [
    paragraph(),
    { type: "heading", text: "Heading", level: 2, alignment: "center" },
    { type: "list", items: ["One", "Two"], ordered: true, alignment: "start" },
    {
      type: "table",
      columns: [{ key: "name", title: "Name" }, { key: "value", title: "Value" }],
      rows: [["A", "1"], ["B", "2"]],
    },
    { type: "spacer", size: "medium" },
  ] }));
  assert.equal(result.error, undefined);
  assert.equal(result.value.includeStamp, true);
  assert.equal(result.value.includeSignature, true);
});

test("language is exactly ar or en", () => {
  assert.ok(validate(payload({ language: "fr" })).error);
  assert.equal(validate(payload({ language: "en" })).error, undefined);
});

test("server-owned lifecycle and identity fields are rejected", () => {
  for (const field of ["status", "letterNumber", "issuedAt", "issuedBy", "createdBy", "issuanceClaim", "issuerSnapshot", "finalDocument"]) {
    assert.ok(validate(payload({ [field]: "forged" })).error, field);
  }
});

test("recipient fields are optional and remain bounded", () => {
  assert.equal(validate(payload({ recipient: { title: "Manager", personSuffix: "Respected" } })).error, undefined);
  assert.ok(validate(payload({ recipient: { organization: "x".repeat(201) } })).error);
});

test("recipient field formatting is bounded and domain-owned", () => {
  const result = validate(payload({
    recipientFormatting: {
      organization: { alignment: "end", bold: true, fontSize: 16, color: "#123ABC" },
      personIdentity: { alignment: "center", italic: true, underline: true },
    },
    subjectFormatting: { alignment: "center", bold: true, fontSize: 18 },
    signatoryNameFormatting: { alignment: "end", color: "#334155" },
    signatoryTitleFormatting: { italic: true, underline: true },
  }));
  assert.equal(result.error, undefined);
  assert.ok(validate(payload({ recipientFormatting: { name: { fontSize: 49 } } })).error);
  assert.ok(validate(payload({ recipientFormatting: { name: { color: "red" } } })).error);
  assert.ok(validate(payload({ recipientFormatting: { name: { html: "<b>x</b>" } } })).error);
});

test("subject is the only required business input", () => {
  const result = validate({ subject: "موضوع الخطاب" });
  assert.equal(result.error, undefined);
  assert.equal(result.value.language, "ar");
  assert.deepEqual(result.value.recipient, {});
  assert.deepEqual(result.value.contentBlocks, []);
  assert.ok(result.value.letterDate instanceof Date);
  assert.ok(validate({}).error);
});

test("subject and notes bounds are enforced", () => {
  assert.ok(validate(payload({ subject: "x".repeat(OFFICIAL_LETTER_LIMITS.SUBJECT + 1) })).error);
  assert.ok(validate(payload({ notes: "x".repeat(OFFICIAL_LETTER_LIMITS.NOTES + 1) })).error);
});

test("arbitrary HTML and unknown block fields are rejected", () => {
  assert.ok(validate(payload({ contentBlocks: [paragraph("<script>alert(1)</script>")] })).error);
  assert.ok(validate(payload({ contentBlocks: [{ ...paragraph(), executable: true }] })).error);
});

test("bounded domain-owned inline runs are accepted across textual block content", () => {
  const formatted = { runs: [{ text: "Important ", bold: true }, { text: "notice", italic: true, underline: true, fontSize: 16, color: "#B91C1C" }] };
  const result = validate(payload({ contentBlocks: [
    { type: "paragraph", runs: formatted.runs, alignment: "start" },
    { type: "heading", runs: [{ text: "Heading", bold: true }], level: 2 },
    { type: "list", items: [formatted], ordered: false },
    { type: "table", columns: [{ key: "a", title: "A" }], rows: [[formatted]] },
  ] }));
  assert.equal(result.error, undefined);
});

test("inline runs reject HTML, unknown formatting, invalid colors, sizes and excessive runs", () => {
  const block = (runs) => payload({ contentBlocks: [{ type: "paragraph", runs }] });
  assert.ok(validate(block([{ text: "<b>unsafe</b>" }])).error);
  assert.ok(validate(block([{ text: "x", link: "https://example.test" }])).error);
  assert.ok(validate(block([{ text: "x", color: "red" }])).error);
  assert.ok(validate(block([{ text: "x", fontSize: 49 }])).error);
  assert.ok(validate(block(Array.from({ length: OFFICIAL_LETTER_LIMITS.RUNS_PER_TEXT + 1 }, () => ({ text: "x" })))).error);
});

test("default run with text only retains document-default formatting", () => {
  assert.equal(validate(payload({ contentBlocks: [{ type: "paragraph", runs: [{ text: "Example text" }] }] })).error, undefined);
});

test("unknown block type is rejected", () => {
  assert.ok(validate(payload({ contentBlocks: [{ type: "html", text: "unsafe" }] })).error);
});

test("maximum one hundred blocks is enforced", () => {
  assert.equal(validate(payload({ contentBlocks: Array.from({ length: 100 }, () => paragraph()) })).error, undefined);
  assert.ok(validate(payload({ contentBlocks: Array.from({ length: 101 }, () => paragraph()) })).error);
});

test("maximum twenty tables is enforced", () => {
  const table = { type: "table", columns: [{ key: "a", title: "A" }], rows: [["1"]] };
  assert.equal(validate(payload({ contentBlocks: Array.from({ length: 20 }, () => table) })).error, undefined);
  assert.ok(validate(payload({ contentBlocks: Array.from({ length: 21 }, () => table) })).error);
});

test("table column and row limits are enforced", () => {
  const columns = Array.from({ length: 13 }, (_, index) => ({ key: `c${index}`, title: `C${index}` }));
  assert.ok(validate(payload({ contentBlocks: [{ type: "table", columns, rows: [] }] })).error);
  const rows = Array.from({ length: 201 }, () => ["value"]);
  assert.ok(validate(payload({ contentBlocks: [{ type: "table", columns: [{ key: "a", title: "A" }], rows }] })).error);
});

test("table cells and coherent row widths are enforced", () => {
  assert.ok(validate(payload({ contentBlocks: [{
    type: "table", columns: [{ key: "a", title: "A" }], rows: [["x".repeat(2001)]],
  }] })).error);
  assert.ok(validate(payload({ contentBlocks: [{
    type: "table", columns: [{ key: "a", title: "A" }, { key: "b", title: "B" }], rows: [["one"]],
  }] })).error);
});

test("aggregate text limit includes headers and cells", () => {
  const blocks = Array.from({ length: 51 }, (_, index) => ({
    type: "table",
    columns: [{ key: `c${index}`, title: "h".repeat(1000) }],
    rows: [["x".repeat(1000)]],
  }));
  assert.ok(validate(payload({ contentBlocks: blocks })).error);
});

test("partial update accepts one business field and rejects server fields", () => {
  assert.equal(updateOfficialLetterSchema.validate({ subject: "Updated" }).error, undefined);
  assert.ok(updateOfficialLetterSchema.validate({ status: "ISSUED" }).error);
  assert.ok(updateOfficialLetterSchema.validate({}).error);
});

test("void reason is required and bounded", () => {
  assert.ok(voidOfficialLetterSchema.validate({}).error);
  assert.equal(voidOfficialLetterSchema.validate({ voidReason: "Issued by mistake" }).error, undefined);
  assert.ok(voidOfficialLetterSchema.validate({ voidReason: "x".repeat(1001) }).error);
});

test("model defaults to an unnumbered DRAFT with stamp and signature enabled", () => {
  const letter = new OfficialLetter({ ...payload(), createdBy: "507f1f77bcf86cd799439011", updatedBy: "507f1f77bcf86cd799439011" });
  assert.equal(letter.status, "DRAFT");
  assert.equal(letter.letterNumber, undefined);
  assert.equal(letter.includeStamp, true);
  assert.equal(letter.includeSignature, true);
  assert.equal(letter.validateSync(), undefined);
});

test("model independently rejects unsafe or oversized structured content", () => {
  const html = new OfficialLetter({
    ...payload({ contentBlocks: [paragraph("<script>alert(1)</script>")] }),
    createdBy: "507f1f77bcf86cd799439011",
    updatedBy: "507f1f77bcf86cd799439011",
  });
  assert.ok(html.validateSync()?.errors?.contentBlocks);

  const mismatchedTable = new OfficialLetter({
    ...payload({ contentBlocks: [{
      type: "table",
      columns: [{ key: "a", title: "A" }, { key: "b", title: "B" }],
      rows: [["one"]],
    }] }),
    createdBy: "507f1f77bcf86cd799439011",
    updatedBy: "507f1f77bcf86cd799439011",
  });
  assert.ok(mismatchedTable.validateSync()?.errors?.contentBlocks);
});

test("model independently validates canonical rich text and legacy plain text", () => {
  const common = { createdBy: "507f1f77bcf86cd799439011", updatedBy: "507f1f77bcf86cd799439011" };
  const rich = new OfficialLetter({ ...payload({ contentBlocks: [{ type: "paragraph", runs: [{ text: "Styled", bold: true, color: "#123ABC" }] }] }), ...common });
  assert.equal(rich.validateSync(), undefined);
  const unsafe = new OfficialLetter({ ...payload({ contentBlocks: [{ type: "paragraph", runs: [{ text: "Styled", color: "red" }] }] }), ...common });
  assert.ok(unsafe.validateSync());
  const legacy = new OfficialLetter({ ...payload(), ...common });
  assert.equal(legacy.validateSync(), undefined);
});

test("letter number has a partial unique database index", () => {
  const index = OfficialLetter.schema.indexes().find(([fields]) => fields.letterNumber === 1);
  assert.ok(index);
  assert.equal(index[1].unique, true);
  assert.deepEqual(index[1].partialFilterExpression, { letterNumber: { $type: "string" } });
});

test("issuance claim is hidden from normal model selection", () => {
  assert.equal(OfficialLetter.schema.path("issuanceClaim").options.select, false);
});

test("non-DRAFT model states require immutable issuer and PDF evidence", async () => {
  const issued = new OfficialLetter({
    ...payload(),
    status: "ISSUED",
    letterNumber: "MR-2026-000001",
    issuedAt: new Date(),
    issuedBy: "507f1f77bcf86cd799439012",
    createdBy: "507f1f77bcf86cd799439012",
    updatedBy: "507f1f77bcf86cd799439012",
  });
  await assert.rejects(() => issued.validate(), (error) => (
    Boolean(error.errors.issuerSnapshot) && Boolean(error.errors.finalDocument)
  ));

  issued.issuerSnapshot = { companyNameEn: "Travel Company" };
  issued.finalDocument = {
    storageName: "507f1f77bcf86cd799439011-MR-2026-000001.pdf",
    originalName: "MR-2026-000001.pdf",
    mimeType: "application/pdf",
    size: 100,
    checksum: "a".repeat(64),
    generatedAt: new Date(),
  };
  await issued.validate();
});
