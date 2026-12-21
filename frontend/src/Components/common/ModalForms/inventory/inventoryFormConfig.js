export const INVENTORY_TYPE_OPTIONS = [
  {
    value: "roomType",
    labelAr: "غرف فندقية",
    labelEn: "Hotel Rooms",
  },
  {
    value: "tripDeparture",
    labelAr: "مقاعد رحلة",
    labelEn: "Trip Seats",
  },
  {
    value: "transport",
    labelAr: "مقاعد وسيلة نقل",
    labelEn: "Transport Seats",
  },
  {
    value: "vehicleRental",
    labelAr: "وحدات نقل للإيجار",
    labelEn: "Vehicle Rentals",
  },
  {
    value: "extraService",
    labelAr: "خدمات إضافية",
    labelEn: "Extra Services",
  },
  {
    value: "visa",
    labelAr: "تأشيرات",
    labelEn: "Visas",
  },
];

const isTripDeparture = (state) => state?.inventoryType === "tripDeparture";
const isPeriodInventory = (state) => !isTripDeparture(state);
const nextDay = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return undefined;
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + 1);
  return date.toISOString().slice(0, 10);
};

export const getProductOptionLabel = (item, type, isArabic) => {
  const hotelName = isArabic
    ? item.hotel?.nameAr || item.hotel?.nameEn
    : item.hotel?.nameEn || item.hotel?.nameAr;
  const name =
    (isArabic
      ? item.labelAr || item.nameAr || item.titleAr || item.name?.ar
      : item.labelEn || item.nameEn || item.titleEn || item.name?.en) ||
    item.name ||
    "";

  return type === "roomType" && hotelName ? `${name} (${hotelName})` : name;
};

export const mapOptions = (items = [], type) =>
  items.map((item) => ({
    value: item.value || item._id,
    labelAr: getProductOptionLabel(item, type, true),
    labelEn: getProductOptionLabel(item, type, false),
    ...(item.date !== undefined ? { date: item.date } : {}),
    ...(item.total !== undefined ? { total: item.total } : {}),
  }));

export const inventoryFormConfig = ({
  roomTypes = [],
  tripDepartures = [],
  transports = [],
  vehicleRentals = [],
  extraServices = [],
  visas = [],
  readOnlyIdentity = false,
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
    Object.entries(productsByType).map(([type, items]) => [
      type,
      mapOptions(items, type),
    ]),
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
        disabled: readOnlyIdentity,
        options: INVENTORY_TYPE_OPTIONS,
        onValueChange: ({ previous, next }) => ({
          ...next,
          itemId: "",
          date: "",
          total:
            next.inventoryType === "tripDeparture"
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
        disabled: readOnlyIdentity,
        options: (formState) =>
          optionsByType[formState?.inventoryType || "roomType"],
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
      {
        name: "startDate",
        portalWithinModal: true,
        labelAr: "تاريخ البداية",
        labelEn: "Start Date",
        type: "date",
        col: 6,
        required: true,
        order: 3,
        visibleWhen: isPeriodInventory,
      },
      {
        name: "endDate",
        portalWithinModal: true,
        labelAr: "تاريخ النهاية",
        labelEn: "End Date",
        type: "date",
        col: 6,
        required: true,
        order: 3,
        min: (state) => nextDay(state?.startDate),
        visibleWhen: isPeriodInventory,
      },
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
      {
        name: "total",
        labelAr: "الإجمالي",
        labelEn: "Total",
        type: "number",
        col: 6,
        required: true,
        min: 1,
        defaultValue: 1,
        order: 4,
        visibleWhen: isPeriodInventory,
      },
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
      {
        name: "blocked",
        labelAr: "الموقوف",
        labelEn: "Blocked",
        type: "number",
        col: 6,
        min: 0,
        defaultValue: 0,
        order: 5,
      },
      {
        name: "notes",
        labelAr: "ملاحظات",
        labelEn: "Notes",
        type: "textarea",
        rows: 2,
        col: 12,
        order: 6,
      },
      {
        name: "isActive",
        labelAr: "نشط",
        labelEn: "Active",
        type: "checkbox",
        col: 12,
        defaultValue: true,
        order: 7,
        visibleWhen: isPeriodInventory,
      },
    ],
  };
};
