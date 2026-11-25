import PDFDocument from "pdfkit";
import QRCode from "qrcode";

import {
  dataUrlToImageBuffer,
  findArabicPdfFonts,
} from "../../utils/pdf/pdf-document-primitives.js";
import {
  getOfficialLetterPlainText,
  getOfficialLetterRuns,
} from "./official-letter-rich-text.js";

export const OFFICIAL_LETTER_RENDER_MODES = Object.freeze({
  PREVIEW: "PREVIEW",
  FINAL: "FINAL",
});

const PAGE = Object.freeze({ left: 52, right: 52, top: 138, bottom: 104 });
const firstValue = (...values) =>
  values.find((value) => String(value || "").trim()) || "";
const resolveAlignment = (alignment, isArabic) =>
  ({
    start: isArabic ? "right" : "left",
    end: isArabic ? "left" : "right",
    center: "center",
    justify: "justify",
  })[alignment] || (isArabic ? "right" : "left");

export const buildOfficialLetterRenderView = ({
  letter,
  issuerIdentity = {},
  mode,
}) => {
  const isArabic = letter.language === "ar";
  const final = mode === OFFICIAL_LETTER_RENDER_MODES.FINAL;
  return {
    mode,
    language: letter.language,
    isArabic,
    direction: isArabic ? "rtl" : "ltr",
    watermark: final ? "" : isArabic ? "مسودة" : "DRAFT",
    letterNumber: final
      ? letter.letterNumber || letter.issuanceClaim?.reservedLetterNumber || ""
      : "",
    letterDate: letter.letterDate,
    recipient: letter.recipient || {},
    recipientFormatting: letter.recipientFormatting || {},
    subject: letter.subject || "",
    subjectFormatting: letter.subjectFormatting || {},
    signatoryName: letter.signatoryName || "",
    signatoryNameFormatting: letter.signatoryNameFormatting || {},
    signatoryTitle: letter.signatoryTitle || "",
    signatoryTitleFormatting: letter.signatoryTitleFormatting || {},
    contentBlocks: letter.contentBlocks || [],
    notes: letter.notes || "",
    issuer: {
      companyName: firstValue(
        isArabic ? issuerIdentity.companyNameAr : issuerIdentity.companyNameEn,
        isArabic ? issuerIdentity.companyNameEn : issuerIdentity.companyNameAr,
      ),
      address: firstValue(
        isArabic ? issuerIdentity.addressAr : issuerIdentity.addressEn,
        isArabic ? issuerIdentity.addressEn : issuerIdentity.addressAr,
      ),
      phone: issuerIdentity.phone || "",
      whatsapp: issuerIdentity.whatsapp || "",
      email: issuerIdentity.email || "",
      website: issuerIdentity.website || "",
      commercialRegistrationNumber:
        issuerIdentity.commercialRegistrationNumber || "",
      taxNumber: issuerIdentity.taxNumber || "",
      logo: issuerIdentity.showLogo
        ? dataUrlToImageBuffer(issuerIdentity.logoDataUrl)
        : null,
      stamp:
        final && letter.includeStamp !== false && issuerIdentity.showStamp
          ? dataUrlToImageBuffer(issuerIdentity.stampDataUrl)
          : null,
      signature:
        final &&
        letter.includeSignature !== false &&
        issuerIdentity.showSignature
          ? dataUrlToImageBuffer(issuerIdentity.signatureDataUrl)
          : null,
      qrValue:
        final && issuerIdentity.showQr ? issuerIdentity.qrValue || "" : "",
    },
  };
};

const ensureRoom = (doc, requiredHeight) => {
  if (doc.y + requiredHeight > doc.page.height - PAGE.bottom) doc.addPage();
};

const fontName = (run, view) => {
  const key =
    run.bold && run.italic
      ? "boldItalic"
      : run.bold
        ? "bold"
        : run.italic
          ? "italic"
          : "regular";
  if (
    (view.isArabic || /[\u0600-\u06ff]/u.test(String(run.text || ""))) &&
    view.fonts.regular
  ) {
    return view.fonts[key] || view.fonts.regular;
  }
  return {
    regular: "Helvetica",
    bold: "Helvetica-Bold",
    italic: "Helvetica-Oblique",
    boldItalic: "Helvetica-BoldOblique",
  }[key];
};

