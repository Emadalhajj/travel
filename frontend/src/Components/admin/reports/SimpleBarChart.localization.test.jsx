import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import SimpleBarChart from "./SimpleBarChart";

let mockLanguage = "ar";
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage } }),
}));

test("renders chart summaries and accessible names in Arabic and English", () => {
  const { rerender } = render(
    <SimpleBarChart variant="donut" data={[{ label: "مؤكد", value: 2 }]} />,
  );
  expect(screen.getByText("الإجمالي")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "مخطط دائري" })).toBeInTheDocument();

  mockLanguage = "en";
  rerender(<SimpleBarChart variant="donut" data={[{ label: "Confirmed", value: 2 }]} />);
  expect(screen.getByText("Total")).toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Donut chart" })).toBeInTheDocument();
});
