export const INVENTORY_TYPE_OPTIONS = [
  { value: "roomType", labelAr: "نوع غرفة", labelEn: "Room Type" },
  { value: "tripDeparture", labelAr: "مغادرة رحلة", labelEn: "Trip Departure" },
  { value: "transport", labelAr: "وسيلة نقل", labelEn: "Transport" },
  { value: "vehicleRental", labelAr: "تأجير نقل", labelEn: "Vehicle Rental" },
  { value: "extraService", labelAr: "خدمة إضافية", labelEn: "Extra Service" },
  { value: "visa", labelAr: "تأشيرة", labelEn: "Visa" },
];

const isTripDeparture = (state) => state?.inventoryType === "tripDeparture";
const isPeriodInventory = (state) => !isTripDeparture(state);
const nextDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return undefined;
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + 1);
  return date.toISOString().slice(0, 10);
};

const mapOptions = (items = []) => items.map((item) => ({
  value: item.value || item._id,
  labelAr: item.labelAr || item.nameAr || item.titleAr || item.name?.ar || item.name || item._id,
  labelEn: item.labelEn || item.nameEn || item.titleEn || item.name?.en || item.name || item._id,
  date: item.date,
  total: item.total,
}));

export const inventoryFormConfig = ({
  roomTypes = [],
  tripDepartures = [],
  transports = [],
  vehicleRentals = [],
  extraServices = [],
  visas = [],
} = {}) => {
  const productsByType = {
    roomType: roomTypes,
    tripDeparture: tripDepartures,
    transport: transports,
    vehicleRental: vehicleRentals,
    extraService: extraServices,
    visa: visas,
  };
  const optionsByType = Object.fromEntries(
    Object.entries(productsByType).map(([type, items]) => [type, mapOptions(items)]),
  );

  return {
    commonFields: [
      {
        name: "inventoryType",
        labelAr: "نوع المخزون",
        labelEn: "Inventory Type",
        type: "select",
        col: 6,
        required: true,
        order: 1,
        defaultValue: "roomType",
        options: INVENTORY_TYPE_OPTIONS,
        onValueChange: ({ previous, next }) => ({
          ...next,
          itemId: "",
          date: "",
          total: next.inventoryType === "tripDeparture"
            ? ""
            : previous?.inventoryType === "tripDeparture"
              ? 1
              : next.total,
        }),
      },
      {
        name: "itemId",
        labelAr: "المنتج أو المغادرة",
        labelEn: "Product or Departure",
        type: "select",
        col: 6,
        required: true,
        order: 2,
        dependsOn: "inventoryType",
        options: (formState) => optionsByType[formState?.inventoryType || "roomType"],
        onValueChange: ({ value, next }) => {
          if (!isTripDeparture(next)) return next;
          const departure = optionsByType.tripDeparture.find(
            (option) => String(option.value) === String(value),
          );
          return {
            ...next,
            date: departure?.date || "",
            total: departure?.total ?? "",
          };
        },
      },
      { name: "startDate", labelAr: "تاريخ البداية", labelEn: "Start Date", type: "date", col: 6, required: true, order: 3, visibleWhen: isPeriodInventory },
      { name: "endDate", labelAr: "تاريخ النهاية", labelEn: "End Date", type: "date", col: 6, required: true, order: 3, min: (state) => nextDay(state?.startDate), visibleWhen: isPeriodInventory },
      {
        name: "date",
        labelAr: "تاريخ المغادرة",
        labelEn: "Departure Date",
        type: "computed",
        col: 6,
        order: 3,
        visibleWhen: isTripDeparture,
        compute: (state) => state.date || "-",
      },
      { name: "total", labelAr: "الإجمالي", labelEn: "Total", type: "number", col: 6, required: true, min: 1, defaultValue: 1, order: 4, visibleWhen: isPeriodInventory },
      {
        name: "total",
        labelAr: "السعة من موعد الرحلة",
        labelEn: "Departure Capacity",
        type: "computed",
        col: 6,
        order: 4,
        visibleWhen: isTripDeparture,
        compute: (state) => state.total ?? "-",
      },
      { name: "blocked", labelAr: "الموقوف", labelEn: "Blocked", type: "number", col: 6, min: 0, defaultValue: 0, order: 5 },
      { name: "notes", labelAr: "ملاحظات", labelEn: "Notes", type: "textarea", rows: 2, col: 12, order: 6 },
      { name: "isActive", labelAr: "نشط", labelEn: "Active", type: "checkbox", col: 12, defaultValue: true, order: 7, visibleWhen: isPeriodInventory },
    ],
  };
};
