import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicFlightsPage from "./PublicFlightsPage";
import {
  apiSearchPublicFlights,
} from "../../../services/api/public/flightApi";
import {
  apiAcceptDraftPriceChange,
  apiCreateDraftBooking,
  apiGetDraftBookingById,
  apiUpdateDraftCart,
} from "../../../services/api/public/bookingApi";

const mockNavigate = jest.fn();
let mockCurrentUser = null;

jest.mock("react-i18next", () => ({
  ...jest.requireActual("react-i18next"),
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock("react-redux", () => ({
  useSelector: (selector) =>
    selector({
      auth: {
        currentUser: mockCurrentUser,
        bootstrapStatus: "resolved",
      },
    }),
}));

jest.mock("../../../services/api/public/flightApi", () => ({
  apiSearchPublicFlights: jest.fn(),
}));

jest.mock("../../../services/api/public/bookingApi", () => ({
  apiAcceptDraftPriceChange: jest.fn(),
  apiCreateDraftBooking: jest.fn(),
  apiGetDraftBookingById: jest.fn(),
  apiUpdateDraftCart: jest.fn(),
}));

jest.mock("../../../Components/common/EntityFilter", () => ({
  __esModule: true,
  default: ({ filters, setFilters, onSearch }) => (
    <div>
      {["origin", "destination", "departureDate", "adults"].map((key) => (
        <input
          key={key}
          aria-label={key}
          value={filters[key]}
          onChange={(event) =>
            setFilters((current) => ({ ...current, [key]: event.target.value }))
          }
        />
      ))}
      <button type="button" onClick={() => onSearch(filters)}>
        Search flights
      </button>
    </div>
  ),
}));

const offer = {
  offerId: "offer-1",
  origin: { code: "SFO" },
  destination: { code: "LHR" },
  pricing: { total: 420, currency: "USD" },
  slices: [],
  segments: [],
};

beforeEach(() => {
  mockNavigate.mockReset();
  apiSearchPublicFlights.mockReset();
  apiAcceptDraftPriceChange.mockReset();
  apiCreateDraftBooking.mockReset();
  apiGetDraftBookingById.mockReset();
  apiUpdateDraftCart.mockReset();
  mockCurrentUser = null;
  sessionStorage.clear();
});

const enterRequiredCriteria = () => {
  fireEvent.change(screen.getByRole("textbox", { name: "origin" }), {
    target: { value: "sfo" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "destination" }), {
    target: { value: "lhr" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "departureDate" }), {
    target: { value: "2030-06-01" },
  });
};

test("searches and adds a flight offer to the guest unified cart", async () => {
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });

  render(
    <MemoryRouter>
      <PublicFlightsPage />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  expect(apiSearchPublicFlights).not.toHaveBeenCalled();
  expect(
    screen.getByText("Complete the required search fields and check passenger counts."),
  ).toBeInTheDocument();

  enterRequiredCriteria();

  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  await waitFor(() =>
    expect(apiSearchPublicFlights).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "SFO",
        destination: "LHR",
        departureDate: "2030-06-01",
      }),
    ),
  );

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Add flight to unified cart",
    }),
  );
  await waitFor(() =>
    expect(JSON.parse(sessionStorage.getItem("travel.guest-cart"))).toEqual(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            type: "FLIGHT_OFFER",
            offerId: "offer-1",
            expected: {
              route: { origin: "SFO", destination: "LHR" },
              pricing: offer.pricing,
              passengers: { adults: 1, children: 0, infants: 0, total: 1 },
            },
          }),
        ],
      }),
    ),
  );
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(screen.getByText("Guest cart")).toBeInTheDocument();
});

test("flight selection preserves an incompatible guest visa", async () => {
  const cart = { items: [{ type: "VISA", productId: "visa-1" }], criteria: { travelersCount: 1 } };
  sessionStorage.setItem("travel.guest-cart", JSON.stringify(cart));
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add flight to unified cart" }));
  expect(await screen.findByText(/cannot be combined with a visa/i)).toBeInTheDocument();
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart"))).toEqual(cart);
});

test("adds a flight offer to the existing authenticated draft cart", async () => {
  mockCurrentUser = { _id: "user-1" };
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreateDraftBooking.mockResolvedValue({
    data: { _id: "draft-1", __v: 0 },
  });
  apiUpdateDraftCart.mockResolvedValue({
    data: {
      _id: "draft-1",
      __v: 1,
      serviceType: "FLIGHT",
      trip: { external: { offerId: "offer-1" } },
      pricing: { version: 2, lines: [], total: 420, currency: "USD" },
    },
  });

  render(
    <MemoryRouter>
      <PublicFlightsPage />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Add flight to unified cart",
    }),
  );

  await waitFor(() =>
    expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", {
      expectedVersion: 0,
      items: [
        {
          type: "FLIGHT_OFFER",
          offerId: "offer-1",
          expected: {
            route: { origin: "SFO", destination: "LHR" },
            pricing: offer.pricing,
            passengers: { adults: 1, children: 0, infants: 0, total: 1 },
          },
        },
      ],
      travelersCount: 1,
      startDate: null,
      endDate: null,
    }),
  );
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("draft-1");
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(screen.getByText("Unified cart")).toBeInTheDocument();
});

test("selecting another offer requests an atomic saved-flight replacement", async () => {
  mockCurrentUser = { _id: "user-1" };
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: { _id: "draft-1", __v: 4, status: "draft", serviceType: "FLIGHT", trip: { external: { offerId: "offer-old" } }, data: { selectedProducts: [], searchCriteria: { travelersCount: 1 } } } });
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiUpdateDraftCart.mockResolvedValue({ data: { _id: "draft-1", __v: 5, serviceType: "FLIGHT", trip: { external: { offerId: "offer-1" } }, pricing: { lines: [], total: 420, currency: "USD" } } });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  await waitFor(() => expect(apiGetDraftBookingById).toHaveBeenCalledWith("draft-1"));
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add flight to unified cart" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, removeComponents: ["FLIGHT_OFFER"] })));
});

test("restores the user's saved flight cart and continues through booking", async () => {
  mockCurrentUser = { _id: "user-1" };
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({
    data: {
      _id: "draft-1",
      __v: 4,
      serviceType: "FLIGHT",
      trip: { external: { offerId: "offer-1" } },
      data: { selectedProducts: [] },
      pricing: {
        version: 2,
        lines: [
          {
            sourceType: "EXTERNAL_FLIGHT",
            sourceId: "offer-1",
            subtotal: 420,
            total: 420,
            currency: "USD",
            quantity: 1,
            unitPrice: 420,
          },
        ],
        total: 420,
        currency: "USD",
      },
    },
  });

  render(
    <MemoryRouter>
      <PublicFlightsPage />
    </MemoryRouter>,
  );

  expect(await screen.findByText("Unified cart")).toBeInTheDocument();
  expect(screen.getByText("Flight")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
  expect(mockNavigate).toHaveBeenCalledWith("/booking/draft/draft-1/details");
});

test("shows the shared empty state when no flights are returned", async () => {
  apiSearchPublicFlights.mockResolvedValue({ data: [] });

  render(
    <MemoryRouter>
      <PublicFlightsPage />
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));

  expect(await screen.findByText("No flights were found.")).toBeInTheDocument();
});
