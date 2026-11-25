/*
Payment availability is configured by active PaymentConfiguration records.
There is no hard-coded section exception: VISA_BOOKING follows the same
method, provider, account, currency and availability checks as every other
section.
*/
export const isPaymentMethodAllowedForSection = () => true;

export const isPaymentConfigurationAllowedForSection = () => true;

export const assertPaymentMethodAllowedForSection = () => undefined;
