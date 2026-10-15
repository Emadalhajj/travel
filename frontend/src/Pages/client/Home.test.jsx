import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";

import Home from "./Home";

const mockLanguage = { current: "ar" };

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="current-location">{location.pathname}</output>;
}

const renderHome = (language = "ar") => {
  mockLanguage.current = language;
  return render(
    <MemoryRouter>
      <Home />
      <LocationDisplay />
    </MemoryRouter>,
  );
};

test("renders Arabic page heading, introduction, option titles, and calls to action", () => {
  renderHome("ar");

  expect(
    screen.getByRole("heading", { level: 1, name: "منصة حجز برامج العمرة" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      "اختر طريقة الحجز المناسبة لك، من البرامج الجاهزة أو تصميم برنامج مخصص أو حجز خدمة بشكل منفصل.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 2, name: "استعراض البرامج الجاهزة" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 2, name: "إنشاء برنامج مخصص" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 2, name: "حجز خدمة منفردة" }),
  ).toBeInTheDocument();
  expect(screen.getByText("عرض البرامج")).toBeInTheDocument();
  expect(screen.getByText("ابدأ التصميم")).toBeInTheDocument();
  expect(screen.getByText("استعراض الخدمات")).toBeInTheDocument();
});

test("renders the requested English heading, introduction, option titles, and calls to action", () => {
  renderHome("en");

  expect(
    screen.getByRole("heading", {
      level: 1,
      name: "Umrah Program Booking Platform",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      "Choose the booking option that suits you: a ready-made package, a custom package, or an individual service.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", {
      level: 2,
      name: "Browse Ready-Made Packages",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 2, name: "Build a Custom Package" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", {
      level: 2,
      name: "Book an Individual Service",
    }),
  ).toBeInTheDocument();
  expect(screen.getByText("Browse Programs")).toBeInTheDocument();
  expect(screen.getByText("Start Building")).toBeInTheDocument();
  expect(screen.getByText("Browse Services")).toBeInTheDocument();
});

test.each([
  ["Ready-Made Packages", "/programs"],
  ["Custom Package", "/custom-package-builder"],
  ["Individual Service", "/services"],
])("navigates the full %s card to its existing route", (cardName, route) => {
  renderHome("en");

  const card = screen.getByRole("link", { name: new RegExp(cardName, "i") });
  expect(card).toHaveAttribute("href", route);
  fireEvent.click(card);
  expect(screen.getByTestId("current-location")).toHaveTextContent(route);
});

test("keeps cards keyboard-operable with one page heading and no nested interactive controls", async () => {
  renderHome("en");

  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(3);

  const cards = screen.getAllByRole("link");
  expect(cards).toHaveLength(3);
  cards.forEach((card) => {
    expect(card).toHaveAttribute("href");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(within(card).queryByRole("link")).not.toBeInTheDocument();
  });

  await userEvent.tab();
  expect(cards[0]).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(screen.getByTestId("current-location")).toHaveTextContent("/programs");
});

test("renders navigation destinations without adding authentication behavior", () => {
  renderHome("en");

  expect(screen.getByRole("link", { name: /custom package/i })).toHaveAttribute(
    "href",
    "/custom-package-builder",
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/email|password/i)).not.toBeInTheDocument();
});
