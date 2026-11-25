import { fireEvent, render, screen } from "@testing-library/react";

const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
const mockDraft = {
  _id: "draft-1",
  policyContract: {
    componentCancellationPolicies: [{
      sourceType: "VISA", sourceId: "visa-1", labelEn: "Visa",
      policy: { policyCode: "VISA_DYNAMIC", version: "visa-v2" },
      legalDisplay: {
        contentEn: "Before visa issuance: 50% refund after verified external fees are deducted.",
        contentAr: "قبل إصدار التأشيرة: استرداد بنسبة 50% بعد خصم الرسوم الخارجية المثبتة.",
      },
    }],
    legalDocuments: {
      cancellationNotice: { version: "cancel-v1", contentEn: "Cancellation notice" },
      refundNotice: { version: "refund-v1", contentEn: "Refund notice" },
      terms: { version: "terms-v1", titleEn: "Terms & Conditions", contentEn: "Terms content" },
      privacy: { version: "privacy-v1", titleEn: "Privacy Policy", contentEn: "Privacy content" },
    },
  },
};

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector({}),
}));
jest.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ draftId: "draft-1" }),
}));
jest.mock("../../../Components/common/buttons/ActionButton", () => ({ onClick }) => <button type="button" onClick={onClick}>Back</button>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../../Components/layout/PageHeader", () => () => null);
jest.mock("../../../redux/public/bookingSlice", () => ({
  ensurePublicDraftBooking: jest.fn((payload) => ({ type: "draft/load", payload })),
  selectPublicDraftBooking: () => mockDraft,
  selectPublicDraftError: () => null,
  selectPublicDraftLoading: () => false,
}));

import PublicBookingLegalTermsPage from "./PublicBookingLegalTermsPage";

test("legal terms page renders backend-provided policy text and all legal sections", () => {
  localStorage.setItem("lang", "en");
  render(<PublicBookingLegalTermsPage />);
  expect(screen.getByRole("heading", { name: "Cancellation policy" })).toBeTruthy();
  expect(screen.getByText(/Before visa issuance: 50% refund/)).toBeTruthy();
  expect(screen.queryByText(/VISA_ISSUED/)).toBeNull();
  expect(screen.getByText("Policy version: visa-v2")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Refund policy" })).toBeTruthy();
  expect(screen.getByText("Document version: terms-v1")).toBeTruthy();
  expect(screen.getByText("Terms content")).toBeTruthy();
  expect(screen.getByText("Privacy content")).toBeTruthy();
});

test("legal terms Back returns to the payment route with its non-sensitive selection state", () => {
  window.history.replaceState(
    {},
    "",
    "/booking/payment/draft-1/legal-terms?paymentGroup=BANK_TRANSFER&paymentConfiguration=bank-configuration&bankAccount=bank-account-1",
  );
  render(<PublicBookingLegalTermsPage />);

  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(mockNavigate).toHaveBeenCalledWith(
    "/booking/payment/draft-1?paymentGroup=BANK_TRANSFER&paymentConfiguration=bank-configuration&bankAccount=bank-account-1",
  );
});
