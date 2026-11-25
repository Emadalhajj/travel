import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicMyDraftBookingsPage from "./PublicMyDraftBookingsPage";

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
  "../../../Components/shared/booking/CustomerAccountDashboard",
  () => () => <div data-testid="customer-account-dashboard" />,
);

jest.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: jest.fn() },
  useTranslation: () => ({
    t: (key, fallback) => {
      const englishLabels = {
        browsePrograms: "Browse programs",
        createdAt: "Created",
        currentStep: "Current step",
        travelersCount: "Travelers",
        viewDraft: "View draft",
      };
      return mockLanguage.current === "en"
        ? englishLabels[key] || fallback
        : fallback;
    },
    i18n: { language: mockLanguage.current },
  }),
}));

jest.mock(
  "../../../Components/shared/draft-bookings/DraftBookingCard",
  () =>
    ({ draft, isArabic, t, onView }) => (
      <article>
        <span>{isArabic ? "AR" : "EN"}</span>
        <span>{t("createdAt", "created fallback")}</span>
        <span>{t("currentStep", "step fallback")}</span>
        <span>{t("travelersCount", "travelers fallback")}</span>
        <button type="button" onClick={onView}>
          {t("viewDraft", "view fallback")}
        </button>
        <span>{draft._id}</span>
      </article>
    ),
);

jest.mock(
  "../../../Components/shared/common/EmptyState",
  () =>
    ({ title, description, actionLabel, onAction }) => (
      <section>
        <h2>{title}</h2>
        <p>{description}</p>
        <button type="button" onClick={onAction}>
          {actionLabel}
        </button>
      </section>
    ),
);

const initialState = () => ({
  publicBooking: {
    myDraftBookings: [],
    draftPagination: { total: 0, page: 1, limit: 10, totalPages: 0 },
    draftsListLoading: false,
    draftsListError: null,
  },
});

const renderPage = (language = "en", state = initialState()) => {
  mockLanguage.current = language;
  mockState.current = state;
  return render(
    <MemoryRouter>
      <PublicMyDraftBookingsPage />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockState.current = initialState();
});

test("renders Arabic empty-state and browse copy", () => {
  renderPage("ar");

  expect(
    screen.getByRole("heading", { name: "مسودات الحجز" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "لا توجد مسودات حجز" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("لا توجد لديك مسودات حجز محفوظة حاليًا."),
  ).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "تصفح البرامج" })[0]);
  expect(mockNavigate).toHaveBeenCalledWith("/programs");
});

test("renders English page, empty-state, and draft-card copy without Arabic fallbacks", () => {
  const state = initialState();
  state.publicBooking.myDraftBookings = [{ _id: "draft-1" }];
  state.publicBooking.draftPagination = {
    total: 1,
    page: 1,
    limit: 10,
    totalPages: 1,
  };
  renderPage("en", state);

  expect(screen.getByTestId("customer-account-dashboard")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Bookings" })).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Draft Bookings" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Browse programs" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Created")).toBeInTheDocument();
  expect(screen.getByText("Current step")).toBeInTheDocument();
  expect(screen.getByText("Travelers")).toBeInTheDocument();
  expect(screen.getByText("EN")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "View draft" }));
  expect(mockNavigate).toHaveBeenCalledWith("/draft-booking/draft-1");
});
