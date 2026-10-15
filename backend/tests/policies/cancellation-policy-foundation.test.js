import test from "node:test";
import assert from "node:assert/strict";

import {
  buildAcceptanceEvidenceHash,
  assertCurrentTermsAcceptance,
  buildBookingPolicyFieldsFromDraft,
  getApplicablePolicyVersions,
  isTermsAcceptanceCurrent,
  resolveDraftCancellationPolicies,
} from "../../services/policies/cancellation-policy-service.js";
import {
  LEGAL_DOCUMENTS,
} from "../../constants/cancellation/cancellation-policy-registry.js";

const tripDraft = (serviceType = "TRIP") => ({
  _id: "draft-1",
  user: "user-1",
  bookingContext: "SERVICE",
  serviceType,
  trip: {
    departureId: "departure-1",
    tripNameAr: "جولة",
    departureAt: new Date("2027-01-01T10:00:00.000Z"),
  },
});

test("Trip and Ziyarat resolve distinct approved policies", () => {
  const trip = resolveDraftCancellationPolicies(tripDraft("TRIP"));
  const ziyarat = resolveDraftCancellationPolicies(tripDraft("ZIYARAT"));
  assert.equal(trip.cancellationPolicySnapshot.policyCode, "TRIP_STANDARD");
  assert.equal(ziyarat.cancellationPolicySnapshot.policyCode, "ZIYARAT_STANDARD");
  assert.equal(trip.cancellationPolicySnapshot.windows[0].minimumHoursBefore, 72);
  assert.equal(ziyarat.cancellationPolicySnapshot.windows[0].minimumHoursBefore, 48);
});

test("ready package stores component policy snapshots", () => {
  const resolved = resolveDraftCancellationPolicies({
    bookingContext: "READY_PACKAGE",
    readyPackageComposition: [
      { componentType: "ROOM_TYPE", roomTypeId: "room-1", checkIn: new Date("2027-02-01"), nameEn: "Room" },
      { componentType: "TRIP_DEPARTURE", departureId: "dep-1", departureAt: new Date("2027-02-02"), category: "ziyarats", nameEn: "Visit" },
      { componentType: "VISA", visaId: "visa-1", nameEn: "Visa" },
      { componentType: "EXTRA_SERVICE", extraServiceId: "extra-1", startDate: new Date("2027-02-03"), nameEn: "Extra" },
    ],
  });
  assert.deepEqual(
    resolved.componentCancellationPolicies.map(({ policy }) => policy.policyCode),
    ["HOTEL_STANDARD", "ZIYARAT_STANDARD", "VISA_STANDARD", "EXTRA_SERVICE_STANDARD"],
  );
  assert.equal(resolved.cancellationPolicySnapshot, null);
});

test("acceptance is current only for exact legal and applicable policy versions", () => {
  const draft = tripDraft();
  const policyVersions = getApplicablePolicyVersions(draft);
  const acceptance = {
    accepted: true,
    acceptedAt: new Date(),
    termsVersion: LEGAL_DOCUMENTS.terms.version,
    privacyVersion: LEGAL_DOCUMENTS.privacy.version,
    cancellationPolicyVersions: policyVersions,
    locale: "ar",
    evidenceHash: buildAcceptanceEvidenceHash({
      draftId: draft._id, userId: draft.user, locale: "ar", policyVersions,
    }),
  };
  assert.equal(isTermsAcceptanceCurrent({ draft, acceptance }), true);
  assert.throws(
    () => assertCurrentTermsAcceptance(draft),
    (error) => error.message === "TERMS_ACCEPTANCE_REQUIRED",
  );
  draft.termsAcceptance = acceptance;
  assert.equal(assertCurrentTermsAcceptance(draft), true);
  assert.equal(isTermsAcceptanceCurrent({
    draft,
    acceptance: { ...acceptance, termsVersion: "stale" },
  }), false);
  draft.termsAcceptance = { ...acceptance, termsVersion: "stale" };
  assert.throws(
    () => assertCurrentTermsAcceptance(draft),
    (error) => error.message === "TERMS_ACCEPTANCE_STALE",
  );
});

test("booking receives an independent historical copy of policy and acceptance", () => {
  const resolved = resolveDraftCancellationPolicies(tripDraft());
  const draft = {
    cancellationPolicySnapshot: resolved.cancellationPolicySnapshot,
    componentCancellationPolicies: resolved.componentCancellationPolicies,
    termsAcceptance: { accepted: true, termsVersion: "2026-01" },
  };
  const bookingFields = buildBookingPolicyFieldsFromDraft(draft);
  draft.componentCancellationPolicies[0].policy.version = "future";
  assert.equal(bookingFields.componentCancellationPolicies[0].policy.version, "2026-01");
  assert.equal(bookingFields.termsAcceptance.accepted, true);
});
