import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicProgramListPage from "./PublicProgramListPage";
import {
  clearPublicProgramError,
  fetchPublicPrograms,
} from "../../../redux/public/programSlice";

const mockLanguage = { current: "ar" };
const mockState = { current: { publicPrograms: {} } };
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector(mockState.current),
}));

jest.mock("react-i18next", () => ({
  ...jest.requireActual("react-i18next"),
  useTranslation: () => ({
    t: (key, fallback) => {
      if (mockLanguage.current !== "en") return fallback;
      return (
        {
          noProgramsFound: "No programs available",
          noProgramsFoundDesc: "Programs will appear here when available",
          buildCustomPackage: "Build a custom package",
        }[key] || fallback
      );
    },
    i18n: { language: mockLanguage.current },
  }),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock("lucide-react", () => {
  const actual = jest.requireActual("lucide-react");
  return {
    ...actual,
    PackageOpen: (props) => <svg data-testid="empty-state-icon" {...props} />,
  };
});

jest.mock("../../../redux/public/programSlice", () => ({
  clearPublicProgramError: jest.fn(() => ({ type: "programs/clearError" })),
  fetchPublicPrograms: jest.fn(() => ({ type: "programs/fetch" })),
}));

jest.mock(
  "../../../Components/shared/programs/ProgramCard",
  () =>
    ({ program, onViewDetails }) => (
      <article data-testid="program-card">
        <h2>{program.nameEn}</h2>
        <button type="button" onClick={onViewDetails}>
          View program
        </button>
      </article>
    ),
);

const renderPage = (state, language = "ar") => {
  mockState.current = { publicPrograms: state };
  mockLanguage.current = language;
  return render(
    <MemoryRouter>
      <PublicProgramListPage />
    </MemoryRouter>,
  );
};

beforeEach(() => {
  mockDispatch.mockReset();
  mockNavigate.mockReset();
  fetchPublicPrograms.mockClear();
  fetchPublicPrograms.mockReturnValue({ type: "programs/fetch" });
  clearPublicProgramError.mockClear();
  clearPublicProgramError.mockReturnValue({ type: "programs/clearError" });
});

test("shows loading while the existing programs fetch is pending", () => {
  renderPage({ programs: [], loading: true, error: null });

  expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  expect(fetchPublicPrograms).toHaveBeenCalledTimes(1);
  expect(mockDispatch).toHaveBeenCalledWith({ type: "programs/fetch" });
  expect(screen.queryByTestId("empty-state-icon")).not.toBeInTheDocument();
});

test("shows the existing error state without rendering the empty state", () => {
  renderPage({ programs: [], loading: false, error: "Programs unavailable" });

  expect(screen.getByRole("alert")).toHaveTextContent("Programs unavailable");
  expect(screen.queryByTestId("empty-state-icon")).not.toBeInTheDocument();
});

test.each([
  ["ar", "لا توجد برامج متاحة حاليًا", "سيتم عرض البرامج هنا عند توفرها"],
  ["en", "No programs available", "Programs will appear here when available"],
])(
  "renders the EmptyState icon component and localized copy in %s",
  (language, title, description) => {
    renderPage({ programs: [], loading: false, error: null }, language);

    expect(screen.getByTestId("empty-state-icon")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText(description)).toBeInTheDocument();
  },
);

test("continues to render program cards and preserves detail navigation", () => {
  renderPage(
    {
      programs: [
        { _id: "program-1", nameEn: "Program One" },
        { _id: "program-2", nameEn: "Program Two" },
      ],
      loading: false,
      error: null,
    },
    "en",
  );

  expect(screen.getAllByTestId("program-card")).toHaveLength(2);
  fireEvent.click(screen.getAllByRole("button", { name: "View program" })[0]);
  expect(mockNavigate).toHaveBeenCalledWith("/programs/program-1");
});

test("filters public programs by the entered search text", () => {
  renderPage(
    {
      programs: [
        { _id: "program-1", nameEn: "Makkah Stay" },
        { _id: "program-2", nameEn: "Madinah Visit" },
      ],
      loading: false,
      error: null,
    },
    "en",
  );

  fireEvent.change(screen.getByRole("searchbox", { name: "Search programs" }), {
    target: { value: "Makkah" },
  });

  expect(screen.getAllByTestId("program-card")).toHaveLength(1);
  expect(screen.getByText("Makkah Stay")).toBeInTheDocument();
  expect(screen.queryByText("Madinah Visit")).not.toBeInTheDocument();
});

test("preserves fetch-on-mount and clear-error-on-unmount behavior", () => {
  const { unmount } = renderPage({ programs: [], loading: false, error: null });

  expect(fetchPublicPrograms).toHaveBeenCalledTimes(1);
  expect(mockDispatch).toHaveBeenCalledWith({ type: "programs/fetch" });

  unmount();

  expect(clearPublicProgramError).toHaveBeenCalledTimes(1);
  expect(mockDispatch).toHaveBeenCalledWith({ type: "programs/clearError" });
});
