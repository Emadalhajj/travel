import { fireEvent, render as rtlRender, screen, waitFor, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import bookingReducer from "../../../redux/public/bookingSlice";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicFlightsPage from "./PublicFlightsPage";
import {
  apiSearchPublicFlights,
  apiCreatePublicFlightDraft,
} from "../../../services/api/public/flightApi";
import {
  apiAcceptDraftPriceChange,
  apiCreateDraftBooking,
  apiGetDraftBookingById,
  apiUpdateDraftCart,
} from "../../../services/api/public/bookingApi";

const mockNavigate = jest.fn();
let mockCurrentUser = null;
let testStore;
const render = (element) => {
  testStore = configureStore({ reducer: {
    publicBooking: bookingReducer,
    auth: (state = { currentUser: mockCurrentUser, bootstrapStatus: "resolved" }, action) =>
      action.type === "test/switchAccount" ? { ...state, currentUser: action.payload } : state,
  } });
  return rtlRender(<Provider store={testStore}>{element}</Provider>);
};

jest.mock("react-i18next", () => ({
  ...jest.requireActual("react-i18next"),
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock("../../../services/api/public/flightApi", () => ({
  apiSearchPublicFlights: jest.fn(),
  apiCreatePublicFlightDraft: jest.fn(),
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
  apiCreatePublicFlightDraft.mockReset();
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

test("books a single flight using the existing direct draft endpoint", async () => {
  mockCurrentUser = { _id: "user-1" };
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreatePublicFlightDraft.mockResolvedValue({ data: { _id: "flight-draft-1", pricing: { version: 2, currency: "USD", subtotal: 420, total: 420, lines: [] } } });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  await waitFor(() => expect(apiCreatePublicFlightDraft).toHaveBeenCalledWith(expect.objectContaining({ offerId: "offer-1", expected: expect.objectContaining({ pricing: offer.pricing }) })));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  expect(mockNavigate).toHaveBeenCalledWith("/booking/draft/flight-draft-1/details");
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("does not continue with an expired flight offer", async () => {
  mockCurrentUser = { _id: "user-1" };
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreatePublicFlightDraft.mockResolvedValue({ data: { _id: "expired-draft", expiresAt: "2020-01-01T00:00:00Z", pricing: { version: 2, currency: "USD", total: 420, lines: [] } } });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  expect(await screen.findByText(/offer expired or the account changed/i)).toBeTruthy();
  expect(mockNavigate).not.toHaveBeenCalledWith("/booking/draft/expired-draft/details");
});

test("guest is sent to sign in without creating or modifying a cart", async () => {
  const existing = JSON.stringify({ items: [{ type: "VISA", productId: "legacy" }] });
  sessionStorage.setItem("travel.guest-cart", existing);
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  expect(mockNavigate).toHaveBeenCalledWith(`/authpage?returnTo=${encodeURIComponent("/services/flights")}`);
  expect(apiCreatePublicFlightDraft).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("travel.guest-cart")).toBe(existing);
});

test("does not navigate to a flight draft after the account changes", async () => {
  mockCurrentUser = { _id: "user-1" };
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  let resolveDraft;
  apiCreatePublicFlightDraft.mockReturnValue(new Promise((resolve) => { resolveDraft = resolve; }));
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  await waitFor(() => expect(resolveDraft).toBeDefined());
  act(() => testStore.dispatch({ type: "test/switchAccount", payload: { _id: "user-2" } }));
  await act(async () => resolveDraft({ data: { _id: "flight-draft-1" } }));
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("validates criteria before searching for a flight", async () => {
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  expect(apiSearchPublicFlights).not.toHaveBeenCalled();
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  await waitFor(() => expect(apiSearchPublicFlights).toHaveBeenCalledWith(expect.objectContaining({ origin: "SFO", destination: "LHR", departureDate: "2030-06-01" })));
});

test("guest visa selections remain untouched when booking requires sign-in", async () => {
  const cart = { items: [{ type: "VISA", productId: "visa-1" }], criteria: { travelersCount: 1 } };
  sessionStorage.setItem("travel.guest-cart", JSON.stringify(cart));
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart"))).toEqual(cart);
  expect(apiCreatePublicFlightDraft).not.toHaveBeenCalled();
});

test("sends the selected offer and passenger count to the direct draft endpoint", async () => {
  mockCurrentUser = { _id: "user-1" };
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreatePublicFlightDraft.mockResolvedValue({ data: { _id: "new-draft" } });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  await waitFor(() => expect(apiCreatePublicFlightDraft).toHaveBeenCalledWith({ offerId: "offer-1", expected: { route: { origin: "SFO", destination: "LHR" }, pricing: offer.pricing, passengers: { adults: 1, children: 0, infants: 0, total: 1 } } }));
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("does not reuse or replace a saved draft when selecting a flight", async () => {
  mockCurrentUser = { _id: "user-1" };
  sessionStorage.setItem("travel.extra-cart.user-1", "existing-draft");
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreatePublicFlightDraft.mockResolvedValue({ data: { _id: "new-draft", pricing: { version: 2, currency: "USD", total: 420, lines: [] } } });
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/booking/draft/new-draft/details"));
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("existing-draft");
  expect(apiGetDraftBookingById).not.toHaveBeenCalled();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("opening flights does not restore or modify a legacy cart", () => {
  mockCurrentUser = { _id: "user-1" };
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  expect(apiGetDraftBookingById).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("draft-1");
});

test("switching account does not expose a previous owner's stored draft", () => {
  mockCurrentUser = { _id: "user-1" };
  sessionStorage.setItem("travel.extra-cart.user-1.pending", "draft-1");
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  act(() => testStore.dispatch({ type: "test/switchAccount", payload: { _id: "user-2" } }));
  expect(sessionStorage.getItem("travel.extra-cart.user-1.pending")).toBe("draft-1");
  expect(sessionStorage.getItem("travel.extra-cart.user-2")).toBeNull();
  expect(apiGetDraftBookingById).not.toHaveBeenCalled();
});

test("provider failure does not navigate or overwrite saved draft state", async () => {
  mockCurrentUser = { _id: "user-1" };
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreatePublicFlightDraft.mockRejectedValue(new Error("Offer expired"));
  render(<MemoryRouter><PublicFlightsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  enterRequiredCriteria();
  fireEvent.click(screen.getByRole("button", { name: "Search flights" }));
  fireEvent.click(await screen.findByRole("button", { name: "Book flight" }));
  expect(await screen.findByText("Offer expired")).toBeInTheDocument();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("draft-1");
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
