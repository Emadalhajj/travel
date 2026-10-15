import { fireEvent, render, screen } from "@testing-library/react";

import InlineRichTextEditor, {
  applyInlineFormat,
  getInlineSelectionFormat,
  normalizeRichTextRuns,
  replaceRichText,
  richTextPlainText,
} from "./InlineRichTextEditor";

test("legacy text normalizes to a default run", () => {
  expect(normalizeRichTextRuns("Example text")).toEqual([{ text: "Example text" }]);
});

test("formatting a selection splits and preserves surrounding runs", () => {
  expect(applyInlineFormat([{ text: "Hello world" }], 6, 11, { bold: true, color: "#FF0000" })).toEqual([
    { text: "Hello " },
    { text: "world", bold: true, color: "#FF0000" },
  ]);
});

test("text replacement preserves unaffected formatted suffix", () => {
  const next = replaceRichText([{ text: "Hi " }, { text: "world", italic: true }], "Hello world");
  expect(richTextPlainText(next)).toBe("Hello world");
  expect(next.at(-1)).toEqual({ text: "world", italic: true });
});

test("toolbar applies bounded formatting without HTML rendering", () => {
  const onChange = jest.fn();
  render(<InlineRichTextEditor value={{ runs: [{ text: "Select me" }] }} onChange={onChange} maxLength={100} isArabic={false} />);
  const textarea = screen.getByRole("textbox");
  textarea.setSelectionRange(0, 6);
  fireEvent.click(screen.getByRole("button", { name: "Bold" }));
  expect(onChange).toHaveBeenCalledWith({ runs: [{ text: "Select", bold: true }, { text: " me" }] });
  expect(screen.queryByText("<b>")).toBeNull();
});

test("inline boolean formatting toggles off and reports active selection", () => {
  const bold = applyInlineFormat([{ text: "Selected", bold: true }], 0, 8, { bold: false });
  expect(bold).toEqual([{ text: "Selected" }]);
  expect(getInlineSelectionFormat([{ text: "Selected", italic: true }], 0, 8)).toEqual({ italic: true });
});
