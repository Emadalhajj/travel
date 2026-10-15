export const BANK_TRANSFER_REVIEW_TARGET_BUSINESS_HOURS = 6;
export const BANK_TRANSFER_MAX_UNRESOLVED_HOURS = 24;

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const isBusinessHour = (date) => {
  const local = new Date(date.getTime() + RIYADH_OFFSET_MS);
  const day = local.getUTCDay();
  return day !== 5 && day !== 6;
};

export const addRiyadhBusinessHours = (value, hours) => {
  const cursor = new Date(value);
  if (Number.isNaN(cursor.getTime())) return null;
  let remainingMs = Number(hours) * 60 * 60 * 1000;
  while (remainingMs > 0) {
    const step = Math.min(remainingMs, 60 * 60 * 1000);
    if (isBusinessHour(cursor)) remainingMs -= step;
    cursor.setTime(cursor.getTime() + step);
  }
  return cursor;
};

export const deriveBankTransferSla = ({ submittedAt, resolvedAt = null, now = new Date() }) => {
  const submitted = submittedAt ? new Date(submittedAt) : null;
  if (!submitted || Number.isNaN(submitted.getTime())) return null;
  const targetAt = addRiyadhBusinessHours(submitted, BANK_TRANSFER_REVIEW_TARGET_BUSINESS_HOURS);
  const escalationAt = new Date(submitted.getTime() + BANK_TRANSFER_MAX_UNRESOLVED_HOURS * 3600000);
  const unresolved = !resolvedAt;
  return {
    submittedAt: submitted,
    reviewTargetAt: targetAt,
    unresolvedEscalationAt: escalationAt,
    operationalEscalation: unresolved && now >= targetAt,
    requiresAdminEscalation: unresolved && now >= escalationAt,
  };
};
