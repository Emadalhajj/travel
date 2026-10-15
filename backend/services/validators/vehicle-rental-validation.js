import Joi from "joi";
import { SUPPORTED_CURRENCIES } from "../../constants/currencies.js";
import { productPricingPolicyValidation } from "./pricing/product-pricing-policy-validation.js";

const periodSchema = Joi.object({
  nameAr: Joi.string().trim().allow("", null),
  nameEn: Joi.string().trim().allow("", null),
  periodType: Joi.string().valid("seasonal", "holiday", "weekend", "custom").required(),
  days: Joi.array().items(Joi.string().valid(
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  )).default([]),
  startDate: Joi.date().allow(null),
  endDate: Joi.date().allow(null),
  price: Joi.number().min(0).required(),
  priority: Joi.number().integer().default(0),
  isActive: Joi.boolean().default(true),
});

const mutableFields = {
  transport: Joi.string().hex().length(24).required(),
  nameAr: Joi.string().trim().min(2).max(100).required(),
  nameEn: Joi.string().trim().min(2).max(100).required(),
  descriptionAr: Joi.string().trim().max(1000).allow("", null),
  descriptionEn: Joi.string().trim().max(1000).allow("", null),
  rentalType: Joi.string().valid("hourly", "daily", "monthly", "yearly", "trip").required(),
  pricing: Joi.object({
    basePrice: Joi.number().min(0).required(),
    currency: Joi.string().valid(...SUPPORTED_CURRENCIES).required(),
    pricingPeriods: Joi.array().items(periodSchema).default([]),
  }).required(),
  pricingPolicy: productPricingPolicyValidation.optional(),
  images: Joi.array().items(Joi.string().trim()).default([]),
  // VehicleRental availability is backed by unit Inventory; unlimited bypass
  // would make availability and the eventual Hold use different contracts.
  isAlwaysAvailable: Joi.boolean().valid(false).default(false),
  isActive: Joi.boolean().default(true),
};

export const createVehicleRentalSchema = Joi.object(mutableFields);
export const updateVehicleRentalSchema = Joi.object(mutableFields);
