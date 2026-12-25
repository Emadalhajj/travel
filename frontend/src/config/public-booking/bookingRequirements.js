const field = ({
  visible = true,
  required = false,
  editable = true,
  systemManaged = false,
} = {}) => ({ visible, required, editable, systemManaged });

const section = ({
  visible = true,
  required = visible,
  fixedCount = false,
} = {}) => ({
  visible,
  required,
  fixedCount,
});

const document = (visible, required = false) => ({ visible, required });

const basicTravelerFields = ({
  passportNumber = false,
  nationality = false,
  birthDate = false,
  gender = false,
  whatsapp = false,
} = {}) => ({
  fullName: field({ required: true }),
  passportNumber: field({ visible: passportNumber, required: passportNumber }),
  nationality: field({ visible: nationality, required: nationality }),
  birthDate: field({ visible: birthDate, required: birthDate }),
  gender: field({ visible: gender, required: gender }),
  whatsapp: field({ visible: whatsapp }),
});

const accommodationRequirements = {
  allTravelersRequired: false,
  customer: section(),
  travelers: section(),
  hosts: section({ visible: false, required: false }),
  travelerFields: basicTravelerFields({ nationality: true }),
  documents: {},
};

export const BOOKING_REQUIREMENTS = Object.freeze({
  UMRAH: {
    allTravelersRequired: true,
    customer: section(),
    travelers: section(),
    hosts: section(),
    travelerFields: basicTravelerFields({
      passportNumber: true,
      nationality: true,
      birthDate: true,
      gender: true,
      whatsapp: true,
    }),
    documents: {
      passport: document(true, true),
      personalPhoto: document(true),
      vaccinationCertificate: document(true),
      visaAttachment: document(true),
    },
  },

  FLIGHT: {
    allTravelersRequired: true,
    customer: section({ visible: false, required: false }),
    travelers: section({ fixedCount: true }),
    hosts: section({ visible: false, required: false }),
    travelerFields: {
      title: field({ required: true }),
      firstName: field({ required: true }),
      middleName: field(),
      lastName: field({ required: true }),
      nationality: field({ required: true }),
      birthDate: field({ required: true }),
      gender: field({ required: true }),
      email: field({ required: true }),
      phoneNumber: field({ required: true }),
      documentType: field({ required: true }),
      documentNumber: field({ required: true }),
      documentIssuingCountry: field(),
      passportExpiryDate: field({ required: true }),
      passengerType: field({
        visible: false,
        required: true,
        editable: false,
        systemManaged: true,
      }),
      responsibleAdultTravelerId: field({
        visible: true,
        required: false,
        editable: true,
        systemManaged: true,
      }),
    },
    documents: {
      travelDocument: document(true),
      personalPhoto: document(false),
      vaccinationCertificate: document(false),
      visaAttachment: document(false),
    },
  },

  TRIP: {
    allTravelersRequired: true,
    customer: section(),
    travelers: section(),
    hosts: section({ visible: false, required: false }),
    travelerFields: basicTravelerFields({
      nationality: true,
      birthDate: true,
      gender: true,
      whatsapp: true,
    }),
    documents: {},
  },

  ACCOMMODATION: accommodationRequirements,
  HOTEL: accommodationRequirements,
  TRANSPORT: {
    customer: section(),
    travelers: section(),
    hosts: section({ visible: false, required: false }),
    travelerFields: basicTravelerFields(),
    documents: {},
  },
  VISA: {
    allTravelersRequired: true,
    customer: section(),
    travelers: section(),
    hosts: section({ visible: false, required: false }),
    travelerFields: basicTravelerFields({
      passportNumber: true,
      nationality: true,
      birthDate: true,
      gender: true,
      whatsapp: true,
    }),
    documents: {
      passport: document(true, true),
      personalPhoto: document(true, true),
    },
  },
  ZIYARAT: {
    allTravelersRequired: false,
    customer: section(),
    travelers: section(),
    hosts: section({ visible: false, required: false }),
    travelerFields: basicTravelerFields(),
    documents: {},
  },
  EXTRA_SERVICE: {
    allTravelersRequired: false,
    customer: section(),
    travelers: section(),
    hosts: section({ visible: false, required: false }),
    travelerFields: basicTravelerFields({ whatsapp: true }),
    travelersLabelAr: "المستفيد",
    travelersLabelEn: "Beneficiary",
    travelersTitleAr: "بيانات المستفيدين",
    travelersTitleEn: "Beneficiary Information",
    whatsappLabelAr: "رقم الجوال",
    whatsappLabelEn: "Mobile number",
    documents: {},
  },
});

export const isRequirementVisible = (requirement) =>
  typeof requirement === "object"
    ? requirement?.visible !== false
    : Boolean(requirement);

export const isRequirementRequired = (requirement) =>
  typeof requirement === "object"
    ? Boolean(requirement?.required)
    : Boolean(requirement);

export function getBookingRequirementKey(draftBooking) {
  const packageType = String(
    draftBooking?.bookingContext ||
      draftBooking?.data?.packageType ||
      draftBooking?.data?.bookingMode ||
      "",
  ).toUpperCase();
  if (packageType === "READY_PACKAGE" || packageType === "CUSTOM_PACKAGE") {
    return "UMRAH";
  }
  if (packageType === "SERVICE") {
    return String(
      draftBooking?.serviceType || draftBooking?.data?.serviceType || "",
    ).toUpperCase();
  }
  return "UMRAH";
}

export function getBookingRequirements(draftBooking) {
  const base = (
    BOOKING_REQUIREMENTS[getBookingRequirementKey(draftBooking)] ||
    BOOKING_REQUIREMENTS.UMRAH
  );
  const selections = draftBooking?.data?.selectedProducts || draftBooking?.data?.selectedProductsList || [];
  const components = Array.isArray(draftBooking?.readyPackageComposition) ? draftBooking.readyPackageComposition : [];
  const categories = [...(Array.isArray(selections) ? selections : []), ...components].map((item) =>
    String(item?.type || item?.category || item?.productType || item?.componentType || "").replace(/[^a-z]/gi, "").toLowerCase(),
  );
  const types = [];
  if (categories.some((category) => ["visa", "visas"].includes(category))) types.push("VISA");
  if (draftBooking?.trip?.external?.offerId) types.push("FLIGHT");
  else if (categories.some((category) => ["trip", "trips", "tripdeparture"].includes(category))) types.push("TRIP");
  const mergeFields = (existing, added) => Object.fromEntries(
    [...new Set([...Object.keys(existing || {}), ...Object.keys(added || {})])].map((key) => {
      const a = existing?.[key];
      const b = added?.[key];
      if (!a || !b) return [key, a || b];
      return [key, { ...a, ...b, visible: isRequirementVisible(a) || isRequirementVisible(b), required: isRequirementRequired(a) || isRequirementRequired(b) }];
    }),
  );
  return types.reduce((combined, type) => ({
    ...combined,
    allTravelersRequired: true,
    travelers: { ...combined.travelers, visible: true, required: true },
    travelerFields: mergeFields(combined.travelerFields, BOOKING_REQUIREMENTS[type].travelerFields),
    documents: mergeFields(combined.documents, BOOKING_REQUIREMENTS[type].documents),
  }), base);
}
