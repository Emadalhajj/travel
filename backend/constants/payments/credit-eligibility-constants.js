export const COMMERCIAL_ACCOUNT_TYPES = Object.freeze({
  CUSTOMER: "CUSTOMER",
  AGENT: "AGENT",
});

export const COMMERCIAL_ACCOUNT_TYPE_VALUES = Object.freeze(
  Object.values(COMMERCIAL_ACCOUNT_TYPES),
);

export const AGENT_APPROVAL_STATUSES = Object.freeze({
  NOT_APPLICABLE: "NOT_APPLICABLE",
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  SUSPENDED: "SUSPENDED",
});

export const AGENT_APPROVAL_STATUS_VALUES = Object.freeze(
  Object.values(AGENT_APPROVAL_STATUSES),
);

export const CREDIT_SECTION_GRANT_MODES = Object.freeze({
  INHERIT: "INHERIT",
  CUSTOM: "CUSTOM",
  DENY: "DENY",
});

// Explicitly model an uncapped grant.  A missing amount, Infinity, or a
// sentinel amount must never be interpreted as unlimited credit.
export const CREDIT_LIMIT_MODES = Object.freeze({
  LIMITED: "LIMITED",
  UNLIMITED: "UNLIMITED",
});

export const CREDIT_LIMIT_MODE_VALUES = Object.freeze(
  Object.values(CREDIT_LIMIT_MODES),
);

export const CREDIT_SECTION_GRANT_MODE_VALUES = Object.freeze(
  Object.values(CREDIT_SECTION_GRANT_MODES),
);
