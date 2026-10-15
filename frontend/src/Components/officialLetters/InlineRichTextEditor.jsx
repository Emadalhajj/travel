import { useRef, useState } from "react";
import { Form } from "react-bootstrap";

const DEFAULT_RUN = Object.freeze({ text: "" });
const FORMAT_KEYS = ["bold", "italic", "underline", "fontSize", "color"];

const cleanRun = (run) => {
  const next = { text: String(run?.text ?? "") };
  FORMAT_KEYS.forEach((key) => {
    if (run?.[key] !== undefined && run?.[key] !== false && run?.[key] !== "") next[key] = run[key];
  });
  return next;
};

const sameFormat = (left, right) => FORMAT_KEYS.every((key) => left?.[key] === right?.[key]);
const compactRuns = (runs) => {
  const compacted = [];
  runs.map(cleanRun).forEach((run) => {
    if (!run.text && runs.length > 1) return;
    const previous = compacted[compacted.length - 1];
    if (previous && sameFormat(previous, run)) previous.text += run.text;
    else compacted.push(run);
  });
  return compacted.length ? compacted : [{ ...DEFAULT_RUN }];
};

export const normalizeRichTextRuns = (value) => {
  if (typeof value === "string") return [{ text: value }];
  if (Array.isArray(value)) return compactRuns(value);
  if (Array.isArray(value?.runs)) return compactRuns(value.runs);
  return [{ ...DEFAULT_RUN }];
};

export const richTextPlainText = (value) => normalizeRichTextRuns(value).map((run) => run.text).join("");
export const toRichTextValue = (value) => ({ runs: normalizeRichTextRuns(value) });

const sliceRuns = (runs, from, to) => {
  let offset = 0;
  const result = [];
  for (const run of normalizeRichTextRuns(runs)) {
    const start = Math.max(from, offset);
    const end = Math.min(to, offset + run.text.length);
    if (start < end) result.push({ ...run, text: run.text.slice(start - offset, end - offset) });
    offset += run.text.length;
  }
  return result;
};

export const applyInlineFormat = (value, start, end, format) => {
  const runs = normalizeRichTextRuns(value);
  const length = richTextPlainText(runs).length;
  const safeStart = Math.max(0, Math.min(start, length));
  const safeEnd = Math.max(safeStart, Math.min(end, length));
  if (safeStart === safeEnd) return runs;
  const selected = sliceRuns(runs, safeStart, safeEnd).map((run) => cleanRun({ ...run, ...format }));
  return compactRuns([...sliceRuns(runs, 0, safeStart), ...selected, ...sliceRuns(runs, safeEnd, length)]);
};

export const getInlineSelectionFormat = (value, start, end) => {
  if (start === end) return {};
  const selected = sliceRuns(value, start, end);
  return FORMAT_KEYS.reduce((result, key) => {
    const values = selected.map((run) => run[key]);
    if (values.length && values.every((entry) => entry === values[0])) result[key] = values[0];
    return result;
  }, {});
};

