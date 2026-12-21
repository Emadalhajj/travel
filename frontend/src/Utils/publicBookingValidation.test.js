import { validateBookingParty } from "./publicBookingValidation";
import {
  BOOKING_REQUIREMENTS,
  getBookingRequirementKey,
  getBookingRequirements,
  isRequirementVisible,
} from "../config/public-booking/bookingRequirements";

const customer = {
  name: "Customer",
  phone: "+966500000000",
  email: "customer@example.com",
  nationality: "SA",
};

test("customer nationality is optional while accommodation and Umrah travelers still require it", () => {
  for (const requirements of [BOOKING_REQUIREMENTS.UMRAH, BOOKING_REQUIREMENTS.ACCOMMODATION]) {
    const errors = validateBookingParty({ customer: { ...customer, nationality: "" }, travelers: [{ fullName: "Guest" }], requirements });
    expect(errors["customer.nationality"]).toBeUndefined();
    expect(errors["travelers.0.nationality"]).toBeTruthy();
    const withoutNationality = { name: customer.name, phone: customer.phone, email: customer.email };
    expect(validateBookingParty({ customer: withoutNationality, travelers: [], requirements })["customer.nationality"]).toBeUndefined();
  }
});

test("basic standalone services do not require Umrah documents or hosts", () => {
  expect(
    validateBookingParty({
      customer,
      travelers: [{ fullName: "Guest" }],
      hosts: [],
      partyMode: "BASIC",
    }),
  ).toEqual({});
});

test("flight validation requires provider passenger identity fields", () => {
  const errors = validateBookingParty({
    customer,
    travelers: [{ fullName: "Traveler", passengerCategory: "adult" }],
    partyMode: "FLIGHT",
  });

  expect(errors["travelers.0.firstName"]).toBeTruthy();
  expect(errors["travelers.0.passportFiles"]).toBeFalsy();
});

test("top-level service fields select fixed beneficiary requirements for extra services", () => {
  const draft = {
    bookingContext: "SERVICE",
    serviceType: "EXTRA_SERVICE",
    data: { packageType: "CUSTOM_PACKAGE" },
  };

  expect(getBookingRequirementKey(draft)).toBe("EXTRA_SERVICE");
  expect(isRequirementVisible(getBookingRequirements(draft).travelers)).toBe(
    true,
  );
  expect(getBookingRequirements(draft).travelers.fixedCount).toBe(true);
});

test("extra-service validation requires beneficiary records and each beneficiary name", () => {
  const requirements = getBookingRequirements({
    bookingContext: "SERVICE",
    serviceType: "EXTRA_SERVICE",
  });
  expect(
    validateBookingParty({
      customer,
      travelers: [],
      requirements,
      isArabic: false,
    }).travelers,
  ).toBe("Add at least one traveler");

  const errors = validateBookingParty({
    customer,
    travelers: Array.from({ length: 5 }, (_, index) => ({
      fullName: index === 4 ? "" : `Beneficiary ${index + 1}`,
    })),
    requirements,
    isArabic: false,
  });

  expect(errors["travelers.4.fullName"]).toBe("This field is required");
});

test("accommodation uses the same non-Umrah requirements for canonical and legacy types", () => {
  const canonical = getBookingRequirements({
    bookingContext: "SERVICE",
    serviceType: "ACCOMMODATION",
  });
  const legacy = getBookingRequirements({
    bookingContext: "SERVICE",
    serviceType: "HOTEL",
  });

  expect(canonical).toBe(legacy);
  expect(isRequirementVisible(canonical.hosts)).toBe(false);
  expect(canonical.documents.passport).toBeUndefined();
  expect(canonical.documents.vaccinationCertificate).toBeUndefined();
});

test("mixed accommodation and visa selections require shared visa traveler data and documents", () => {
  for (const key of ["selectedProducts", "selectedProductsList"]) {
    const requirements = getBookingRequirements({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", data: { [key]: [{ type: "visa", productId: "visa-1" }] } });
    expect(requirements.travelerFields.passportNumber.required).toBe(true);
    expect(requirements.travelerFields.birthDate.required).toBe(true);
    expect(requirements.documents.passport.required).toBe(true);
    expect(requirements.documents.personalPhoto.required).toBe(true);
    expect(isRequirementVisible(requirements.hosts)).toBe(false);
  }
});

test("non-visa service requirements are not changed", () => {
  expect(getBookingRequirements({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", data: { selectedProducts: [{ type: "extraService" }] } })).toBe(BOOKING_REQUIREMENTS.ACCOMMODATION);
});

test("flight requirements hide customer and lock the provider passenger count", () => {
  expect(isRequirementVisible(BOOKING_REQUIREMENTS.FLIGHT.customer)).toBe(
    false,
  );
  expect(BOOKING_REQUIREMENTS.FLIGHT.travelers.fixedCount).toBe(true);
  expect(
    isRequirementVisible(
      BOOKING_REQUIREMENTS.FLIGHT.travelerFields.passengerType,
    ),
  ).toBe(false);
  expect(BOOKING_REQUIREMENTS.FLIGHT.documents.travelDocument.required).toBe(
    false,
  );
});

test("flight passport must remain valid through the end of travel", () => {
  const errors = validateBookingParty({
    customer,
    travelers: [
      {
        fullName: "Traveler",
        givenName: "Ali",
        familyName: "Saleh",
        passportNumber: "P123",
        nationality: "SA",
        birthDate: "1990-01-01",
        gender: "male",
        email: "ali@example.com",
        phoneNumber: "+966500000000",
        passengerCategory: "adult",
        passportExpiryDate: "2026-09-01",
        passportIssuingCountryCode: "SA",
      },
    ],
    partyMode: "FLIGHT",
    travelEndsAt: "2026-09-20T12:00:00Z",
  });

  expect(errors["travelers.0.passportExpiryDate"]).toBeTruthy();
});

test("duplicate traveler documents are shown on the passport field used by Umrah", () => {
  const errors = validateBookingParty({
    customer,
    travelers: [
      {
        fullName: "One",
        passportNumber: " ab123 ",
        nationality: "SA",
        birthDate: "1990-01-01",
        gender: "male",
        passportFiles: [{}],
      },
      {
        fullName: "Two",
        passportNumber: "AB123",
        nationality: "SA",
        birthDate: "1990-01-01",
        gender: "male",
        passportFiles: [{}],
      },
    ],
    partyMode: "UMRAH",
  });

  expect(errors["travelers.1.passportNumber"]).toBeTruthy();
  expect(errors["travelers.1.documentNumber"]).toBeFalsy();
});

test("duplicate flight documents remain attached to the flight document field", () => {
  const requirements = {
    customer: { visible: false, required: false },
    travelers: { visible: true, required: true },
    hosts: { visible: false, required: false },
    travelerFields: { documentNumber: { visible: true, required: true } },
    documents: {},
  };
  const errors = validateBookingParty({
    customer: {},
    travelers: [
      { documentType: "PASSPORT", documentNumber: "AB123" },
      { documentType: "PASSPORT", documentNumber: "AB123" },
    ],
    requirements,
  });

  expect(errors["travelers.1.documentNumber"]).toBeTruthy();
});
