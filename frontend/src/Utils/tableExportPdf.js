import { exportTablePDF as exportWithPdfMake } from "./tableExportCore";

export const exportTablePDF = async (options) => {
  const [{ default: pdfMake }, { default: pdfFonts }] = await Promise.all([
    import("pdfmake-rtl"),
    import("pdfmake-rtl/build/vfs_fonts"),
  ]);
  pdfMake.vfs = pdfFonts?.pdfMake?.vfs || pdfFonts?.vfs || {};
  return exportWithPdfMake(options, pdfMake);
};
