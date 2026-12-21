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

test("renders icon-only view and map actions together", () => {
  render(
    <UniversalCard
      title="فندق الاختبار"
      onView={jest.fn()}
      onEdit={jest.fn()}
      showViewLabel={false}
      mapUrl="https://www.google.com/maps/search/?api=1&query=21.4,39.8"
      mapLabel="عرض على الخريطة"
    />,
  );

  expect(screen.getByRole("button", { name: "view" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "عرض على الخريطة" }).textContent).toContain("عرض على الخريطة");
});

test("renders metadata in two-column detail tiles when requested", () => {
  const { container } = render(
    <UniversalCard
      title="غرفة رباعية"
      metaStyle="tiles"
      meta={[
        { key: "hotel", label: "الفندق: الصقور" },
        { key: "type", label: "نوع السرير: رباعي" },
        { key: "size", label: "المساحة: 234 م²" },
        { key: "capacity", label: "السعة: البالغون 4 | الأطفال 1" },
      ]}
    />,
  );

  const metadata = container.querySelector(".grid.grid-cols-2");
  expect(metadata).toBeTruthy();
  expect(metadata.children).toHaveLength(4);
  expect(metadata.textContent).toContain("نوع السرير: رباعي");
  expect(metadata.textContent).not.toContain("نوع الغرفة: غرفة رباعية");
});
