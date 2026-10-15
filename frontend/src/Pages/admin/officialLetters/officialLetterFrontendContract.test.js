import fs from "node:fs";
import path from "node:path";

const read = (relative) => fs.readFileSync(path.resolve(__dirname, relative), "utf8");
const editor = read("./OfficialLetterEditorPage.jsx");
const list = read("./AdminOfficialLettersPage.jsx");
const routes = read("../../../app/App.tsx");

test("admin routes reuse one editor workspace for create/edit/view", () => {
  expect(routes).toMatch(/official-letters\/new.*OfficialLetterEditorPage/s);
  expect(routes).toMatch(/official-letters\/:id.*OfficialLetterEditorPage/s);
  expect(routes).toMatch(/official-letters.*AdminOfficialLettersPage/s);
});

test("official letters reuse shared list and lifecycle components", () => {
  for (const component of ["PageHeader", "EntityFilter", "UniversalTable", "Pagination", "ActionButton", "StatusBadge", "ConfirmDialog"]) {
    expect(list).toContain(component);
  }
  expect(editor).toContain("OfficialLetterVoidDialog");
});

test("preview and final download use backend blobs and never client PDF generation", () => {
  expect(editor).toContain("apiPreviewOfficialLetter");
  expect(editor).toContain("apiDownloadOfficialLetter");
  expect(editor).not.toMatch(/pdfmake|documentPdfBranding|tableExportPdf|dangerouslySetInnerHTML/);
});

test("only approved draft fields are assembled for submission", async () => {
  const { buildOfficialLetterDraftPayload } = await import("./OfficialLetterEditorPage");
  const draft = { language: "ar", letterDate: "2026-01-01", recipient: {}, recipientFormatting: { personIdentity: { alignment: "center" } }, subject: "S", subjectFormatting: { bold: true }, signatoryName: "N", signatoryNameFormatting: { alignment: "end" }, signatoryTitle: "T", signatoryTitleFormatting: { italic: true }, contentBlocks: [], notes: "", includeStamp: false, includeSignature: false, status: "ISSUED", finalDocument: { storageName: "secret" } };
  const adminPayload = buildOfficialLetterDraftPayload(draft, false);
  expect(adminPayload).not.toHaveProperty("includeStamp");
  expect(adminPayload).not.toHaveProperty("includeSignature");
  expect(adminPayload).not.toHaveProperty("status");
  expect(adminPayload).not.toHaveProperty("finalDocument");
  expect(adminPayload.recipientFormatting.personIdentity.alignment).toBe("center");
  expect(adminPayload.subjectFormatting.bold).toBe(true);
  expect(adminPayload.signatoryNameFormatting.alignment).toBe("end");
  expect(adminPayload.signatoryTitleFormatting.italic).toBe(true);
});

test("clone builds a clean current-date draft from business fields only", async () => {
  const { buildOfficialLetterClonePayload } = await import("./AdminOfficialLettersPage");
  const payload = buildOfficialLetterClonePayload({
    id: "issued-id", letterNumber: "MR-2026-000001", status: "ISSUED",
    language: "ar", letterDate: "2020-01-01", recipient: { organization: "جهة" },
    recipientFormatting: { organization: { alignment: "end", bold: true } },
    subject: "موضوع", subjectFormatting: { alignment: "center" },
    signatoryName: "الموقع", signatoryNameFormatting: { bold: true },
    signatoryTitle: "المدير", signatoryTitleFormatting: { italic: true },
    contentBlocks: [{ type: "paragraph", text: "نص" }], notes: "note",
    finalDocument: { checksum: "secret" }, issuerSnapshot: { companyNameAr: "secret" },
    archivedAt: "2026-01-01", voidReason: "void", issuanceClaim: { token: "secret" },
  }, false, new Date("2026-10-09T10:00:00.000Z"));
  expect(payload.letterDate).toBe("2026-10-09");
  expect(payload).toMatchObject({ subject: "موضوع", signatoryName: "الموقع", signatoryTitle: "المدير" });
  expect(payload.recipientFormatting.organization).toEqual({ alignment: "end", bold: true });
  expect(payload.subjectFormatting).toEqual({ alignment: "center" });
  expect(payload.signatoryNameFormatting).toEqual({ bold: true });
  expect(payload.signatoryTitleFormatting).toEqual({ italic: true });
  for (const field of ["id", "letterNumber", "status", "finalDocument", "issuerSnapshot", "archivedAt", "voidReason", "issuanceClaim"]) {
    expect(payload).not.toHaveProperty(field);
  }
});

test("actions use preview for drafts and stored download for issued letters", () => {
  expect(list).toContain('row.status === "DRAFT"');
  expect(list).toContain("apiPreviewOfficialLetter");
  expect(list).toContain("apiDownloadOfficialLetter");
  expect(list).toContain('action="print"');
  expect(list).toContain('action="download"');
  expect(list).toContain('action="clone"');
});
