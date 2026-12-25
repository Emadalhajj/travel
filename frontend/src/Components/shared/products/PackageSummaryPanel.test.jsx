import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import PackageSummaryPanel from "./PackageSummaryPanel";

const mockLanguage = { current: "en" };

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("lucide-react", () => ({
  Save: function Save() {
    return <svg data-testid="icon-save" />;
  },
  ArrowLeft: function ArrowLeft() {
    return <svg data-testid="icon-left" />;
  },
  ArrowRight: function ArrowRight() {
    return <svg data-testid="icon-right" />;
  },
  CheckCircle: function CheckCircle() {
    return <svg data-testid="icon-check" />;
  },
}));

jest.mock("../../common/buttons/ActionButton", () => () => (
  <button type="button">Remove</button>
));

jest.mock(
  "../buttons/PublicButton",
  () =>
    ({ children, icon: Icon, onClick, disabled }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {Icon && <Icon />}
        {children}
      </button>
    ),
);

const selectedItems = [
  {
    _id: "product-1",
    productId: "product-1",
    category: "extraServices",
    categoryLabel: "Extras",
    nameEn: "Airport assistance",
    nameAr: "مساعدة المطار",
    priceAtTime: 20,
    currency: "SAR",
  },
];

const renderPanel = (language, mode, onAction = jest.fn()) => {
  mockLanguage.current = language;
  render(
    <PackageSummaryPanel
      mode={mode}
      selectedItems={selectedItems}
      totals={{
        itemsReferenceTotal: 20,
        totalBeforeDiscount: 20,
        discountValue: 0,
        finalPrice: 20,
        currency: "SAR",
      }}
      onAction={onAction}
    />,
  );
  return onAction;
};

beforeEach(() => {
  jest.clearAllMocks();
});

test("custom mode uses a left arrow for Arabic RTL forward action", () => {
  renderPanel("ar", "custom");

  expect(
    screen.getByRole("button", { name: /متابعة إلى المراجعة/ }),
  ).toBeInTheDocument();
  expect(screen.getByTestId("icon-left")).toBeInTheDocument();
  expect(screen.queryByTestId("icon-right")).not.toBeInTheDocument();
});

test("custom mode uses a right arrow for English LTR forward action", () => {
  renderPanel("en", "custom");

  expect(
    screen.getByRole("button", { name: /Continue to Review/ }),
  ).toBeInTheDocument();
  expect(screen.getByTestId("icon-right")).toBeInTheDocument();
  expect(screen.queryByTestId("icon-left")).not.toBeInTheDocument();
});

test("admin mode keeps its save icon, label, and action callback", () => {
  const actionCallback = jest.fn();
  renderPanel("en", "admin", actionCallback);
  const saveButton = screen.getByRole("button", { name: /Save Package/ });

  expect(screen.getByTestId("icon-save")).toBeInTheDocument();
  expect(screen.getByText("Selected Services Total")).toBeInTheDocument();
  expect(screen.getByText("Selling Price Before Discount")).toBeInTheDocument();
  fireEvent.click(saveButton);
  expect(actionCallback).toHaveBeenCalledTimes(1);
});

test("admin refund weights are displayed from the server preview, not editable inputs", () => {
  mockLanguage.current = "en";
  render(
    <PackageSummaryPanel
      mode="admin"
      selectedItems={selectedItems}
      pricingPreview={{
        items: [{
          productId: "product-1",
          category: "extraServices",
          priceAtTime: 50,
          quantity: 2,
          currency: "SAR",
          refundAllocationWeight: 100,
        }],
        summary: {
          currency: "SAR",
          itemsReferenceTotal: 100,
          totalBeforeDiscount: 50,
          discountValue: 0,
          taxValue: 0,
          finalPrice: 50,
        },
      }}
      totals={{
        currency: "SAR",
        itemsReferenceTotal: 100,
        totalBeforeDiscount: 50,
        discountValue: 0,
        finalPrice: 50,
      }}
    />,
  );

  expect(screen.getByText(/Refund allocation weight/)).toBeInTheDocument();
  expect(screen.getByText((content, element) =>
    element.tagName === "STRONG" && element.textContent === "100.00%",
  )).toBeInTheDocument();
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  expect(screen.getByText(/Service Total/)).toBeInTheDocument();
});
