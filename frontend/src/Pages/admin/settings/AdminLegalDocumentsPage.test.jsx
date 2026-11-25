import fs from "fs";
import path from "path";
import { isDraftLegalDocument, isPublishedLegalDocument, legalPublicationStatus, legalTitle, legalTypeLabel } from "./AdminLegalDocumentsPage";
import { getEligibleNoticePolicies, legalDocumentToFormData } from "./AdminLegalDocumentFormPage";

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

test("legal list uses the UniversalTable contract and separate-page actions", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminLegalDocumentsPage.jsx"), "utf8");
  ["title", "documentType", "sectionCode", "version", "effectiveFrom", "publicationStatus"].forEach((field) =>
    expect(source).toContain(`accessor: "${field}"`));
  expect(source).toContain('navigate("new")');
  expect(source).toContain('cancellation-policies');
  expect(source).not.toContain("UniversalFormModal");
  expect(source).not.toContain('from "react-bootstrap"');
  expect(source).not.toContain("JSON.stringify");
  expect(source).toContain("isPublishedLegalDocument(row)");
  expect(source).toContain("isDraftLegalDocument(row)");
  expect(source).toContain("publishLegalDocument(publishing._id)).unwrap()");
  expect(source).toContain("Create new version");
});

test("legal list keeps its content states in the shared responsive layout", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminLegalDocumentsPage.jsx"), "utf8");

  expect(source).toContain('className="container-fluid py-app-4"');
  expect(source).toContain('className="relative space-y-app-4"');
  expect(source).toContain('className="flex flex-wrap gap-app-2"');
  expect(source).toContain('<LoadingOverlay show={loading} />');
  expect(source).toContain('aria-busy={loading}');
});

test("publication actions are determined by the backend-owned publication status, not isActive", () => {
  expect(isPublishedLegalDocument({ publicationStatus: "PUBLISHED", isActive: false })).toBe(true);
  expect(isDraftLegalDocument({ publicationStatus: "DRAFT", isActive: true })).toBe(true);
  expect(isDraftLegalDocument({ publicationStatus: "PUBLISHED" })).toBe(false);
  expect(legalPublicationStatus({ publicationStatus: "LEGACY_REVIEW" })).toBe("LEGACY_REVIEW");
  expect(legalPublicationStatus({ isActive: true })).toBe("LEGACY_REVIEW");
});

test("legal form uses the shared page form and policy selection for generated notices", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminLegalDocumentFormPage.jsx"), "utf8");
  expect(source).toContain("<UniversalFormPage");
  expect(source).toContain("cancellationPolicyId");
  expect(source).toContain("legalClausesAr");
  expect(source).toContain("previewLegalDocumentNotice");
  expect(source).toContain("Generated content preview");
  expect(source).toContain("readOnly");
  expect(source).not.toContain('{ name: "version"');
  expect(source).toContain("const { version: _version, ...payload }");
  expect(source).toContain('saveLabel={isArabic ? "حفظ كمسودة" : "Save draft"}');
  expect(source).toContain("saved as a draft");
  expect(source).not.toContain("UniversalFormModal");
});

test("legal notice preview reuses shared feedback and action components", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminLegalDocumentFormPage.jsx"), "utf8");

  expect(source).toContain('import ActionButton');
  expect(source).toContain('action="retry"');
  expect(source).toContain('overlay={false}');
  expect(source).toContain('className="mt-app-4 rounded-app border border-line bg-surface-muted p-app-4 shadow-app md:p-app-6"');
  expect(source).not.toContain('from "react-bootstrap"');
});

test("legal document details reuse shared states and preserve published-version actions", () => {
  const source = fs.readFileSync(path.join(__dirname, "AdminLegalDocumentDetailsPage.jsx"), "utf8");

  expect(source).toContain("<PageHeader");
  expect(source).toContain("isPublishedLegalDocument(document)");
  expect(source).toContain("isDraftLegalDocument(document)");
  expect(source).toContain("publishLegalDocument(document._id)).unwrap()");
  expect(source).toContain("publishedAt");
  expect(source).toContain('action="retry"');
  expect(source).toContain('aria-busy={loading}');
  expect(source).toContain('dir="rtl"');
  expect(source).toContain('dir="ltr"');
  expect(source).toContain('cancellationPolicySnapshot');
  expect(source).not.toContain('from "react-bootstrap"');
});

test("notice policy choices include only active policies effective for the selected section and date", () => {
  const selectedAt = "2026-04-01T00:00:00.000Z";
  const current = { _id: "current", sectionCode: "VISA_BOOKING", isActive: true, effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveTo: null };
  const policies = [
    current,
    { ...current, _id: "inactive", isActive: false },
    { ...current, _id: "future", effectiveFrom: "2026-05-01T00:00:00.000Z" },
    { ...current, _id: "expired", effectiveTo: "2026-03-01T00:00:00.000Z" },
    { ...current, _id: "other-section", sectionCode: "PROGRAM_BOOKING" },
  ];
  expect(getEligibleNoticePolicies(policies, { sectionCode: "VISA_BOOKING", effectiveFrom: selectedAt })).toEqual([current]);
  expect(getEligibleNoticePolicies(policies, { sectionCode: "VISA_BOOKING", effectiveFrom: "2025-01-01T00:00:00.000Z" })).toEqual([]);
});

test("new legal versions keep the selected policy and additional clauses while receiving a new effective date", () => {
  const source = {
    cancellationPolicy: "507f1f77bcf86cd799439011", legalClausesAr: "بند عربي", legalClausesEn: "English clause",
    effectiveFrom: "2026-01-01T00:00:00.000Z", effectiveUntil: null, isActive: true,
  };
  const formData = legalDocumentToFormData(source, "version");
  expect(formData.cancellationPolicyId).toBe(source.cancellationPolicy);
  expect(formData.legalClausesAr).toBe("بند عربي");
  expect(formData.legalClausesEn).toBe("English clause");
  expect(new Date(formData.effectiveFrom).getTime()).toBeGreaterThan(new Date(source.effectiveFrom).getTime());
  expect(formData.effectiveUntil).toBe("");
});
