import mongoose from "mongoose";

export const getMigrationArgumentValue = (args, name) => {
  const prefix = `--${name}=`;
  return args.find((argument) => argument.startsWith(prefix))?.slice(prefix.length) || "";
};

const parseDate = (value, name) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`--${name} must be a valid date`);
  return date;
};

export const parseFinancialEvidenceScope = (args = []) => {
  const ids = getMigrationArgumentValue(args, "ids")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  ids.forEach((id) => {
    if (!mongoose.isValidObjectId(id)) throw new TypeError(`Invalid transaction id: ${id}`);
  });
  const dateFrom = parseDate(getMigrationArgumentValue(args, "date-from"), "date-from");
  const dateTo = parseDate(getMigrationArgumentValue(args, "date-to"), "date-to");
  if (dateFrom && dateTo && dateFrom >= dateTo) {
    throw new RangeError("--date-from must be earlier than --date-to");
  }
  return { ids, dateFrom, dateTo };
};

export const parseFinancialEvidenceBatchSize = (args = []) => {
  const value = Number(getMigrationArgumentValue(args, "batch-size") || 200);
  if (!Number.isInteger(value) || value <= 0 || value > 1000) {
    throw new RangeError("--batch-size must be an integer between 1 and 1000");
  }
  return value;
};

export const buildFinancialEvidenceTransactionFilter = ({ afterId, scope }) => {
  const filter = {};
  if (afterId) filter._id = { $gt: afterId };
  if (scope.ids.length) filter._id = { ...(filter._id || {}), $in: scope.ids };
  if (scope.dateFrom || scope.dateTo) {
    filter.createdAt = {};
    if (scope.dateFrom) filter.createdAt.$gte = scope.dateFrom;
    if (scope.dateTo) filter.createdAt.$lt = scope.dateTo;
  }
  return filter;
};