// PDFKit shapes Arabic glyphs correctly, but its line wrapper emits whitespace-
// separated tokens in logical LTR order. Keep this transformation at the PDF
// boundary so stored content remains natural Unicode and every field follows
// the same RTL policy.
export const prepareOfficialLetterPdfText = (value, isArabic) => {
  const text = String(value ?? "");
  if (!isArabic || !/[\u0600-\u06ff]/u.test(text)) return text;
  return text
    .split("\n")
    .map((line) =>
      line.trim().split(/\s+/u).filter(Boolean).reverse().join(" "),
    )
    .join("\n");
};

const prepareRuns = (runs, view) => {
  const prepared = runs.map((run, sourceIndex) => ({
    ...run,
    text: prepareOfficialLetterPdfText(run.text, view.isArabic),
    sourceIndex,
    leadingSpace: /^\s/u.test(run.text),
    trailingSpace: /\s$/u.test(run.text),
  }));
  const ordered = view.isArabic ? prepared.reverse() : prepared;
  return ordered.map((run, index) => {
    const next = ordered[index + 1];
    const separator = next && (view.isArabic
      ? next.trailingSpace || run.leadingSpace
      : run.trailingSpace || next.leadingSpace)
      ? (view.isArabic ? "\u00a0" : " ")
      : "";
    const { sourceIndex: _sourceIndex, leadingSpace: _leadingSpace, trailingSpace: _trailingSpace, ...clean } = run;
    return { ...clean, text: `${clean.text}${separator}` };
  });
};

const renderArabicRichText = (doc, runs, view, options = {}) => {
  const x = Number.isFinite(options.x)
    ? options.x
    : Number.isFinite(doc.x)
      ? doc.x
      : PAGE.left;
  const y = Number.isFinite(options.y)
    ? options.y
    : Number.isFinite(doc.y)
      ? doc.y
      : PAGE.top;
  const requestedWidth = Number(options.width);
  const width =
    Number.isFinite(requestedWidth) && requestedWidth > 0
      ? requestedWidth
      : doc.page.width - PAGE.right - x;
  const fontSize = Number(options.fontSize) || 11;
  const lineGap = options.lineGap ?? 3;
  const lineHeight = Math.max(
    fontSize,
    ...runs.map((run) => Number(run.fontSize) || 0),
  ) + lineGap;
  const tokens = [];
  runs.forEach((run) => {
    String(run.text || "")
      .split(/(\s+)/u)
      .filter(Boolean)
      .forEach((part) => {
        if (/\n/u.test(part)) {
          tokens.push({ newline: true });
        } else if (!/^\s+$/u.test(part)) {
          doc.font(fontName(run, view)).fontSize(run.fontSize || fontSize);
          tokens.push({
            run,
            text: part,
            width: Number(doc.widthOfString(part)) || 0,
            space: Number(doc.widthOfString(" ")) || fontSize * 0.25,
          });
        }
      });
  });
  const lines = [];
  let line = [];
  let used = 0;
  tokens.forEach((token) => {
    if (token.newline) {
      lines.push(line);
      line = [];
      used = 0;
      return;
    }
    const addition = token.width + (line.length ? token.space : 0);
    if (line.length && used + addition > width) {
      lines.push(line);
      line = [token];
      used = token.width;
    } else {
      line.push(token);
      used += addition;
    }
  });
  if (line.length || !lines.length) lines.push(line);

  lines.forEach((lineTokens, lineIndex) => {
    const totalWidth = lineTokens.reduce(
      (sum, token, index) => sum + token.width + (index ? token.space : 0),
      0,
    );
    const align = options.align || "right";
    const lineX =
      align === "center"
        ? x + (width - totalWidth) / 2
        : align === "left"
          ? x
          : x + width - totalWidth;
    let cursor = lineX + totalWidth;
    lineTokens.forEach((token, index) => {
      if (index) cursor -= token.space;
      cursor -= token.width;
      doc
        .font(fontName(token.run, view))
        .fontSize(token.run.fontSize || fontSize)
        .fillColor(token.run.color || options.color || "#111827")
        .text(token.text, cursor, y + lineIndex * lineHeight, {
          lineBreak: false,
        });
      if (token.run.underline === true) {
        const underlineY =
          y + lineIndex * lineHeight + (token.run.fontSize || fontSize) + 1;
        doc
          .moveTo(cursor, underlineY)
          .lineTo(cursor + token.width, underlineY)
          .lineWidth(0.6)
          .strokeColor(token.run.color || options.color || "#111827")
          .stroke();
      }
    });
  });
  doc.x = x;
  doc.y = y + lines.length * lineHeight + (options.paragraphGap || 0);
  return doc
    .font(fontName({}, view))
    .fontSize(fontSize)
    .fillColor("#111827");
};

