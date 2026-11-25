import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicProgramDetailsPage from "./PublicProgramDetailsPage";
import {
  clearSelectedProgram,
  fetchPublicProgramById,
} from "../../../redux/public/programSlice";

const mockId = { current: "program-1" };
const mockLanguage = { current: "en" };
const mockState = {
  current: {
    publicPrograms: {
      selectedProgram: null,
      detailsLoading: false,
      error: null,
    },
  },
};
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
let mockFetchPromise;
let resolveMockFetch;

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector(mockState.current),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ id: mockId.current }),
  };
});

jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, fallback) => {
      const translations = {
        programDetails: "تفاصيل البرنامج",
        programInfo: "معلومات البرنامج",
        description: "الوصف",
        includedServices: "الخدمات المتضمنة",
        backToPrograms: "العودة إلى البرامج",
        bookNow: "احجز الآن",
        program: "البرنامج",
        startDate: "تاريخ البدء",
        endDate: "تاريخ الانتهاء",
        duration: "المدة",
        days: "أيام",
        serviceLevel: "مستوى الخدمة",
        availableSeats: "المقاعد المتاحة",
        status: "الحالة",
        total: "الإجمالي",
        bookingSummary: "ملخص الحجز",
        programNotFound: "لم يتم العثور على البرنامج",
        draftBookingNote: "سيتم إنشاء حجز أولي ثم مراجعته قبل التأكيد النهائي.",
      };

      if (mockLanguage.current === "ar") {
        return translations[key] || fallback;
      }

      return fallback;
    },
    i18n: { language: mockLanguage.current },
  }),
}));

jest.mock("../../../redux/public/programSlice", () => ({
  fetchPublicProgramById: jest.fn((id) => ({ type: "program/fetch", id })),
  clearSelectedProgram: jest.fn(() => ({ type: "program/clear" })),
}));

jest.mock(
  "../../../Components/common/feedback/LoadingOverlay",
  () =>
    ({ show }) =>
      show ? <div role="status">Loading program</div> : null,
);

jest.mock(
  "../../../Components/common/feedback/ErrorOverlay",
  () =>
    ({ show, message }) =>
      show ? <div role="alert">{message}</div> : null,
);

jest.mock(
  "../../../Components/layout/PublicPageLayout",
  () =>
    ({ children }) => <main>{children}</main>,
);

jest.mock(
  "../../../Components/layout/PublicSectionCard",
  () =>
    ({ title, children }) => (
      <section>
        {title && <h2>{title}</h2>}
        {children}
      </section>
    ),
);

