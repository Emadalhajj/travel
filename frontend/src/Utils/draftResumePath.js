// يحدد صفحة استكمال المسودة حسب آخر خطوة محفوظة.
export const DRAFT_STEP_LABELS = {
  choose_package: { ar: "اختيار البرنامج", en: "Choose package" },
  customer_info: { ar: "بيانات العميل", en: "Customer info" },
  pilgrims: { ar: "المسافرون", en: "Travelers" },
  services: { ar: "الخدمات", en: "Services" },
  documents: { ar: "المستندات", en: "Documents" },
  review: { ar: "المراجعة", en: "Review" },
  payment: { ar: "الدفع", en: "Payment" },
  success: { ar: "مكتمل", en: "Completed" },
};

export const getDraftResumePath = (draft = {}) => {
  const id = draft._id;

  switch (draft.currentStep) {
    case "customer_info":
      return `/booking/draft/${id}/details`;
    case "pilgrims":
    case "services":
    case "documents":
      return `/booking/custom/${id}/travelers`;
    case "payment":
      return `/booking/payment/${id}`;
    case "choose_package":
    case "review":
    default:
      return `/draft-booking/${id}`;
  }
};