const renderRichText = (doc, value, view, options = {}) => {
  const sourceRuns = getOfficialLetterRuns(value);
  if (view.isArabic)
    return renderArabicRichText(doc, sourceRuns, view, options);
  const runs = prepareRuns(sourceRuns, view);
  if (!runs.length) return doc;
  runs.forEach((run, index) => {
    const layoutOptions = index === 0 ? options : {};
    doc
      .font(fontName(run, view))
      .fontSize(run.fontSize || options.fontSize || 11)
      .fillColor(run.color || options.color || "#111827")
      .text(
        run.text,
        index === 0 ? options.x : undefined,
        index === 0 ? options.y : undefined,
        {
          ...layoutOptions,
          x: undefined,
          y: undefined,
          fontSize: undefined,
          color: undefined,
          underline: run.underline === true,
          continued: index < runs.length - 1,
        },
      );
  });
  return doc
    .font(fontName({}, view))
    .fontSize(options.fontSize || 11)
    .fillColor("#111827");
};

const renderParagraph = (doc, block, view) => {
  const align = resolveAlignment(block.alignment, view.isArabic);
  renderRichText(doc, block.runs?.length ? block.runs : block.text, view, {
    fontSize: 11,
    x: PAGE.left,
    width: doc.page.width - PAGE.left - PAGE.right,
    align,
    lineGap: 4,
    paragraphGap: 8,
  });
};

const renderHeading = (doc, block, view) => {
  ensureRoom(doc, 36);
  const sizes = { 1: 17, 2: 15, 3: 13 };
  renderRichText(doc, block.runs?.length ? block.runs : block.text, view, {
    fontSize: sizes[block.level] || 15,
    x: PAGE.left,
    width: doc.page.width - PAGE.left - PAGE.right,
    align: resolveAlignment(block.alignment, view.isArabic),
    paragraphGap: 8,
  });
};

const renderList = (doc, block, view) => {
  block.items.forEach((item, index) => {
    const marker = block.ordered ? `${index + 1}.` : "•";
    const itemRuns = getOfficialLetterRuns(item);
    const text = getOfficialLetterPlainText(itemRuns);
    // Keep the marker inside a textual run so PDFKit cannot wrap it onto a
    // line of its own. For RTL, append it to the last logical run: the shared
    // bidi preparation reverses both runs and words, placing it at the visual
    // right while retaining the item's inline formatting.
    const rendered = itemRuns.map((run) => ({ ...run }));
    if (view.isArabic) {
      const markerRun = rendered.length - 1;
      rendered[markerRun] = {
        ...rendered[markerRun],
        text: `${rendered[markerRun].text} ${marker}`,
      };
    } else {
      rendered[0] = {
        ...rendered[0],
        text: `${marker} ${rendered[0].text}`,
      };
    }
    const height = doc.heightOfString(text, {
      width: doc.page.width - PAGE.left - PAGE.right,
    });
    ensureRoom(doc, height + 5);
    renderRichText(doc, rendered, view, {
      fontSize: 11,
      x: PAGE.left,
      width: doc.page.width - PAGE.left - PAGE.right,
      align: resolveAlignment(block.alignment, view.isArabic),
      lineGap: 3,
      indent: view.isArabic ? 0 : 14,
    });
  });
  doc.moveDown(0.5);
};

const resolveTableWidths = (columns, availableWidth) => {
  const configured = columns.map((column) => Number(column.width) || 0);
  const configuredTotal = configured.reduce((sum, value) => sum + value, 0);
  if (configuredTotal > 0) {
    const remaining = Math.max(0, 100 - configuredTotal);
    const automaticCount = configured.filter((value) => !value).length;
    return configured.map(
      (value) =>
        availableWidth *
        ((value || remaining / Math.max(1, automaticCount)) / 100),
    );
  }
  return columns.map(() => availableWidth / columns.length);
};

