import { PAYMENT_CONFIGURATION_TYPES } from "../../constants/payments/payment-configuration-types.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import { PAYMENT_SECTION_CODES } from "../../constants/payments/payment-section-codes.js";
import AppError from "../../utils/AppError.js";

export const isPaymentMethodAllowedForSection = ({
  sectionCode,
  paymentMethodCode,
}) =>
  sectionCode !== PAYMENT_SECTION_CODES.VISA_BOOKING ||
  paymentMethodCode === PAYMENT_METHOD_CODES.BANK_TRANSFER;

export const isPaymentConfigurationAllowedForSection = (configuration = {}) =>
  isPaymentMethodAllowedForSection(configuration) &&
  (configuration.sectionCode !== PAYMENT_SECTION_CODES.VISA_BOOKING ||
    configuration.configurationType === PAYMENT_CONFIGURATION_TYPES.BANK_ACCOUNT);

export const assertPaymentMethodAllowedForSection = ({
  sectionCode,
  paymentMethodCode,
  configurationType,
  requireConfigurationType = false,
}) => {
  const allowed = requireConfigurationType
    ? isPaymentConfigurationAllowedForSection({
        sectionCode,
        paymentMethodCode,
        configurationType,
      })
    : isPaymentMethodAllowedForSection({ sectionCode, paymentMethodCode });

  if (!allowed) {
    throw new AppError(
      "PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING",
      400,
      "paymentMethodCode",
    );
  }
};

