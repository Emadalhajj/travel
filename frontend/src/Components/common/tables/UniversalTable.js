export default function UniversalTable({
  columns = [],
  data = [],
  emptyMessage = "No data",
  lang = "ar",

  getRowKey = (row, index) => row?._id || row?.id || index,

  className = "",
}) {
  const visibleColumns = columns.filter((column) => !column.hidden);
  const isArabic = lang === "ar";
  const tableLabel = isArabic ? "جدول البيانات" : "Data table";

  const getValue = (row, accessor) => {
    if (!accessor) {
      return null;
    }
// تعمل على استرجاع القيمة حسب اللغة 
    const resolvedAccessor = Array.isArray(accessor)
      ? lang === "ar"
        ? accessor[0]
        : accessor[1]
      : accessor;

    if (typeof resolvedAccessor !== "string") {
      return null;
    }

    return resolvedAccessor
      .split(".")
      .reduce((value, key) => value?.[key], row);
  };

  return (
    <div
      role="region"
      aria-label={tableLabel}
      tabIndex={0}
      dir={isArabic ? "rtl" : "ltr"}
      className={[
        "w-full max-w-full overflow-x-auto overscroll-x-contain",

        "rounded-app border border-line bg-surface shadow-app",

        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2",

        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <table className="w-full min-w-max border-collapse text-sm leading-body text-content">
        <caption className="sr-only">{tableLabel}</caption>

        <thead className="border-b border-line bg-surface-muted">
          <tr>
            {visibleColumns.map((column, index) => (
              <th
                key={column.key || column.accessor || index}
                scope="col"
                style={{
                  width: column.width,
                }}
                className={[
                  "px-app-4 py-app-3",

                  "text-sm font-semibold leading-body text-content",

                  "whitespace-nowrap",

                  column.align === "start"
                    ? "text-start"
                    : column.align === "end"
                      ? "text-end"
                      : "text-center",
                ].join(" ")}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>

        <tbody className="divide-y divide-line bg-surface">
          {!data.length ? (
            <tr>
              <td
                colSpan={Math.max(visibleColumns.length, 1)}
                className="px-app-4 py-app-8 text-center text-sm text-content-muted"
              >
                <div role="status" aria-live="polite" className="mx-auto max-w-md">
                  {emptyMessage}
                </div>
              </td>
            </tr>
          ) : (
            data.map((row, rowIndex) => (
              <tr
                key={getRowKey(row, rowIndex)}
                className="transition-colors duration-fast motion-reduce:transition-none hover:bg-primary-soft/35 focus-within:bg-primary-soft/35"
              >
                {visibleColumns.map((column, columnIndex) => {
                  const value = column.render
                    ? column.render(row, rowIndex, lang)
                    : getValue(row, column.accessor);

                  return (
                    <td
                      key={column.key || column.accessor || columnIndex}
                      style={{
                        width: column.width,
                      }}
                      className={[
                        "px-app-4 py-app-3",

                        "align-middle",

                        "text-sm leading-body text-content-muted",

                        column.wrap
                          ? "whitespace-normal break-words"
                          : "whitespace-nowrap",

                        column.align === "start"
                          ? "text-start"
                          : column.align === "end"
                            ? "text-end"
                            : "text-center",
                      ].join(" ")}
                    >
                      {value === null || value === undefined || value === ""
                        ? "—"
                        : value}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
