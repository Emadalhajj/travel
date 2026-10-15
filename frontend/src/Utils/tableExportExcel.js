import { exportTableExcel as exportWithExcelDriver } from "./tableExportCore";

export const exportTableExcel = async (options) => {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  return exportWithExcelDriver(options, writeXlsxFile);
};