jest.mock(
  "../../../Components/shared/buttons/PublicButton",
  () =>
    ({ children, onClick }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
);

jest.mock("../../../Components/common/TruncatedText", () => ({ text }) => (
  <span data-testid="truncated-text">{text}</span>
));

jest.mock(
  "../../../Components/shared/draft-bookings/DraftBookingSummaryCard",
  () =>
    ({ title, rows, primaryAction }) => (
      <aside>
        <h2>{title}</h2>
        {rows.map((row) => (
          <div key={row.label}>
            {row.label}: {row.value}
          </div>
        ))}
        <button
          type="button"
          onClick={primaryAction.onClick}
          disabled={primaryAction.disabled}
        >
          {primaryAction.label}
        </button>
      </aside>
    ),
);

jest.mock("../../../Utils/dateUtils", () => ({
  formatDate: (value) => value || "-",
}));

jest.mock("../../../Utils/roundPrice", () => ({
  formatPrice: (value, currency) => `${value ?? 0} ${currency}`,
}));

const renderPage = () => {
  mockDispatch.mockReturnValue(mockFetchPromise);
  return render(
    <MemoryRouter>
      <PublicProgramDetailsPage />
    </MemoryRouter>,
  );
};

const createDeferredFetch = () => {
  mockFetchPromise = new Promise((resolve) => {
    resolveMockFetch = resolve;
  });
  mockDispatch.mockReturnValue(mockFetchPromise);
};

const programFixture = {
  _id: "program-1",
  nameAr: "برنامج مكة",
  nameEn: "Makkah Program",
  descriptionAr: "وصف برنامج مكة",
  descriptionEn: "Makkah program description",
  startDate: "2026-11-01",
  endDate: "2026-11-07",
  durationDays: 7,
  serviceLevel: "premium",
  status: "active",
  capacity: { availableSeats: 4 },
  pricing: { totalPrice: 1200, currency: "SAR" },
  items: [
    {
      _id: "hotel-1",
      type: "ACCOMMODATION",
      nameAr: "سكن مكة",
      nameEn: "Makkah accommodation",
      descriptionAr: "تفاصيل السكن",
      descriptionEn: "Accommodation details",
      priceAtTime: 450,
      currency: "SAR",
    },
  ],
};

beforeEach(() => {
  mockId.current = "program-1";
  mockLanguage.current = "en";
  mockNavigate.mockReset();
  mockDispatch.mockReset();
  fetchPublicProgramById.mockClear();
  clearSelectedProgram.mockClear();
  mockState.current.publicPrograms = {
    selectedProgram: null,
    detailsLoading: false,
    error: null,
  };
  mockFetchPromise = Promise.resolve();
  mockDispatch.mockReturnValue(mockFetchPromise);
});

test("does not show not-found before the initial program fetch resolves", () => {
  createDeferredFetch();
  mockDispatch.mockReturnValue(mockFetchPromise);

  renderPage();

  expect(fetchPublicProgramById).toHaveBeenCalledWith("program-1");
  expect(screen.getByRole("status")).toHaveTextContent("Loading program");
  expect(
    screen.queryByRole("heading", { name: "Program Not Found" }),
  ).not.toBeInTheDocument();
});

test("shows loading when Redux marks the current program request as pending", () => {
  createDeferredFetch();
  mockDispatch.mockReturnValue(mockFetchPromise);
  expect(mockDispatch()).toBe(mockFetchPromise);
  mockDispatch.mockClear();
  mockState.current.publicPrograms.detailsLoading = true;

  renderPage();

  expect(screen.getByRole("status")).toHaveTextContent("Loading program");
  expect(
    screen.queryByRole("heading", { name: "Program Not Found" }),
  ).not.toBeInTheDocument();
});

test.each([
  ["ar", "برنامج مكة", "وصف برنامج مكة", "تفاصيل السكن", "الإقامة"],
  [
    "en",
    "Makkah Program",
    "Makkah program description",
    "Accommodation details",
    "Accommodation",
  ],
])(
  "renders program and localized service content in %s and shows program description once",
  async (language, title, description, serviceDescription, categoryLabel) => {
    mockLanguage.current = language;
    createDeferredFetch();
    mockDispatch.mockReturnValue(mockFetchPromise);

    renderPage();
    mockState.current.publicPrograms.detailsLoading = false;
    mockState.current.publicPrograms.selectedProgram = programFixture;
    await act(async () => resolveMockFetch(programFixture));

    expect(
      await screen.findByRole("heading", { name: title }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(description)).toHaveLength(1);
    expect(
      screen.getByRole("heading", {
        name: language === "ar" ? "الوصف" : "Description",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(serviceDescription)).toBeInTheDocument();
    expect(screen.getByText(categoryLabel)).toBeInTheDocument();
    expect(screen.getByText("450 SAR")).toBeInTheDocument();
  },
);

test("falls back from an empty price snapshot to the product final price and uses the category when its name is missing", async () => {
  mockLanguage.current = "ar";
  createDeferredFetch();
  mockDispatch.mockReturnValue(mockFetchPromise);
  renderPage();
  mockState.current.publicPrograms.detailsLoading = false;
  mockState.current.publicPrograms.selectedProgram = {
    ...programFixture,
    items: [{
      category: "extraServices",
      categoryLabel: "الخدمات الإضافية",
      priceAtTime: 0,
      productSnapshot: {
        nameAr: "خدمة نقل المطار",
        pricing: { finalPrice: 325, currency: "SAR" },
      },
    }],
  };
  await act(async () => resolveMockFetch(mockState.current.publicPrograms.selectedProgram));

  expect(
    await screen.findByRole("heading", { name: "خدمة نقل المطار" }),
  ).toBeInTheDocument();
  expect(screen.getByText("الخدمات الإضافية")).toBeInTheDocument();
  expect(screen.getByText("325 SAR")).toBeInTheDocument();
});

test("shows genuine not-found only after the request completes without a program", async () => {
  createDeferredFetch();
  mockDispatch.mockReturnValue(mockFetchPromise);

  renderPage();
  mockState.current.publicPrograms = {
    selectedProgram: null,
    detailsLoading: false,
    error: "Program not found",
  };
  await act(async () => resolveMockFetch(null));

  expect(
    await screen.findByRole("heading", { name: "Program Not Found" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Program not found");
});

test("preserves the back and booking navigation destinations", async () => {
  createDeferredFetch();
  mockDispatch.mockReturnValue(mockFetchPromise);

  renderPage();
  mockState.current.publicPrograms.detailsLoading = false;
  mockState.current.publicPrograms.selectedProgram = programFixture;
  await act(async () => resolveMockFetch(programFixture));

  fireEvent.click(
    await screen.findByRole("button", { name: "Back to Programs" }),
  );
  expect(mockNavigate).toHaveBeenCalledWith("/programs");

  fireEvent.click(screen.getByRole("button", { name: "Book Now" }));
  expect(mockNavigate).toHaveBeenLastCalledWith("/booking/program/program-1");
});

test("clears the selected program on unmount without changing fetch arguments", () => {
  const { unmount } = renderPage();

  expect(fetchPublicProgramById).toHaveBeenCalledTimes(1);
  expect(fetchPublicProgramById).toHaveBeenCalledWith("program-1");

  unmount();

  expect(clearSelectedProgram).toHaveBeenCalledTimes(1);
});
