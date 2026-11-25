import { fireEvent, render, screen } from "@testing-library/react";
import UniversalCard from "./UniversalCard";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "ar" } }),
}));

jest.mock("../buttons/ActionButton", () => ({ action, onClick }) => (
  <button type="button" onClick={onClick}>{action}</button>
));
jest.mock("../../shared/common/StatusBadge", () => () => null);

test("show more expands card description without triggering card navigation", () => {
  const onNavigate = jest.fn();
  const longDescription = "وصف الفندق التفصيلي ".repeat(30);
  jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
  jest.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(120);

  render(
    <UniversalCard
      title="فندق الاختبار"
      subtitle={longDescription}
      clickable
      onNavigate={onNavigate}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "عرض المزيد" }));

  expect(onNavigate).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "إخفاء" })).toBeTruthy();

  fireEvent.click(screen.getByRole("link"));
  expect(onNavigate).toHaveBeenCalledTimes(1);

  jest.restoreAllMocks();
});

test("keeps card actions isolated from navigation and supports keyboard activation", () => {
  const onNavigate = jest.fn();
  const onEdit = jest.fn();

  render(
    <UniversalCard
      title="فندق الاختبار"
      clickable
      onNavigate={onNavigate}
      onEdit={onEdit}
      meta={[{ key: "city", label: "مكة" }]}
      badges={[{ key: "type", label: "فاخر" }]}
    />,
  );

  const card = screen.getByRole("link", { name: /فندق الاختبار/ });
  expect(card.textContent).toContain("فندق الاختبار");

  fireEvent.click(screen.getByRole("button", { name: "edit" }));
  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(onNavigate).not.toHaveBeenCalled();

  fireEvent.keyDown(card, { key: "Enter" });
  expect(onNavigate).toHaveBeenCalledTimes(1);
});
