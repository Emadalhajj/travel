import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicServicesPage from "./PublicServicesPage";

const mockLanguage = { current: "ar" };
const mockNavigate = jest.fn();

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

const renderPage = (language) => {
  mockLanguage.current = language;
  return render(
    <MemoryRouter>
      <PublicServicesPage />
    </MemoryRouter>,
  );
};

beforeEach(() => mockNavigate.mockReset());

test("keeps the Arabic Trips label and service ordering", () => {
  renderPage("ar");

  expect(
    screen.getByRole("heading", { name: "الرحلات الاخرى" }),
  ).toBeInTheDocument();
  expect(
    screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent),
  ).toEqual([
    "الرحلات الجوية",
    "الرحلات الاخرى",
    "الفنادق",
    "التأشيرات",
    "الزيارات",
    "خدمات إضافية",
  ]);
});

test("labels Trips correctly in English while keeping Flights distinct", () => {
  renderPage("en");

  expect(screen.getByRole("heading", { name: "Trips" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Flights" })).toBeInTheDocument();
  const tripsCard = screen.getByRole("link", { name: /right trips/i });
  expect(
    within(tripsCard).getByRole("heading", { name: "Trips" }),
  ).toBeInTheDocument();
  expect(
    within(tripsCard).queryByRole("heading", { name: "Flights" }),
  ).not.toBeInTheDocument();
  expect(
    screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent),
  ).toEqual([
    "Flights",
    "Trips",
    "Hotels / Accommodation",
    "Visas",
    "Ziyarats",
    "Extras",
  ]);
});

test("preserves navigation paths and renders the existing service cards", () => {
  renderPage("en");

  const flightsCard = screen.getByRole("link", { name: /right flights/i });
  const tripsCard = screen.getByRole("link", { name: /right trips/i });

  expect(screen.getAllByRole("link")).toHaveLength(6);
  expect(
    screen.queryByRole("heading", { name: "Transport" }),
  ).not.toBeInTheDocument();
  expect(
    within(flightsCard).getByRole("heading", { name: "Flights" }),
  ).toBeInTheDocument();
  expect(
    within(tripsCard).getByRole("heading", { name: "Trips" }),
  ).toBeInTheDocument();

  fireEvent.click(tripsCard);
  expect(mockNavigate).toHaveBeenLastCalledWith("/services/trips");

  fireEvent.click(flightsCard);
  expect(mockNavigate).toHaveBeenLastCalledWith("/services/flights");
});
