import fs from "fs";
import path from "path";
import { legalTitle, legalTypeLabel } from "./AdminLegalDocumentsPage";

const document = {
  sectionCode: "PROGRAM_BOOKING", documentType: "TERMS", titleAr: "شروط الاختبار",
  titleEn: "Test terms", contentAr: "فقرة أولى\nفقرة ثانية", contentEn: "First paragraph\nSecond paragraph",
  version: "STAGING-LEGAL-2026-01", effectiveFrom: "2026-01-01T00:00:00.000Z", isActive: true,
};

test("maps the real legal document response fields in Arabic and English", () => {
  expect(legalTitle(document, true)).toBe("شروط الاختبار");
  expect(legalTitle(document, false)).toBe("Test terms");
  expect(legalTypeLabel(document.documentType, true)).toBe("الشروط والأحكام");
  expect(legalTypeLabel(document.documentType, false)).toBe("Terms and Conditions");
});

test("legal list uses the UniversalTable contract and details preserve bilingual paragraphs", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminLegalDocumentsPage.jsx"), "utf8");
  ["title", "documentType", "sectionCode", "version", "effectiveFrom", "isActive"].forEach((field) =>
    expect(source).toContain(`accessor: "${field}"`));
  expect(source).toContain('dir="rtl"');
  expect(source).toContain('dir="ltr"');
  expect(source).toContain('whiteSpace: "pre-wrap"');
  expect(source).not.toContain("JSON.stringify");
});
