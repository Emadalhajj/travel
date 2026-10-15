import fs from "node:fs";

export const findArabicPdfFont = () => [
  process.env.PDF_ARABIC_FONT_PATH,
  "C:/Windows/Fonts/arial.ttf",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
].find((fontPath) => fontPath && fs.existsSync(fontPath));

export const findArabicPdfFonts = () => {
  const regular = findArabicPdfFont();
  const candidates = {
    regular,
    bold: [process.env.PDF_ARABIC_BOLD_FONT_PATH, "C:/Windows/Fonts/arialbd.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"],
    italic: [process.env.PDF_ARABIC_ITALIC_FONT_PATH, "C:/Windows/Fonts/ariali.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf"],
    boldItalic: [process.env.PDF_ARABIC_BOLD_ITALIC_FONT_PATH, "C:/Windows/Fonts/arialbi.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-BoldOblique.ttf"],
  };
  return Object.fromEntries(Object.entries(candidates).map(([key, paths]) => [
    key,
    Array.isArray(paths) ? paths.find((fontPath) => fontPath && fs.existsSync(fontPath)) || regular : paths,
  ]));
};

export const dataUrlToImageBuffer = (value) => {
  const match = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value || "");
  return match ? Buffer.from(match[1], "base64") : null;
};
