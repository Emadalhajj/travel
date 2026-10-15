import { Form } from "react-bootstrap";

import ActionButton from "../common/buttons/ActionButton";
import InlineRichTextEditor, {
  richTextPlainText,
  toRichTextValue,
} from "./InlineRichTextEditor";

export const LETTER_LIMITS = Object.freeze({
  blocks: 100,
  tables: 20,
  columns: 12,
  rows: 200,
  cell: 2000,
});
export const createLetterBlock = (type) =>
  ({
    paragraph: { type, runs: [{ text: "" }], alignment: "start" },
    heading: { type, runs: [{ text: "" }], level: 2, alignment: "start" },
    list: {
      type,
      items: [toRichTextValue("")],
      ordered: false,
      alignment: "start",
    },
    table: {
      type,
      columns: [{ key: "column_1", title: "", alignment: "start" }],
      rows: [[toRichTextValue("")]],
    },
    spacer: { type, size: "medium" },
  })[type];

export const addTableColumn = (block) => {
  if (block.columns.length >= LETTER_LIMITS.columns) return block;
  return {
    ...block,
    columns: [
      ...block.columns,
      {
        key: `column_${block.columns.length + 1}`,
        title: "",
        alignment: "start",
      },
    ],
    rows: block.rows.map((row) => [...row, toRichTextValue("")]),
  };
};
export const removeTableColumn = (block, index) => ({
  ...block,
  columns: block.columns.filter((_, i) => i !== index),
  rows: block.rows.map((row) => row.filter((_, i) => i !== index)),
});

const hasText = (value) => richTextPlainText(value).trim().length > 0;

export const sanitizeOfficialLetterContentBlocks = (blocks = []) => blocks
  .map((block) => {
    if (block.type === "list") {
      return { ...block, items: (block.items || []).filter(hasText) };
    }
    return block;
  })
  .filter((block) => {
    if (block.type === "paragraph" || block.type === "heading") {
      return hasText(block.runs || block.text || "");
    }
    if (block.type === "list") return block.items.length > 0;
    if (block.type === "table") {
      const hasHeader = (block.columns || []).some((column) => String(column.title || "").trim());
      const hasCell = (block.rows || []).some((row) => row.some(hasText));
      return hasHeader || hasCell;
    }
    return block.type === "spacer";
  });

const Alignment = ({ value, onChange, disabled, isArabic }) => (
  <Form.Select
    value={value || "start"}
    onChange={(event) => onChange(event.target.value)}
    disabled={disabled}
    aria-label={isArabic ? "المحاذاة" : "Alignment"}
  >
    <option value="start">{isArabic ? "البداية" : "Start"}</option>
    <option value="center">{isArabic ? "وسط" : "Center"}</option>
    <option value="end">{isArabic ? "النهاية" : "End"}</option>
    <option value="justify">{isArabic ? "ضبط" : "Justify"}</option>
  </Form.Select>
);

