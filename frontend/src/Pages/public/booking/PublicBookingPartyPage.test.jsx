import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicBookingPartyPage from "./PublicBookingPartyPage";

const mockLanguage = { current: "en" };
const mockParty = { current: null };
const mockState = {
  current: {
    publicBooking: {
      draftBooking: { _id: "draft-1" },
      draftLoading: false,
      submitLoading: false,
      draftError: null,
    },
  },
};
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector(mockState.current),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ draftId: "draft-1" }),
  };
});

jest.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: jest.fn() },
  useTranslation: () => ({
    t: (_key, fallback) => fallback,
    i18n: { language: mockLanguage.current },
  }),
}));

jest.mock(
  "../../../hooks/public-booking/useDraftBookingPartyForm",
  () => () => mockParty.current,
);
jest.mock(
  "../../../Components/shared/booking/BookingPartyDetailsForm",
  () => () => null,
);
jest.mock(
  "../../../Components/shared/booking/BookingProgressTimeline",
  () => () => null,
);
jest.mock(
  "../../../Components/common/feedback/LoadingOverlay",
  () => () => null,
);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../../Components/common/ConfirmModal", () => () => null);
jest.mock(
  "../../../Components/shared/booking-wizard/BookingWizardNavigation",
  () => () => null,
);

const partyState = ({ canAddTraveler = false } = {}) => ({
  customer: { name: "", phone: "", email: "", nationality: "" },
  travelers: [],
  hosts: [],
  errors: {},
  localError: "",
  bookingType: "UMRAH",
  serviceType: "",
  isExternalFlight: false,
  requirements: { travelers: { visible: true, required: true } },
  availableSeats: 2,
  canAddTraveler,
  travelersCount: 2,
  saving: false,
  uploading: false,
  showSaveConfirmation: false,
  savePartyDetails: jest.fn(),
  closeSaveConfirmation: jest.fn(),
  requestSaveConfirmation: jest.fn(),
  handleHostsChange: jest.fn(),
  handleCustomerChange: jest.fn(),
  handleTravelerChange: jest.fn(),
  addTraveler: jest.fn(),
  removeTraveler: jest.fn(),
});

const renderPage = (language, party = partyState()) => {
  mockLanguage.current = language;
  mockParty.current = party;
  return render(
    <MemoryRouter>
      <PublicBookingPartyPage />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockState.current.publicBooking = {
    draftBooking: { _id: "draft-1" },
    draftLoading: false,
    submitLoading: false,
    draftError: null,
  };
});

test("draft shows the backend pricing snapshot with discounts and VAT", () => {
  mockState.current.publicBooking.draftBooking = { _id: "draft-1", data: { selectedProducts: [{ productId: "extra-1", nameEn: "Transfer" }] }, pricing: { version: 2, currency: "SAR", subtotal: 200, adminDiscountAmount: 20, couponDiscountAmount: 10, taxAmount: 25.5, total: 195.5, lines: [{ sourceType: "EXTRA_SERVICE", sourceId: "extra-1", unitPrice: 100, quantity: 2, subtotal: 200, chargeType: "PER_TRAVELER", currency: "SAR", tax: { enabled: true, rate: 15 } }] } };
  renderPage("en");
  const summary = screen.getByTestId("booking-pricing-summary");
  expect(summary).toHaveTextContent("Transfer");
  expect(summary).toHaveTextContent("Quantity: 2");
  expect(summary).toHaveTextContent("per person");
  expect(summary).toHaveTextContent("VAT 15%");
  expect(summary).toHaveTextContent("195.50");
  expect(summary).toHaveTextContent("20.00");
  expect(summary).toHaveTextContent("10.00");
  expect(summary).toHaveTextContent("25.50");
});

test("shows the existing capacity warning in Arabic without changing its counts", () => {
  renderPage("ar");

  expect(
    screen.getByText(
      "لا يمكن إضافة معتمر جديد لأن السعة المتاحة للبرنامج وصلت إلى الحد الأقصى.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText("السعة المتاحة: 2 — عدد المعتمرين الحالي: 2"),
  ).toBeInTheDocument();
});

test("shows the capacity warning in English and preserves the same values", () => {
  renderPage("en");

  expect(
    screen.getByText(
      "No additional pilgrim can be added because the program has reached its available capacity.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Available capacity: 2 — Current pilgrims: 2"),
  ).toBeInTheDocument();
});

test("keeps the existing capacity condition and omits the warning when another traveler can be added", () => {
  renderPage("en", partyState({ canAddTraveler: true }));

  expect(
    screen.queryByText(/No additional pilgrim can be added/),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/Available capacity:/)).not.toBeInTheDocument();
});