const drawTableRow = ({ doc, values, columns, widths, header, view }) => {
  const padding = 4;
  const xStart = PAGE.left;
  const rowHeight = Math.max(
    22,
    ...values.map(
      (value, index) =>
        doc
          .fontSize(
            Math.max(
              header ? 9.5 : 9,
              ...getOfficialLetterRuns(value).map((run) => run.fontSize || 0),
            ),
          )
          .heightOfString(getOfficialLetterPlainText(value), {
            width: Math.max(8, widths[index] - padding * 2),
          }) +
        padding * 2,
    ),
  );
  ensureRoom(doc, rowHeight + (header ? 2 : 0));
  const rowY = doc.y;
  let x = xStart;
  values.forEach((value, index) => {
    doc
      .save()
      .rect(x, rowY, widths[index], rowHeight)
      .fillAndStroke(header ? "#e2e8f0" : "#ffffff", "#94a3b8")
      .restore();
    renderRichText(doc, value, view, {
      x: x + padding,
      y: rowY + padding,
      fontSize: header ? 9.5 : 9,
      width: Math.max(8, widths[index] - padding * 2),
      height: rowHeight - padding * 2,
      align: resolveAlignment(columns[index]?.alignment, view.isArabic),
      ellipsis: false,
    });
    x += widths[index];
  });
  doc.y = rowY + rowHeight;
};

const splitTextForHeight = ({ doc, value, width, maxHeight }) => {
  const text = getOfficialLetterPlainText(value);
  if (!text || doc.heightOfString(text, { width }) <= maxHeight)
    return [value, []];
  let low = 1;
  let high = text.length;
  let fit = 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (doc.heightOfString(text.slice(0, middle), { width }) <= maxHeight) {
      fit = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const whitespace = text.slice(0, fit).lastIndexOf(" ");
  const splitAt = whitespace > Math.floor(fit / 2) ? whitespace : fit;
  const slice = (from, to) => {
    let offset = 0;
    const sliced = [];
    getOfficialLetterRuns(value).forEach((run) => {
      const start = Math.max(from, offset);
      const end = Math.min(to, offset + run.text.length);
      if (start < end)
        sliced.push({
          ...run,
          text: run.text.slice(start - offset, end - offset),
        });
      offset += run.text.length;
    });
    return sliced;
  };
  return [slice(0, splitAt), slice(splitAt, text.length)];
};

const renderTable = (doc, block, view) => {
  ensureRoom(doc, 54);
  const columns = view.isArabic ? [...block.columns].reverse() : block.columns;
  const widths = resolveTableWidths(
    columns,
    doc.page.width - PAGE.left - PAGE.right,
  );
  const headerValues = columns.map((column) => column.title);
  drawTableRow({
    doc,
    values: headerValues,
    columns,
    widths,
    header: true,
    view,
  });
  for (const originalRow of block.rows) {
    let remaining = view.isArabic ? [...originalRow].reverse() : originalRow;
    do {
      const availableHeight = doc.page.height - PAGE.bottom - doc.y - 8;
      if (availableHeight < 28) {
        doc.addPage();
        drawTableRow({
          doc,
          values: headerValues,
          columns,
          widths,
          header: true,
          view,
        });
      }
      const maximumCellHeight = Math.max(
        14,
        doc.page.height - PAGE.bottom - doc.y - 8,
      );
      const parts = remaining.map((value, index) =>
        splitTextForHeight({
          doc,
          value,
          width: Math.max(8, widths[index] - 8),
          maxHeight: maximumCellHeight,
        }),
      );
      drawTableRow({
        doc,
        values: parts.map(([current]) => current),
        columns,
        widths,
        header: false,
        view,
      });
      remaining = parts.map(([, rest]) => rest);
      if (remaining.some((value) => getOfficialLetterPlainText(value))) {
        doc.addPage();
        drawTableRow({
          doc,
          values: headerValues,
          columns,
          widths,
          header: true,
          view,
        });
      }
    } while (remaining.some((value) => getOfficialLetterPlainText(value)));
  }
  doc.moveDown(0.8);
};

const renderContentBlocks = (doc, view) => {
  for (const block of view.contentBlocks) {
    if (block.type === "paragraph") renderParagraph(doc, block, view);
    else if (block.type === "heading") renderHeading(doc, block, view);
    else if (block.type === "list") renderList(doc, block, view);
    else if (block.type === "table") renderTable(doc, block, view);
    else if (block.type === "spacer") {
      const space = { small: 8, medium: 16, large: 28 }[block.size] || 16;
      ensureRoom(doc, space);
      doc.y += space;
    }
  }
};

const formatDate = (value, language) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Riyadh",
  })
    .formatToParts(new Date(value))
    .reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  // PDFKit visually reverses slash-delimited numeric groups in RTL text.
  return language === "ar"
    ? `${parts.year}/${parts.month}/${parts.day}`
    : `${parts.day}/${parts.month}/${parts.year}`;
};

