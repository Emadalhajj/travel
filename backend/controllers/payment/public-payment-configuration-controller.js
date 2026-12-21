import asyncHandler from "../../middleware/asyncHandler.js";

import { getPublicPaymentConfigurationsService, getAvailablePaymentCurrenciesService } from "../../services/payment/public-payment-configuration-service.js";

export const getAvailablePaymentCurrencies = asyncHandler(async (req, res) => {
  const data = await getAvailablePaymentCurrenciesService({ draftId: req.query.draftId, userId: req.user?._id });
  res.status(200).json({ success: true, data });
});

export const getPublicPaymentConfigurations = asyncHandler(async (req, res) => {
  const { sectionCode, currency, amount } = req.query;

  const configurations = await getPublicPaymentConfigurationsService({
    sectionCode,

    currency,

    amount,
    userId: req.user?._id || null,
  });

  res.status(200).json({
    success: true,

    data: configurations,
  });
});

export const getEligiblePublicPaymentConfigurations = asyncHandler(async (req, res) => {
  const { sectionCode, currency, amount } = req.query;
  const configurations = await getPublicPaymentConfigurationsService({
    sectionCode,
    currency,
    amount,
    userId: req.user?._id,
  });
  res.status(200).json({ success: true, data: configurations });
});
