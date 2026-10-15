import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import OfficialLetterContentEditor, {
  addTableColumn,
  createLetterBlock,
  LETTER_LIMITS,
  removeTableColumn,
  sanitizeOfficialLetterContentBlocks,
} from "./OfficialLetterContentEditor";

test("creates only the five backend-supported structured block types", () => {
  expect(["paragraph", "heading", "list", "table", "spacer"].map(createLetterBlock).map((block) => block.type))
    .toEqual(["paragraph", "heading", "list", "table", "spacer"]);
  expect(createLetterBlock("html")).toBeUndefined();
});

test("table column changes keep every row structurally synchronized", () => {
  const table = { ...createLetterBlock("table"), rows: [["a"], ["b"]] };
  const expanded = addTableColumn(table);
  expect(expanded.columns).toHaveLength(2);
  expect(expanded.rows).toEqual([["a", { runs: [{ text: "" }] }], ["b", { runs: [{ text: "" }] }]]);
  const reduced = removeTableColumn(expanded, 0);
  expect(reduced.columns).toHaveLength(1);
  expect(reduced.rows).toEqual([[{ runs: [{ text: "" }] }], [{ runs: [{ text: "" }] }]]);
});

test("table column UX limit is enforced", () => {
  const table = { ...createLetterBlock("table"), columns: Array.from({ length: LETTER_LIMITS.columns }, (_, index) => ({ key: `c${index}`, title: "" })), rows: [Array(LETTER_LIMITS.columns).fill("")] };
  expect(addTableColumn(table)).toBe(table);
});

test("empty optional editor blocks are omitted before saving", () => {
  const result = sanitizeOfficialLetterContentBlocks([
    createLetterBlock("paragraph"),
    createLetterBlock("heading"),
    createLetterBlock("list"),
    createLetterBlock("table"),
    { type: "paragraph", runs: [{ text: "محتوى فعلي" }], alignment: "start" },
  ]);
  expect(result).toEqual([
    { type: "paragraph", runs: [{ text: "محتوى فعلي" }], alignment: "start" },
  ]);
});

test("document direction follows letter language independently of Arabic application UI", () => {
  const onChange = jest.fn();
  const { rerender } = render(<MemoryRouter><OfficialLetterContentEditor blocks={[createLetterBlock("paragraph")]} onChange={onChange} disabled={false} isArabic documentLanguage="en" /></MemoryRouter>);
  expect(screen.getByLabelText("محرر محتوى الخطاب").getAttribute("dir")).toBe("ltr");
  rerender(<MemoryRouter><OfficialLetterContentEditor blocks={[createLetterBlock("paragraph")]} onChange={onChange} disabled={false} isArabic={false} documentLanguage="ar" /></MemoryRouter>);
  expect(screen.getByLabelText("Letter content editor").getAttribute("dir")).toBe("rtl");
});

test("start, center and end alignment are reflected by the editor using document direction", () => {
  const onChange = jest.fn();
  const block = { ...createLetterBlock("paragraph"), alignment: "end" };
  const { rerender } = render(<MemoryRouter><OfficialLetterContentEditor blocks={[block]} onChange={onChange} disabled={false} isArabic={false} documentLanguage="en" /></MemoryRouter>);
  expect(screen.getByRole("textbox").style.textAlign).toBe("right");
  rerender(<MemoryRouter><OfficialLetterContentEditor blocks={[{ ...block, alignment: "center" }]} onChange={onChange} disabled={false} isArabic={false} documentLanguage="ar" /></MemoryRouter>);
  expect(screen.getByRole("textbox").style.textAlign).toBe("center");
  rerender(<MemoryRouter><OfficialLetterContentEditor blocks={[block]} onChange={onChange} disabled={false} isArabic={false} documentLanguage="ar" /></MemoryRouter>);
  expect(screen.getByRole("textbox").style.textAlign).toBe("left");
});

test("paragraph text is persisted as domain runs and a spacer can be added", () => {
  const onChange = jest.fn();
  render(<MemoryRouter><OfficialLetterContentEditor blocks={[createLetterBlock("paragraph")]} onChange={onChange} disabled={false} isArabic={false} documentLanguage="en" /></MemoryRouter>);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "<b>plain text</b>" } });
  expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ runs: [{ text: "<b>plain text</b>" }] })]);
  fireEvent.click(screen.getByRole("button", { name: /Spacer/i }));
  expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ type: "spacer" })]));
  expect(screen.getByRole("textbox").value).toBe("");
});
