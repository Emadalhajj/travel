import { CURRENCY_OPTIONS, DEFAULT_CURRENCY } from "../../../../constants/currencies";
import { createPricingPolicyFields } from "../shared/pricingPolicyFields";

export const RENTAL_TYPE_OPTIONS = [
  { value: "hourly", labelAr: "بالساعة", labelEn: "Hourly" },
  { value: "daily", labelAr: "باليوم", labelEn: "Daily" },
  { value: "monthly", labelAr: "بالشهر", labelEn: "Monthly" },
  { value: "yearly", labelAr: "بالسنة", labelEn: "Yearly" },
  { value: "trip", labelAr: "بالرحلة", labelEn: "Per Trip" },
];

export const vehicleRentalFormConfig = (transports = []) => ({
  commonFields: [
    {
      name: "transport",
      labelAr: "وسيلة النقل",
      labelEn: "Transport Vehicle",
      type: "select",
      col: 6,
      required: true,
      order: 4,
      options: transports.map((item) => ({
        value: item._id,
        labelAr: `${item.nameAr} - ${item.capacity || 0} راكب`,
        labelEn: `${item.nameEn} - ${item.capacity || 0} seats`,
      })),
    },
    {
      name: "nameAr",
      labelAr: "اسم عرض التأجير بالعربية",
      labelEn: "Rental Name Arabic",
      type: "text",
      col: 6,
      required: true,
      order: 1,
    },
    {
      name: "nameEn",
      labelAr: "اسم عرض التأجير بالإنجليزية",
      labelEn: "Rental Name English",
      type: "text",
      col: 6,
      required: true,
      order: 2,
    },
    {
      name: "rentalType",
      labelAr: "نوع التأجير",
      labelEn: "Rental Type",
      type: "select",
      col: 6,
      required: true,
      defaultValue: "daily",
      order: 3,
      options: RENTAL_TYPE_OPTIONS,
    },
    {
      name: "pricing.basePrice",
      labelAr: "السعر الأساسي",
      labelEn: "Base Price",
      type: "number",
      col: 6,
      required: true,
      order: 4,
    },
    {
      name: "pricing.currency",
      labelAr: "العملة",
      labelEn: "Currency",
      type: "select",
      col: 6,
      defaultValue: DEFAULT_CURRENCY,
      order: 5,
      options: CURRENCY_OPTIONS,
    },
    ...createPricingPolicyFields({ order: 6 }),
    {
      name: "isActive",
      labelAr: "نشط",
      labelEn: "Active",
      type: "checkbox",
      col: 4,
      defaultValue: true,
      order: 7,
    },
  ],
});
