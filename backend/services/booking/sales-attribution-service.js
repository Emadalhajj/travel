import { USER_ROLES } from "../../constants/auth/roles.js";
import {
  SALES_ATTRIBUTION_VERSION,
  SALES_CHANNELS,
} from "../../constants/booking/sales-attribution.js";
import { COMMERCIAL_ACCOUNT_TYPES } from "../../constants/payments/credit-eligibility-constants.js";

const displayNameFor = (user = {}) => [user.firstName, user.lastName]
  .map((value) => String(value || "").trim())
  .filter(Boolean)
  .join(" ") || String(user.username || user.email || "").trim();

// This accepts only the authenticated actor supplied by a protected controller.
// It deliberately has no payload inputs, so a customer cannot claim an agent or channel.
export const buildSalesAttributionSnapshot = ({ actor = null, bookingOwnerUserId = null, now = new Date() } = {}) => {
  if (!actor?._id || !bookingOwnerUserId) return null;

  const isAdmin = [USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN].includes(actor.role);
  const isAgent = actor.commercialProfile?.accountType === COMMERCIAL_ACCOUNT_TYPES.AGENT;
  const channel = isAdmin
    ? SALES_CHANNELS.ADMIN
    : isAgent
      ? SALES_CHANNELS.AGENT
      : SALES_CHANNELS.WEBSITE;

  return {
    version: SALES_ATTRIBUTION_VERSION,
    channel,
    salesAgent: channel === SALES_CHANNELS.AGENT ? {
      userId: actor._id,
      displayName: displayNameFor(actor),
      email: String(actor.email || "").trim().toLowerCase(),
    } : null,
    bookingOwnerUserId,
    recordCreatorUserId: actor._id,
    capturedAt: now,
  };
};
