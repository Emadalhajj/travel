import test from "node:test";
import assert from "node:assert/strict";
import { buildPublicPolicyContract, buildAcceptanceEvidenceHash, isTermsAcceptanceCurrent } from "../../services/policies/cancellation-policy-service.js";

const draft = { _id: "draft-1", user: "user-1", bookingContext: "READY_PACKAGE", readyPackageComposition: [] };
const documents = [
  { documentType: "TERMS", version: "terms-2", titleAr: "الشروط", titleEn: "Terms", contentAr: "نص", contentEn: "Text" },
  { documentType: "PRIVACY", version: "privacy-3", titleAr: "الخصوصية", titleEn: "Privacy", contentAr: "نص", contentEn: "Text" },
  { documentType: "REFUND_NOTICE", version: "refund-1", titleAr: "الاسترداد", titleEn: "Refund", contentAr: "نص", contentEn: "Text" },
];

test("public policy contract resolves section-specific dynamic documents without changing cancellation snapshots", async () => {
  const contract = await buildPublicPolicyContract(draft, { legalDocumentResolver: async ({ sectionCode }) => {
    assert.equal(sectionCode, "PROGRAM_BOOKING"); return documents;
  } });
  assert.equal(contract.legalDocuments.terms.version, "terms-2");
  assert.equal(contract.legalDocuments.refundNotice.version, "refund-1");
  assert.deepEqual(contract.componentCancellationPolicies, []);
});

test("acceptance becomes stale when an effective legal version changes", async () => {
  const policyVersions = [];
  const legalDocumentVersions = documents.map(({ documentType, version }) => ({ documentType, version })).sort((a, b) => a.documentType.localeCompare(b.documentType));
  const acceptance = { accepted: true, acceptedAt: new Date(), termsVersion: "terms-2", privacyVersion: "privacy-3", cancellationPolicyVersions: [], legalDocumentVersions, locale: "ar" };
  acceptance.evidenceHash = buildAcceptanceEvidenceHash({ draftId: draft._id, userId: draft.user, locale: "ar", policyVersions, legalDocumentVersions });
  assert.equal(await isTermsAcceptanceCurrent({ draft, acceptance, legalDocumentResolver: async () => documents }), true);
  assert.equal(await isTermsAcceptanceCurrent({ draft, acceptance, legalDocumentResolver: async () => documents.map((item) => item.documentType === "TERMS" ? { ...item, version: "terms-3" } : item) }), false);
});