const renderClosing = (doc, view) => {
  const hasClosing =
    view.issuer.companyName ||
    view.signatoryTitle ||
    view.signatoryName ||
    view.issuer.signature ||
    view.issuer.stamp;
  if (!hasClosing) return;
  const closingTopOnPage = doc.page.height - PAGE.bottom - 155;
  if (doc.y + 8 > closingTopOnPage) doc.addPage();
  const closingTop = doc.page.height - PAGE.bottom - 155;
  const textX = view.isArabic ? doc.page.width - PAGE.right - 230 : PAGE.left;
  const mediaX = textX;
  const closingLines = [
    { text: view.issuer.companyName, formatting: { bold: true } },
    { text: view.signatoryTitle, formatting: view.signatoryTitleFormatting },
    { text: view.signatoryName, formatting: view.signatoryNameFormatting },
  ].filter((line) => line.text);
  closingLines.forEach((line, index) => {
    const { alignment = "start", ...formatting } = line.formatting || {};
    renderRichText(doc, [{ text: line.text, ...formatting }], view, {
      x: textX,
      y: closingTop + index * 20,
      width: 230,
      align: resolveAlignment(alignment, view.isArabic),
      lineBreak: false,
      fontSize: index === 0 ? 11 : 10,
    });
  });
  const mediaTop = closingTop + Math.max(50, closingLines.length * 20 + 4);
  if (view.issuer.signature)
    doc.image(view.issuer.signature, mediaX, mediaTop, { fit: [132, 62] });
  if (view.issuer.stamp)
    doc.image(view.issuer.stamp, mediaX + 132, mediaTop - 4, {
      fit: [94, 70],
    });
  doc.x = PAGE.left;
  doc.y = Math.min(closingTop + 142, doc.page.height - PAGE.bottom);
};

