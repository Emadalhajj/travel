import { render, screen } from "@testing-library/react";
import CurrencyAmounts, { formatCurrencyAmountsText } from "./CurrencyAmounts";
import FinancialDataQualityNotice from "./FinancialDataQualityNotice";

test("renders each currency independently and never turns null into zero SAR", () => {
  const { rerender } = render(
    <CurrencyAmounts values={[
      { currency: "USD", amount: 100 },
      { currency: "SAR", amount: 250 },
    ]} />,
  );
  expect(screen.getByText("250")).not.toBeNull();
  expect(screen.getByText("SAR")).not.toBeNull();
  expect(screen.getByText("100")).not.toBeNull();
  expect(screen.getByText("USD")).not.toBeNull();
  expect(formatCurrencyAmountsText([{ currency: "AED", amount: 12.5 }])).toBe("12.5 AED");

  rerender(<CurrencyAmounts values={null} />);
  expect(screen.getByText("—")).not.toBeNull();
  expect(screen.queryByText("0 SAR")).toBeNull();
});

test("historical incompleteness is visible without hiding confirmed figures", () => {
  render(
    <FinancialDataQualityNotice
      isArabic={false}
      dataQuality={{
        complete: false,
        manualReviewCount: 2,
        invalidEvidenceCount: 1,
        unknownPeriodEvidenceCount: 1,
      }}
    />,
  );
  expect(screen.getByText(/historical completeness is incomplete/i)).not.toBeNull();
  expect(screen.getByText(/manual-review cases: 2/i)).not.toBeNull();
  expect(screen.getByText(/unknown historical periods: 1/i)).not.toBeNull();
});
