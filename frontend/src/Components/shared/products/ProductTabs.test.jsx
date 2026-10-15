import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import ProductTabs from "./ProductTabs";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

jest.mock("./ProductCategoryPanel", () => () => <div>Products</div>);

const renderTabs = (mode) => render(
  <ProductTabs startDate="2030-01-01" endDate="2030-01-02" mode={mode} />,
);

test("customer modes do not expose direct Transport resource selection", () => {
  renderTabs("custom");
  expect(screen.queryByRole("tab", { name: "Internal Transport" })).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Vehicle Rental" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Trips" })).toBeInTheDocument();
});

test("admin operational builder retains the Transport resource tab", () => {
  renderTabs("admin");
  expect(screen.getByRole("tab", { name: "Internal Transport" })).toBeInTheDocument();
});