const renderPageChrome = ({ doc, view, qrImage, pageIndex, pageCount }) => {
  const width = doc.page.width;
  const contentWidth = width - PAGE.left - PAGE.right;
  const flowX = doc.x;
  const flowY = doc.y;
  const flowMargins = { ...doc.page.margins };
  // Chrome uses absolute coordinates in the physical page footer. Temporarily
  // remove flow margins so PDFKit never treats that drawing as overflowing
  // body content and silently allocates a phantom page.
  doc.page.margins = { top: 0, right: 0, bottom: 0, left: 0 };
  doc.save();
  doc.fillColor("#0f172a");
  const logoWidth = 112;
  const logoX = view.isArabic ? PAGE.left : width - PAGE.right - logoWidth;
  if (view.issuer.logo)
    doc.image(view.issuer.logo, logoX, 22, { fit: [logoWidth, 66] });
  const headerTextX = view.isArabic ? width - PAGE.right - 310 : PAGE.left;
  const headerAlign = view.isArabic ? "right" : "left";
  doc
    .font(fontName({ bold: true }, view))
    .fontSize(14)
    .text(
      prepareOfficialLetterPdfText(view.issuer.companyName, view.isArabic),
      headerTextX,
      25,
      {
        width: 300,
        align: headerAlign,
        lineBreak: false,
      },
    );
  const numberLabel = view.isArabic ? " رقم الصادر " : "Letter No.";
  const dateLabel = view.isArabic ? "التاريخ" : "Date";
  const displayedNumber =
    view.letterNumber ||
    (view.isArabic ? "يصدر عند الاعتماد" : "Issued on approval");
  doc.font(fontName({}, view)).fontSize(9).fillColor("#334155");
  doc.text(
    prepareOfficialLetterPdfText(
      `${dateLabel}: ${formatDate(view.letterDate, view.language)}`,
      view.isArabic,
    ),
    headerTextX,
    51,
    { width: 300, align: headerAlign, lineBreak: false },
  );
  doc.text(
    prepareOfficialLetterPdfText(
      `${numberLabel}: ${displayedNumber}`,
      view.isArabic,
    ),
    headerTextX,
    69,
    { width: 300, align: headerAlign, lineBreak: false },
  );
  doc
    .moveTo(PAGE.left, 104)
    .lineTo(width - PAGE.right, 104)
    .lineWidth(0.6)
    .strokeColor("#94a3b8")
    .stroke();

  const footerTop = doc.page.height - 86;
  doc
    .moveTo(PAGE.left, footerTop)
    .lineTo(width - PAGE.right, footerTop)
    .strokeColor("#94a3b8")
    .stroke();
  const legal = [
    view.issuer.commercialRegistrationNumber &&
      `${view.isArabic ? "س.ت" : "CR"}: ${view.issuer.commercialRegistrationNumber}`,
    view.issuer.taxNumber &&
      `${view.isArabic ? "الرقم الضريبي" : "VAT"}: ${view.issuer.taxNumber}`,
  ]
    .filter(Boolean)
    .join(" | ");
  const contact = [
    view.issuer.address,
    view.issuer.phone,
    view.issuer.email,
    view.issuer.website,
  ]
    .filter(Boolean)
    .join(" | ");
  doc
    .font(fontName({ text: contact }, view))
    .fontSize(8)
    .fillColor("#334155")
    .text(
      prepareOfficialLetterPdfText(contact, view.isArabic),
      PAGE.left,
      footerTop + 8,
      {
        width: contentWidth - (qrImage ? 62 : 0),
        align: view.isArabic ? "right" : "left",
        lineBreak: false,
      },
    );
  doc
    .font(fontName({ text: legal }, view))
    .fontSize(7.5)
    .fillColor("#64748b")
    .text(prepareOfficialLetterPdfText(legal, view.isArabic), PAGE.left, footerTop + 24, {
      width: contentWidth - (qrImage ? 62 : 0),
      align: view.isArabic ? "right" : "left",
      lineBreak: false,
    });
  doc.text(`${pageIndex + 1} / ${pageCount}`, PAGE.left, doc.page.height - 25, {
    width: contentWidth,
    align: "center",
    lineBreak: false,
  });
  if (qrImage)
    doc.image(qrImage, width - PAGE.right - 48, footerTop + 5, {
      fit: [44, 44],
    });

  if (view.watermark) {
    doc.fillColor("#dc2626").opacity(0.13).fontSize(70);
    doc.rotate(-35, { origin: [width / 2, doc.page.height / 2] });
    doc.text(
      prepareOfficialLetterPdfText(view.watermark, view.isArabic),
      PAGE.left,
      doc.page.height / 2 - 45,
      { width: contentWidth, align: "center", lineBreak: false },
    );
  }
  doc.restore();
  doc.page.margins = flowMargins;
  doc.x = flowX;
  doc.y = flowY;
};

