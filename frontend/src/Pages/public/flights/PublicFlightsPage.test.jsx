import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicFlightsPage from "./PublicFlightsPage";
import {
  apiCreatePublicFlightDraft,
  apiSearchPublicFlights,
} from "../../../services/api/public/flightApi";

const mockNavigate = jest.fn();

jest.mock("react-i18next", () => ({
  ...jest.requireActual("react-i18next"),
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock("../../../services/api/public/flightApi", () => ({
  apiCreatePublicFlightDraft: jest.fn(),
  apiSearchPublicFlights: jest.fn(),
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
});

test("searches flights and keeps the existing offer booking flow", async () => {
  apiSearchPublicFlights.mockResolvedValue({ data: [offer] });
  apiCreatePublicFlightDraft.mockResolvedValue({ data: { _id: "draft-1" } });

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

  fireEvent.change(screen.getByRole("textbox", { name: "origin" }), {
    target: { value: "sfo" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "destination" }), {
    target: { value: "lhr" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "departureDate" }), {
    target: { value: "2030-06-01" },
  });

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

  fireEvent.click(await screen.findByRole("button", { name: "Select flight" }));
  await waitFor(() =>
    expect(apiCreatePublicFlightDraft).toHaveBeenCalledWith(
      expect.objectContaining({ offerId: "offer-1" }),
    ),
  );
  expect(mockNavigate).toHaveBeenCalledWith("/booking/draft/draft-1/details");
});
