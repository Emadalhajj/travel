import { fireEvent, render, screen } from "@testing-library/react";
import { PolicyAcceptance } from "./PublicBookingPaymentPage";

test("policy acceptance uses bilingual collapsible sections while keeping acceptance visible", () => {
  const onChange = jest.fn();
  render(
    <PolicyAcceptance
      checked={false}
      onChange={onChange}
      isArabic={false}
      contract={{
        componentCancellationPolicies: [{
          sourceType: "TRIP_DEPARTURE",
          sourceId: "departure-1",
          labelEn: "Trip",
          policy: {
            policyCode: "TRIP_STANDARD",
            version: "2026-01",
            serviceType: "TRIP",
            windows: [{ minimumHoursBefore: 72, refundType: "PERCENTAGE", refundValue: 100 }],
          },
        }],
        legalDocuments: {
          terms: { titleEn: "Terms & Conditions", contentEn: "Terms text" },
          privacy: { titleEn: "Privacy Policy", contentEn: "Privacy text" },
        },
      }}
    />,
  );
  const checkbox = screen.getByRole("checkbox");
  expect(checkbox.checked).toBe(false);
  const cancellationToggle = screen.getByRole("button", { name: "Cancellation & Refund Policy" });
  expect(cancellationToggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(cancellationToggle);
  expect(cancellationToggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("72+ hours: 100% refund")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Terms & Conditions" }));
  expect(screen.getByText("Terms text")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Privacy Policy" }));
  expect(screen.getByText("Privacy text")).not.toBeNull();
  fireEvent.click(checkbox);
  expect(onChange).toHaveBeenCalledWith(true);
});

test("policy accordion renders Arabic legal titles and RTL-safe content", () => {
  render(<PolicyAcceptance checked={false} onChange={() => {}} isArabic contract={{
    componentCancellationPolicies: [],
    legalDocuments: {
      terms: { titleAr: "الشروط والأحكام", contentAr: "نص الشروط" },
      privacy: { titleAr: "سياسة الخصوصية", contentAr: "نص الخصوصية" },
    },
  }} />);
  fireEvent.click(screen.getByRole("button", { name: "الشروط والأحكام" }));
  expect(screen.getByText("نص الشروط")).not.toBeNull();
  expect(screen.getByRole("checkbox")).not.toBeNull();
});
