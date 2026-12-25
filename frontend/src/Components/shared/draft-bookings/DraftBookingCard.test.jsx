import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import DraftBookingCard from "./DraftBookingCard";
import DraftBookingSummaryCard, { DraftPriceChangeNotice } from "./DraftBookingSummaryCard";

test("review and payment share backend line items, discounts, VAT and total", () => {
  const draftBooking = { hotel: { roomTypeNameEn: "Deluxe" }, data: { selectedProducts: [{ productId: "extra-1", nameEn: "Transfer" }] }, pricing: { version: 2, currency: "SAR", subtotal: 500, adminDiscountAmount: 50, couponDiscountAmount: 20, taxAmount: 64.5, total: 494.5, lines: [{ sourceType: "ROOM_TYPE", sourceId: "room-1", unitPrice: 300, quantity: 1, subtotal: 300, currency: "SAR", tax: { enabled: true, rate: 15 }, breakdown: { type: "ACCOMMODATION_NIGHTLY", nightlyRates: [{ date: "2030-10-02", rate: 100 }, { date: "2030-10-03", rate: 200 }] } }, { sourceType: "EXTRA_SERVICE", sourceId: "extra-1", unitPrice: 100, quantity: 2, subtotal: 200, currency: "SAR", chargeType: "PER_TRAVELER", tax: { enabled: true, rate: 15 } }] } };
  render(<><DraftBookingSummaryCard title="Review" draftBooking={draftBooking} pricing={draftBooking.pricing} isArabic={false} /><DraftBookingSummaryCard title="Payment" draftBooking={draftBooking} pricing={draftBooking.pricing} isArabic={false} /></>);
  const summaries = screen.getAllByTestId("booking-pricing-summary");
  expect(summaries[0].textContent).toEqual(summaries[1].textContent);
  for (const summary of summaries) {
    expect(within(summary).getByText("Deluxe")).toBeTruthy();
    expect(within(summary).getByText("Transfer")).toBeTruthy();
    expect(within(summary).getByText(/Quantity: 2/)).toBeTruthy();
    expect(within(summary).getByText(/per person/)).toBeTruthy();
    expect(within(summary).getByText(/2030-10-03/)).toBeTruthy();
    expect(within(summary).getByText("VAT 15%")).toBeTruthy();
    expect(within(summary).getByText("Product and admin discount")).toBeTruthy();
    expect(within(summary).getByText("Coupon discount")).toBeTruthy();
    expect(summary.textContent).toContain("494.50");
  }
});

test("a price line is not attributed to a different saved product", () => {
  const draftBooking = { data: { selectedProducts: [{ productId: "saved", nameEn: "Saved product" }] } };
  const pricing = { version: 2, currency: "SAR", total: 100, lines: [{ sourceType: "EXTRA_SERVICE", sourceId: "other", unitPrice: 100, subtotal: 100, quantity: 1, currency: "SAR" }] };
  render(<DraftBookingSummaryCard title="Review" draftBooking={draftBooking} pricing={pricing} isArabic={false} />);
  expect(screen.queryByText("Saved product")).toBeNull();
  expect(screen.getByText(/Unit price:.*100/)).toBeTruthy();
});

test("shows changed service amounts and requires explicit acceptance", () => {
  const accept = jest.fn();
  render(<DraftPriceChangeNotice isArabic={false} onAccept={accept} onEdit={() => {}} consent={{ pricingFingerprint: "current", previousPricing: { total: 100, currency: "SAR", lines: [{ sourceType: "ROOM_TYPE", sourceId: "room-1", total: 100 }] } }} pricing={{ total: 150, currency: "SAR", lines: [{ sourceType: "ROOM_TYPE", sourceId: "room-1", total: 150 }] }} />);
  expect(screen.getByText(/ROOM_TYPE \(room-1\): 100 → 150 \(50 SAR\)/)).toBeTruthy();
  expect(screen.getByText(/Previous total: 100 SAR/)).toBeTruthy();
  expect(screen.getByText(/New total: 150 SAR/)).toBeTruthy();
  expect(accept).not.toHaveBeenCalled();
  screen.getByRole("button", { name: "Accept the new price" }).click();
  expect(accept).toHaveBeenCalledTimes(1);
});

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
