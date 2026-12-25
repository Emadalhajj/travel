import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom";

import CreateUmrahPackagePage from "./CreateUmrahPackagePage";
import {
  createUmrahProgram,
  fetchOneUmrahProgram,
  updateUmrahProgram,
} from "../../../../redux/umrah/umrahProgramSlice";
import { apiPreviewUmrahProgramPricing } from "../../../../services/api/admin/umrahPrograms";

const mockRoute = { current: "/admin/umrah-program/create" };
const mockId = { current: undefined };
const mockLanguage = { current: "ar" };
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
const mockFetchProductsByDate = jest.fn();
let mockFetchOnePromise;

jest.mock("react-router-dom", () => ({
  useLocation: () => ({ pathname: mockRoute.current }),
  useNavigate: () => mockNavigate,
  useParams: () => ({ id: mockId.current }),
}));

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("react-toastify", () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

jest.mock("../../../../redux/umrah/umrahProgramSlice", () => ({
  createUmrahProgram: jest.fn((data) => ({ type: "umrah/create", data })),
  updateUmrahProgram: jest.fn((payload) => ({ type: "umrah/update", payload })),
  fetchOneUmrahProgram: jest.fn((id) => ({ type: "umrah/fetchOne", id })),
}));

jest.mock("../../../../services/api/admin/umrahPrograms", () => ({
  apiPreviewUmrahProgramPricing: jest.fn().mockResolvedValue({
    data: {
      data: {
        summary: {
          currency: "SAR",
          itemsReferenceTotal: 750,
          totalBeforeDiscount: 750,
          discountValue: 0,
          taxValue: 0,
          finalPrice: 750,
        },
        items: [],
      },
    },
  }),
}));

jest.mock("../../../../hooks/products/useAvailableProducts", () => () => ({
  availableProducts: {},
  loadingProducts: false,
  productsError: null,
  fetchProductsByDate: mockFetchProductsByDate,
}));

jest.mock("./PackageBasicInfoForm", () => {
  const React = require("react");

  return React.forwardRef(function MockPackageBasicInfoForm(
    { initialData, loading, onFormStateChange },
    ref,
  ) {
    React.useImperativeHandle(
      ref,
      () => ({
        getPayload: () => ({ formState: initialData, imageState: {} }),
      }),
      [initialData],
    );

    return (
      <div data-testid="package-form" data-loading={loading}>
        {initialData.nameAr || "empty package form"}
        <button
          type="button"
          onClick={() =>
            onFormStateChange?.({
              startDate: "2027-01-13",
              endDate: "2027-01-20",
              maxCapacity: 10,
            })
          }
        >
          Set availability dates
        </button>
      </div>
    );
  });
});

jest.mock(
  "../../../../Components/shared/products/ProductTabs",
  () =>
    ({ selectedItems = [], onAddItem }) => (
      <section>
        <span data-testid="selected-products">{selectedItems.length}</span>
        <button
          type="button"
          onClick={() =>
            onAddItem(
              {
                _id: "sample-visa",
                nameAr: "تأشيرة تجريبية",
                nameEn: "Sample visa",
                priceAtTime: 75,
                currency: "SAR",
              },
              { key: "visas", labelAr: "التأشيرات" },
            )
          }
        >
          Add sample product
        </button>
      </section>
    ),
);

jest.mock(
  "../../../../Components/shared/products/PackageSummaryPanel",
  () =>
    ({ selectedItems = [], onAction }) => (
      <section>
        <span data-testid="summary-products">{selectedItems.length}</span>
        <button type="button" onClick={onAction}>
          Save package
        </button>
      </section>
    ),
);

const existingProgram = {
  _id: "program-1",
  nameAr: "برنامج مكة",
  nameEn: "Makkah package",
  shortDescriptionAr: "وصف مختصر",
  shortDescriptionEn: "Short description",
  descriptionAr: "وصف البرنامج",
  descriptionEn: "Program description",
  startDate: "2026-11-01T00:00:00.000Z",
  endDate: "2026-11-07T00:00:00.000Z",
  durationDays: 6,
  capacity: { totalSeats: 12, availableSeats: 9 },
  serviceLevel: "premium",
  status: "active",
  pricing: { basePrice: 1200, currency: "SAR" },
  items: [
    {
      productId: "existing-visa",
      category: "visas",
      nameAr: "تأشيرة حالية",
      nameEn: "Existing visa",
      priceAtTime: 100,
      currency: "SAR",
      quantity: 1,
    },
  ],
};

const renderPage = ({ pathname, id, language = "ar" } = {}) => {
  mockRoute.current = pathname || "/admin/umrah-program/create";
  mockId.current = id;
  mockLanguage.current = language;

  return render(<CreateUmrahPackagePage />);
};

const setFetchResult = (promise) => {
  mockFetchOnePromise = promise;
  mockDispatch.mockImplementation(() => ({
    unwrap: () => mockFetchOnePromise,
  }));
};

beforeEach(() => {
  fetchOneUmrahProgram.mockClear();
  createUmrahProgram.mockClear();
  updateUmrahProgram.mockClear();
  mockDispatch.mockReset();
  mockNavigate.mockReset();
  mockFetchProductsByDate.mockReset();
  apiPreviewUmrahProgramPricing.mockClear();
  setFetchResult(Promise.resolve(existingProgram));
});

test("create mode renders normally without fetching an existing program", () => {
  renderPage();

  expect(fetchOneUmrahProgram).not.toHaveBeenCalled();
  expect(screen.getByTestId("package-form")).toHaveTextContent(
    "empty package form",
  );
  expect(
    screen.getByRole("button", { name: "Save package" }),
  ).toBeInTheDocument();
});

test("availability products load as soon as the program dates are entered", async () => {
  renderPage();

  fireEvent.click(screen.getByRole("button", { name: "Set availability dates" }));

  await waitFor(() => {
    expect(mockFetchProductsByDate).toHaveBeenCalledWith({
      startDate: "2027-01-13",
      endDate: "2027-01-20",
      pilgrimsCount: 10,
    });
  });
});

test("selected service pricing is previewed by the backend", async () => {
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Set availability dates" }));
  fireEvent.click(screen.getByRole("button", { name: "Add sample product" }));

  await waitFor(() => {
    expect(apiPreviewUmrahProgramPricing).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: "2027-01-13",
        endDate: "2027-01-20",
        capacity: { totalSeats: 10 },
        pricing: expect.objectContaining({ mode: "AUTO" }),
        items: [{ productId: "sample-visa", category: "visas" }],
      }),
      expect.objectContaining({ signal: expect.anything() }),
    );
  });
});