export const renderOfficialLetterPdf = async ({
  letter,
  issuerIdentity,
  mode,
}) => {
  if (!Object.values(OFFICIAL_LETTER_RENDER_MODES).includes(mode))
    throw new Error("Invalid Official Letter render mode");
  const view = buildOfficialLetterRenderView({ letter, issuerIdentity, mode });
  const doc = new PDFDocument({
    size: "A4",
    margins: PAGE,
    bufferPages: true,
    compress: false,
    info: {
      Title: view.subject.slice(0, 200),
      Author: view.issuer.companyName.slice(0, 120),
      Subject:
        view.mode === OFFICIAL_LETTER_RENDER_MODES.FINAL
          ? "Official Letter"
          : "Official Letter Draft Preview",
      CreationDate: new Date(),
    },
  });
  const chunks = [];
  const completed = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  view.fonts = findArabicPdfFonts();
  if (view.fonts.regular) doc.font(view.fonts.regular);

  const align = view.isArabic ? "right" : "left";
  const personIdentityFields = new Set(["title", "name", "position"]);
  const recipientFieldFormatting = (field) =>
    personIdentityFields.has(field)
      ? view.recipientFormatting.personIdentity ||
        view.recipientFormatting[field] ||
        {}
      : view.recipientFormatting[field] || {};
  const recipientRun = (field, value) => {
    if (!value) return null;
    const { alignment: _alignment, ...formatting } =
      recipientFieldFormatting(field);
    return { text: `${value} `, ...formatting };
  };
  const recipientAlignment = (fields) =>
    fields
      .map((field) => recipientFieldFormatting(field).alignment)
      .find(Boolean) || "start";
  const recipientLine = (fields) => ({
    runs: [
      ...fields
        .map((field) => recipientRun(field, view.recipient[field]))
        .filter(Boolean),
    ],
    alignment: recipientAlignment(fields),
  });
  const recipientLines = [
    (view.recipient.organization || view.recipient.organizationSuffix) &&
      recipientLine(["organization", "organizationSuffix"]),
    (view.recipient.title ||
      view.recipient.name ||
      view.recipient.position ||
      view.recipient.personSuffix) && {
      runs: [
        recipientRun(
          "title",
          [
            view.recipient.title,
            view.recipient.name,
            view.recipient.position,
          ]
            .filter(Boolean)
            .join(" "),
        ),
        recipientRun("personSuffix", view.recipient.personSuffix),
      ].filter(Boolean),
      alignment: recipientAlignment(["title", "name", "position"]),
    },
    view.recipient.attentionTo && {
      runs: [recipientRun("attentionTo", view.recipient.attentionTo)],
      alignment: "start",
    },
  ].filter(Boolean);
  doc.fontSize(11).fillColor("#111827");
  const metadataWidth = doc.page.width - PAGE.left - PAGE.right;
  recipientLines.forEach((line) =>
    renderRichText(doc, line.runs, view, {
      x: PAGE.left,
      width: metadataWidth,
      align: resolveAlignment(line.alignment, view.isArabic),
      paragraphGap: 3,
    }),
  );
  doc.moveDown(0.8);
  const { alignment: subjectAlignment = "start", ...subjectFormatting } =
    view.subjectFormatting || {};
  const subjectText = `${view.isArabic ? "الموضوع" : "Subject"}: ${view.subject}`;
  if (view.isArabic) {
    doc
      .font(view.fonts.regular)
      .fontSize(subjectFormatting.fontSize || 13)
      .fillColor(subjectFormatting.color || "#111827")
      .text(prepareOfficialLetterPdfText(subjectText, true), PAGE.left, doc.y, {
        width: metadataWidth,
        align: resolveAlignment(subjectAlignment, true),
        underline: subjectFormatting.underline !== false,
        paragraphGap: 12,
      });
    doc.font(fontName({}, view)).fillColor("#111827");
  } else {
    renderRichText(
      doc,
      [{ text: subjectText, underline: true, ...subjectFormatting }],
      view,
      {
        x: PAGE.left,
        width: metadataWidth,
        align: resolveAlignment(subjectAlignment, false),
        fontSize: 13,
        paragraphGap: 12,
      },
    );
  }
  renderContentBlocks(doc, view);
  if (view.notes) {
    ensureRoom(doc, 45);
    doc
      .moveDown(0.5)
      .fontSize(9)
      .fillColor("#475569")
      .text(
        prepareOfficialLetterPdfText(
          `${view.isArabic ? "ملاحظات" : "Notes"}: ${view.notes}`,
          view.isArabic,
        ),
        { align },
      );
  }
  renderClosing(doc, view);

  const qrImage = view.issuer.qrValue
    ? await QRCode.toBuffer(view.issuer.qrValue, {
        type: "png",
        errorCorrectionLevel: "M",
        margin: 1,
        width: 90,
      })
    : null;
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    renderPageChrome({
      doc,
      view,
      qrImage,
      pageIndex: index,
      pageCount: range.count,
    });
  }
  doc.end();
  return completed;
};
