import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import MyBookings from "./MyBookings";

const mockLanguage = { current: "en" };
const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
const mockState = { current: null };

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector(mockState.current),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock(
  "../../Components/shared/booking/CustomerAccountDashboard",
  () => () => <div data-testid="customer-account-dashboard" />,
);

jest.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: jest.fn() },
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock(
  "../../Components/shared/booking/BookingFulfillmentTimeline",
  () =>
    ({ isArabic }) => (
      <div data-testid="fulfillment-timeline">{String(isArabic)}</div>
    ),
);

jest.mock(
  "../../Components/common/buttons/ActionButton",
  () =>
    ({ label, onClick }) => (
      <button type="button" onClick={onClick}>
        {label}
      </button>
    ),
);

jest.mock(
  "../../Components/shared/common/StatusBadge",
  () =>
    ({ value, type, isArabic }) => (
      <span data-testid={`${type}-status`}>
        {value}:{String(isArabic)}
      </span>
    ),
);

const initialState = () => ({
  publicBooking: {
    myBookings: [],
    myDraftBookings: [],
    pendingBookingReviews: [],
    pagination: { total: 0, page: 1, limit: 10, totalPages: 0 },
    draftPagination: { total: 0, page: 1, limit: 10, totalPages: 0 },
    bookingsListLoading: false,
    bookingsListError: null,
    pendingReviewsLoading: false,
    pendingReviewsError: null,
  },
});

const renderPage = (language = "en", state = initialState()) => {
  mockLanguage.current = language;
  mockState.current = state;
  return render(
    <MemoryRouter>
      <MyBookings />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockState.current = initialState();
});

test.each([
  ["ar", "عرض حجوزاتي", true],
  ["en", "Your bookings", false],
])(
  "renders %s copy and sends that language to the fulfillment timeline",
  (language, heading, expectedArabic) => {
    const state = initialState();
    state.publicBooking.myBookings = [
      {
        _id: "booking-1",
        bookingNumber: "BOOK-1",
        bookingStatus: "confirmed",
        paymentStatus: "paid",
        pricing: { total: 100, currency: "SAR" },
        fulfillment: { workflow: [], status: "pending" },
      },
    ];
    renderPage(language, state);

    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByTestId("fulfillment-timeline")).toHaveTextContent(
      String(expectedArabic),
    );
  },
);

test.each([
  ["ar", "جاري تحميل الحجوزات..."],
  ["en", "Loading bookings..."],
])("shows the loading label in %s", (language, loadingLabel) => {
  const state = initialState();
  state.publicBooking.bookingsListLoading = true;
  renderPage(language, state);

  expect(screen.getByText(loadingLabel)).toBeInTheDocument();
});

test("preserves pending-request and booking-detail navigation in English", () => {
  const state = initialState();
  state.publicBooking.pendingBookingReviews = [
    {
      _id: "draft-1",
      paymentReference: "REF-123",
      pricing: { total: 50, currency: "SAR" },
    },
  ];
  state.publicBooking.myBookings = [
    {
      _id: "booking-1",
      bookingNumber: "BOOK-1",
      bookingStatus: "confirmed",
      paymentStatus: "partial",
      program: { nameEn: "Makkah" },
      totalPilgrims: 2,
      paidAmount: 600,
      remainingAmount: 4400,
      pricing: { total: 5000, currency: "SAR" },
      fulfillment: { workflow: [], status: "pending" },
    },
  ];
  renderPage("en", state);

  expect(screen.getByTestId("customer-account-dashboard")).toBeInTheDocument();
  expect(screen.getByText("Transfers pending review")).toBeInTheDocument();
  expect(screen.getByText("Booking request number")).toBeInTheDocument();
  expect(screen.getByTestId("booking-status")).toHaveTextContent(
    "confirmed:false",
  );
  expect(screen.getByTestId("payment-status")).toHaveTextContent(
    "partial:false",
  );
  expect(screen.getByText("Paid")).toBeInTheDocument();
  expect(screen.getByText("Remaining")).toBeInTheDocument();
  expect(screen.getByText(/600/)).toBeInTheDocument();
  expect(screen.getByText(/4,400/)).toBeInTheDocument();
  expect(screen.getByTestId("fulfillment-timeline")).toHaveTextContent("false");

  fireEvent.click(screen.getByRole("button", { name: "View request" }));
  expect(mockNavigate).toHaveBeenCalledWith("/draft-booking/draft-1");
  fireEvent.click(screen.getByRole("button", { name: "View details" }));
  expect(mockNavigate).toHaveBeenCalledWith("/booking/booking-1");
});
