import { fireEvent, render, screen } from "@testing-library/react";
import { PolicyAcceptance } from "./PublicBookingPaymentPage";

test("policy acceptance is explicit, initially unchecked, and shows applicable versions", () => {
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
          terms: { textEn: "Terms text" },
          privacy: { textEn: "Privacy text" },
        },
      }}
    />,
  );
  const checkbox = screen.getByRole("checkbox");
  expect(checkbox.checked).toBe(false);
  expect(screen.getByText("72+ hours: 100% refund")).not.toBeNull();
  expect(screen.getByText("Terms text")).not.toBeNull();
  expect(screen.getByText("Privacy text")).not.toBeNull();
  fireEvent.click(checkbox);
  expect(onChange).toHaveBeenCalledWith(true);
});