test("edit mode hides the empty form while the existing program is loading", () => {
  setFetchResult(new Promise(() => {}));

  renderPage({
    pathname: "/admin/umrah-program/edit/program-1",
    id: "program-1",
  });

  expect(fetchOneUmrahProgram).toHaveBeenCalledWith("program-1");
  expect(screen.getByText("جارٍ تحميل بيانات البرنامج...")).toBeInTheDocument();
  expect(screen.queryByTestId("package-form")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save package" }),
  ).not.toBeInTheDocument();
});

test("edit mode shows the existing program data only after fetch succeeds", async () => {
  let resolveFetch;
  setFetchResult(
    new Promise((resolve) => {
      resolveFetch = resolve;
    }),
  );

  renderPage({
    pathname: "/admin/umrah-program/edit/program-1",
    id: "program-1",
  });

  expect(screen.queryByTestId("package-form")).not.toBeInTheDocument();
  await act(async () => resolveFetch(existingProgram));

  expect(await screen.findByTestId("package-form")).toHaveTextContent(
    "برنامج مكة",
  );
  expect(screen.getByTestId("selected-products")).toHaveTextContent("1");
});

test("edit mode shows a fetch error and keeps the empty form unavailable", async () => {
  setFetchResult(Promise.reject({ message: "Unable to load program" }));

  renderPage({
    pathname: "/admin/umrah-program/edit/program-1",
    id: "program-1",
  });

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load program",
  );
  expect(screen.queryByTestId("package-form")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save package" }),
  ).not.toBeInTheDocument();
});

test("clone mode waits for the source program and preserves clone initialization", async () => {
  let resolveFetch;
  setFetchResult(
    new Promise((resolve) => {
      resolveFetch = resolve;
    }),
  );

  renderPage({
    pathname: "/admin/umrah-program/clone/program-1",
    id: "program-1",
  });

  expect(screen.getByText("جارٍ تحميل بيانات البرنامج...")).toBeInTheDocument();
  expect(screen.queryByTestId("package-form")).not.toBeInTheDocument();
  await act(async () => resolveFetch(existingProgram));

  expect(await screen.findByTestId("package-form")).toHaveTextContent(
    "برنامج مكة (نسخة)",
  );
  expect(screen.getByTestId("package-form")).toHaveAttribute(
    "data-loading",
    "false",
  );
  expect(screen.getByTestId("selected-products")).toHaveTextContent("1");
});

test("clone mode fetch failure never exposes a blank editable form", async () => {
  setFetchResult(Promise.reject({ message: "Clone source unavailable" }));

  renderPage({
    pathname: "/admin/umrah-program/clone/program-1",
    id: "program-1",
  });

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Clone source unavailable",
  );
  expect(screen.queryByTestId("package-form")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Save package" }),
  ).not.toBeInTheDocument();
});

test("package save still serializes existing and selected products without changing the create flow", async () => {
  renderPage({
    pathname: "/admin/umrah-program/clone/program-1",
    id: "program-1",
  });
  await screen.findByTestId("package-form");

  fireEvent.click(screen.getByRole("button", { name: "Add sample product" }));
  expect(screen.getByTestId("selected-products")).toHaveTextContent("2");
  fireEvent.click(screen.getByRole("button", { name: "Save package" }));

  await waitFor(() => expect(createUmrahProgram).toHaveBeenCalledTimes(1));
  const formData = createUmrahProgram.mock.calls[0][0];
  const savedPayload = JSON.parse(formData.get("data"));
  expect(savedPayload.nameAr).toBe("برنامج مكة (نسخة)");
  expect(savedPayload.status).toBe("draft");
  expect(savedPayload.capacity).toEqual({ totalSeats: 12 });
  expect(savedPayload.items.map((item) => item.productId)).toEqual([
    "existing-visa",
    "sample-visa",
  ]);
  expect(mockNavigate).toHaveBeenCalledWith("/admin/umrah-program");
});