export default function OfficialLetterContentEditor({
  blocks,
  onChange,
  disabled,
  isArabic,
  documentLanguage,
}) {
  const setBlock = (index, next) =>
    onChange(blocks.map((block, i) => (i === index ? next : block)));
  const addBlock = (type) => {
    if (
      blocks.length >= LETTER_LIMITS.blocks ||
      (type === "table" &&
        blocks.filter((b) => b.type === "table").length >= LETTER_LIMITS.tables)
    )
      return;
    onChange([...blocks, createLetterBlock(type)]);
  };
  const move = (index, offset) => {
    const target = index + offset;
    if (target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  return (
    <section
      aria-label={isArabic ? "محرر محتوى الخطاب" : "Letter content editor"}
      className="rounded-app border border-line bg-surface p-3 p-md-4"
      dir={documentLanguage === "ar" ? "rtl" : "ltr"}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h2 className="h5 mb-0">
          {isArabic ? "محتوى الخطاب" : "Letter content"}
        </h2>
        {!disabled && (
          <div
            className="d-flex flex-wrap gap-2"
            dir={isArabic ? "rtl" : "ltr"}
          >
            {["paragraph", "heading", "list", "table", "spacer"].map((type) => (
              <ActionButton
                key={type}
                action="add"
                size="sm"
                showLabel
                label={
                  {
                    paragraph: isArabic ? "فقرة" : "Paragraph",
                    heading: isArabic ? "عنوان" : "Heading",
                    list: isArabic ? "قائمة" : "List",
                    table: isArabic ? "جدول" : "Table",
                    spacer: isArabic ? "مسافة" : "Spacer",
                  }[type]
                }
                onClick={() => addBlock(type)}
              />
            ))}
          </div>
        )}
      </div>
      {!blocks.length && (
        <p className="text-content-muted text-center py-4">
          {isArabic ? "أضف أول كتلة محتوى" : "Add the first content block"}
        </p>
      )}
      <div className="d-flex flex-column gap-3">
        {blocks.map((block, index) => (
          <div
            key={`${block.type}-${index}`}
            className="border rounded p-3 bg-light"
          >
            <div
              className="d-flex justify-content-between align-items-center gap-2 mb-2"
              dir={isArabic ? "rtl" : "ltr"}
            >
              <strong>
                {index + 1}. {block.type}
              </strong>
              {!disabled && (
                <div className="d-flex gap-1">
                  <ActionButton
                    action="toggle"
                    expanded
                    size="sm"
                    tooltip={isArabic ? "تحريك لأعلى" : "Move up"}
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                  />
                  <ActionButton
                    action="toggle"
                    size="sm"
                    tooltip={isArabic ? "تحريك لأسفل" : "Move down"}
                    onClick={() => move(index, 1)}
                    disabled={index === blocks.length - 1}
                  />
                  <ActionButton
                    action="delete"
                    size="sm"
                    onClick={() =>
                      onChange(blocks.filter((_, i) => i !== index))
                    }
                  />
                </div>
              )}
            </div>
            {(block.type === "paragraph" || block.type === "heading") && (
              <div className="row g-2">
                <div className="col-md-9">
                  <InlineRichTextEditor
                    value={block.runs || block.text || ""}
                    rows={block.type === "paragraph" ? 4 : 2}
                    maxLength={block.type === "paragraph" ? 10000 : 500}
                    disabled={disabled}
                    isArabic={documentLanguage === "ar"}
                    alignment={block.alignment}
                    onChange={(value) => {
                      const { text: _text, ...rest } = block;
                      setBlock(index, { ...rest, runs: value.runs });
                    }}
                  />
                </div>
                <div className="col-md-3">
                  <Alignment
                    value={block.alignment}
                    disabled={disabled}
                    isArabic={isArabic}
                    onChange={(alignment) =>
                      setBlock(index, { ...block, alignment })
                    }
                  />
                  {block.type === "heading" && (
                    <Form.Select
                      className="mt-2"
                      value={block.level}
                      disabled={disabled}
                      onChange={(event) =>
                        setBlock(index, {
                          ...block,
                          level: Number(event.target.value),
                        })
                      }
                    >
                      <option value="1">H1</option>
                      <option value="2">H2</option>
                      <option value="3">H3</option>
                    </Form.Select>
                  )}
                </div>
              </div>
            )}
            {block.type === "list" && (
              <>
                <div className="d-flex gap-2 mb-2">
                  <Form.Check
                    type="switch"
                    checked={block.ordered}
                    disabled={disabled}
                    label={isArabic ? "مرقمة" : "Ordered"}
                    onChange={(event) =>
                      setBlock(index, {
                        ...block,
                        ordered: event.target.checked,
                      })
                    }
                  />
                  <Alignment
                    value={block.alignment}
                    disabled={disabled}
                    isArabic={isArabic}
                    onChange={(alignment) =>
                      setBlock(index, { ...block, alignment })
                    }
                  />
                </div>
                {block.items.map((item, itemIndex) => (
                  <div
                    key={itemIndex}
                    className="d-flex gap-2 mb-2 align-items-start"
                  >
                    <div className="flex-grow-1">
                      <InlineRichTextEditor
                        value={item}
                        maxLength={LETTER_LIMITS.cell}
                        disabled={disabled}
                        isArabic={documentLanguage === "ar"}
                        alignment={block.alignment}
                        onChange={(value) =>
                          setBlock(index, {
                            ...block,
                            items: block.items.map((current, i) =>
                              i === itemIndex ? value : current,
                            ),
                          })
                        }
                      />
                    </div>
                    {!disabled && (
                      <ActionButton
                        action="delete"
                        size="sm"
                        onClick={() =>
                          setBlock(index, {
                            ...block,
                            items: block.items.filter(
                              (_, i) => i !== itemIndex,
                            ),
                          })
                        }
                      />
                    )}
                  </div>
                ))}
                {!disabled && (
                  <ActionButton
                    action="add"
                    size="sm"
                    showLabel
                    label={isArabic ? "عنصر" : "Item"}
                    onClick={() =>
                      setBlock(index, {
                        ...block,
                        items: [...block.items, toRichTextValue("")],
                      })
                    }
                  />
                )}
              </>
            )}
            {block.type === "table" && (
              <div className="overflow-x-auto">
                <div
                  className="d-flex gap-2 mb-2"
                  dir={isArabic ? "rtl" : "ltr"}
                >
                  {!disabled && (
                    <>
                      <ActionButton
                        action="add"
                        size="sm"
                        showLabel
                        label={isArabic ? "عمود" : "Column"}
                        disabled={block.columns.length >= LETTER_LIMITS.columns}
                        onClick={() => setBlock(index, addTableColumn(block))}
                      />
                      <ActionButton
                        action="add"
                        size="sm"
                        showLabel
                        label={isArabic ? "صف" : "Row"}
                        disabled={block.rows.length >= LETTER_LIMITS.rows}
                        onClick={() =>
                          setBlock(index, {
                            ...block,
                            rows: [
                              ...block.rows,
                              block.columns.map(() => toRichTextValue("")),
                            ],
                          })
                        }
                      />
                    </>
                  )}
                </div>
                <table className="table table-bordered min-w-max">
                  <thead>
                    <tr>
                      {block.columns.map((column, columnIndex) => (
                        <th key={column.key}>
                          <Form.Control
                            value={column.title}
                            maxLength={LETTER_LIMITS.cell}
                            disabled={disabled}
                            onChange={(event) =>
                              setBlock(index, {
                                ...block,
                                columns: block.columns.map((value, i) =>
                                  i === columnIndex
                                    ? { ...value, title: event.target.value }
                                    : value,
                                ),
                              })
                            }
                          />
                          <Alignment
                            value={column.alignment}
                            disabled={disabled}
                            isArabic={isArabic}
                            onChange={(alignment) =>
                              setBlock(index, {
                                ...block,
                                columns: block.columns.map((value, i) =>
                                  i === columnIndex
                                    ? { ...value, alignment }
                                    : value,
                                ),
                              })
                            }
                          />
                          {!disabled && block.columns.length > 1 && (
                            <ActionButton
                              action="delete"
                              size="sm"
                              onClick={() =>
                                setBlock(
                                  index,
                                  removeTableColumn(block, columnIndex),
                                )
                              }
                            />
                          )}
                        </th>
                      ))}
                      {!disabled && <th>{isArabic ? "إجراء" : "Action"}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex}>
                            <InlineRichTextEditor
                              value={cell}
                              maxLength={LETTER_LIMITS.cell}
                              disabled={disabled}
                              isArabic={documentLanguage === "ar"}
                              alignment={block.columns[cellIndex]?.alignment}
                              onChange={(value) =>
                                setBlock(index, {
                                  ...block,
                                  rows: block.rows.map((currentRow, i) =>
                                    i === rowIndex
                                      ? currentRow.map((current, j) =>
                                          j === cellIndex ? value : current,
                                        )
                                      : currentRow,
                                  ),
                                })
                              }
                            />
                          </td>
                        ))}
                        {!disabled && (
                          <td>
                            <ActionButton
                              action="delete"
                              size="sm"
                              onClick={() =>
                                setBlock(index, {
                                  ...block,
                                  rows: block.rows.filter(
                                    (_, i) => i !== rowIndex,
                                  ),
                                })
                              }
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {block.type === "spacer" && (
              <Form.Select
                value={block.size}
                disabled={disabled}
                onChange={(event) =>
                  setBlock(index, { ...block, size: event.target.value })
                }
              >
                <option value="small">{isArabic ? "صغيرة" : "Small"}</option>
                <option value="medium">{isArabic ? "متوسطة" : "Medium"}</option>
                <option value="large">{isArabic ? "كبيرة" : "Large"}</option>
              </Form.Select>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