export const replaceRichText = (value, nextText) => {
  const runs = normalizeRichTextRuns(value);
  const currentText = richTextPlainText(runs);
  if (currentText === nextText) return runs;
  let prefix = 0;
  while (prefix < currentText.length && prefix < nextText.length && currentText[prefix] === nextText[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < currentText.length - prefix && suffix < nextText.length - prefix
    && currentText[currentText.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]) suffix += 1;
  const inserted = nextText.slice(prefix, nextText.length - suffix);
  return compactRuns([
    ...sliceRuns(runs, 0, prefix),
    ...(inserted ? [{ text: inserted }] : []),
    ...sliceRuns(runs, currentText.length - suffix, currentText.length),
  ]);
};

const buttonClass = "btn btn-sm btn-outline-secondary fw-bold";

const textAlign = (alignment, isArabic) => ({
  start: isArabic ? "right" : "left",
  end: isArabic ? "left" : "right",
  center: "center",
  justify: "justify",
}[alignment] || (isArabic ? "right" : "left"));

export default function InlineRichTextEditor({ value, onChange, disabled, maxLength, rows = 2, isArabic, alignment = "start" }) {
  const textareaRef = useRef(null);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const runs = normalizeRichTextRuns(value);
  const plainText = richTextPlainText(runs);
  const apply = (format) => {
    const element = textareaRef.current;
    if (!element) return;
    const next = applyInlineFormat(runs, element.selectionStart, element.selectionEnd, format);
    onChange({ runs: next });
    element.focus();
  };
  const refreshSelection = () => {
    const element = textareaRef.current;
    if (element) setSelection({ start: element.selectionStart, end: element.selectionEnd });
  };
  const selectionFormat = getInlineSelectionFormat(runs, selection.start, selection.end);
  const toggle = (key) => apply({ [key]: selectionFormat[key] === true ? false : true });
  const toolbarButtonClass = (active, extra = "") => `${buttonClass} ${extra} ${active ? "active bg-secondary text-white" : ""}`.trim();
  return <div className="d-flex flex-column gap-2">
    {!disabled && <div className="d-flex flex-wrap gap-1 align-items-center" aria-label={isArabic ? "تنسيق النص المحدد" : "Format selected text"}>
      <button type="button" className={toolbarButtonClass(selectionFormat.bold)} aria-pressed={selectionFormat.bold === true} aria-label={isArabic ? "عريض" : "Bold"} onMouseDown={(event) => event.preventDefault()} onClick={() => toggle("bold")}>B</button>
      <button type="button" className={toolbarButtonClass(selectionFormat.italic, "fst-italic")} aria-pressed={selectionFormat.italic === true} aria-label={isArabic ? "مائل" : "Italic"} onMouseDown={(event) => event.preventDefault()} onClick={() => toggle("italic")}>I</button>
      <button type="button" className={toolbarButtonClass(selectionFormat.underline, "text-decoration-underline")} aria-pressed={selectionFormat.underline === true} aria-label={isArabic ? "تحته خط" : "Underline"} onMouseDown={(event) => event.preventDefault()} onClick={() => toggle("underline")}>U</button>
      <Form.Select className="w-auto" size="sm" aria-label={isArabic ? "حجم الخط" : "Font size"} defaultValue="" onChange={(event) => { if (event.target.value) apply({ fontSize: Number(event.target.value) }); event.target.value = ""; }}>
        <option value="">{isArabic ? "الحجم" : "Size"}</option>{[8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48].map((size) => <option key={size} value={size}>{size}</option>)}
      </Form.Select>
      <input type="color" className="form-control form-control-color form-control-sm" defaultValue="#111827" aria-label={isArabic ? "لون النص" : "Text color"} onChange={(event) => apply({ color: event.target.value.toUpperCase() })} />
      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => apply({ bold: false, italic: false, underline: false, fontSize: undefined, color: undefined })}>{isArabic ? "مسح التنسيق" : "Clear"}</button>
    </div>}
    <Form.Control ref={textareaRef} as="textarea" rows={rows} value={plainText} maxLength={maxLength} disabled={disabled} dir={isArabic ? "rtl" : "ltr"} style={{ textAlign: textAlign(alignment, isArabic) }} onSelect={refreshSelection} onKeyUp={refreshSelection} onClick={refreshSelection} onChange={(event) => onChange({ runs: replaceRichText(runs, event.target.value) })} />
    <div className="rounded border bg-white p-2" dir={isArabic ? "rtl" : "ltr"} style={{ textAlign: textAlign(alignment, isArabic) }} aria-label={isArabic ? "معاينة النص المنسق" : "Formatted text preview"}>
      {runs.map((run, index) => <span key={index} style={{ fontWeight: run.bold ? "bold" : undefined, fontStyle: run.italic ? "italic" : undefined, textDecoration: run.underline ? "underline" : undefined, fontSize: run.fontSize ? `${run.fontSize}px` : undefined, color: run.color }}>{run.text}</span>)}
    </div>
  </div>;
}
