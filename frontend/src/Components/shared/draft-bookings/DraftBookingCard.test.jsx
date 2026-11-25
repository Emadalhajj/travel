import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import DraftBookingCard from "./DraftBookingCard";

test("renders the lightweight draft list contract without requiring travelers", () => {
  render(
    <MemoryRouter>
      <DraftBookingCard
        draft={{
          _id: "draft-1",
          status: "draft",
          currentStep: "payment",
          customer: { name: "Customer" },
          program: { nameEn: "Program" },
          travelersCount: 3,
          createdAt: new Date(2026, 7, 26, 0, 0, 0).toISOString(),
        }}
        isArabic={false}
        t={(_key, fallback) => fallback}
        onView={() => {}}
      />
    </MemoryRouter>,
  );

  expect(screen.getByText("Customer")).toBeTruthy();
  expect(screen.getByText("Program")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.getByText(/00:00:00/)).toBeTruthy();
});

test("shows the selected service type instead of the custom Umrah program name", () => {
  render(
    <MemoryRouter>
      <DraftBookingCard
        draft={{
          _id: "draft-extra-service",
          status: "draft",
          currentStep: "review",
          bookingContext: "SERVICE",
          serviceType: "EXTRA_SERVICE",
          customer: { name: "Customer" },
          program: { nameEn: "Custom Umrah Package" },
        }}
        isArabic={false}
        t={(_key, fallback) => fallback}
        onView={() => {}}
      />
    </MemoryRouter>,
  );

  expect(screen.getByText("Extra service")).toBeTruthy();
  expect(screen.queryByText("Custom Umrah Package")).toBeNull();
});

test("shows the Arabic service type for standalone service drafts", () => {
  render(
    <MemoryRouter>
      <DraftBookingCard
        draft={{ bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE" }}
        isArabic
        t={(_key, fallback) => fallback}
      />
    </MemoryRouter>,
  );

  expect(screen.getByText("الخدمة الإضافية")).toBeTruthy();
});
