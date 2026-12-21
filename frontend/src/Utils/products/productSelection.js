export const TRAVEL_CATEGORIES = new Set(["flights", "trips"]);

export const getProductSelectionId = (product = {}) =>
  product.departureId ||
  product._id ||
  product.id ||
  product.refId ||
  product.itemId ||
  product.productId ||
  null;

export const getProductPrice = (product = {}) => {
  const candidates = [
    product.priceAtTime,
    product.price,
    product.discountPrice,
    product.finalPrice,
    product.pricing?.finalPrice,
    product.pricing?.discountPrice,
    product.basePrice,
    product.pricing?.basePrice,
    product.pricing?.totalPrice,
    product.pricing?.price,
  ];
  const price = candidates.find(
    (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)),
  );
  return price === undefined ? 0 : Number(price);
};

export const isTravelCategory = (category) => TRAVEL_CATEGORIES.has(category);

export const getTravelAvailableSeats = (product = {}) => {
  const value = product.inventory?.available ?? product.availableCount;
  return Number.isFinite(Number(value)) ? Number(value) : null;
};

export const formatTravelRoute = (product = {}) => {
  if (product.tripType === "AIR") {
    const airRoute = [product.originAirport, product.destinationAirport]
      .filter(Boolean);
    const cityRoute = [product.fromCity, product.toCity].filter(Boolean);
    return (airRoute.length ? airRoute : cityRoute).join(" → ") || "-";
  }
  const points = product.tripType === "SEA" ? product.ports : product.routeStops;
  const route = (points || []).map((point) => point?.location || point?.name || point).filter(Boolean);
  return route.join(" → ") || [product.fromCity, product.toCity].filter(Boolean).join(" → ") || "-";
};

export const compactTravelProduct = (product = {}) => {
  const raw = product.raw || product;
  const departureId = raw.departureId || product.departureId || raw._id || product._id;
  return {
    category: product.category,
    categoryLabel: product.categoryLabel,
    productId: departureId,
    refId: departureId,
    tripId: raw.tripId || product.tripId || null,
    departureId,
    type: raw.type || product.type,
    tripType: raw.tripType || product.tripType,
    scope: raw.scope || product.scope,
    subtype: raw.subtype || product.subtype,
    source: raw.source || product.source,
    name: product.name,
    nameAr: raw.nameAr || product.nameAr || "",
    nameEn: raw.nameEn || product.nameEn || "",
    fromCity: raw.fromCity || product.fromCity || "",
    toCity: raw.toCity || product.toCity || "",
    originAirport: raw.originAirport || product.originAirport || "",
    destinationAirport: raw.destinationAirport || product.destinationAirport || "",
    routeStops: raw.routeStops || product.routeStops || [],
    ports: raw.ports || product.ports || [],
    departureAt: raw.departureAt || product.departureAt || null,
    arrivalAt: raw.arrivalAt || product.arrivalAt || null,
    airline: raw.airline || product.airline || "",
    flightNumber: raw.flightNumber || product.flightNumber || "",
    cabinClass: raw.cabinClass || product.cabinClass || "",
    baggage: raw.baggage || product.baggage || "",
    vesselName: raw.vesselName || product.vesselName || "",
    priceAtTime: Number(product.priceAtTime ?? raw.pricing?.finalPrice ?? raw.price ?? 0),
    currency: product.currency || raw.pricing?.currency || raw.currency || "SAR",
    quantity: 1,
    chargeType: raw.chargeType || product.chargeType || "PER_TRAVELER",
    inventory: raw.inventory || product.inventory || null,
  };
};

export const readCartSelections = (draft) => {
  const data = draft?.data || {};
  const current = data.selectedProducts;
  const legacy = data.selectedProductsList;
  const arrays = [current, legacy].filter((value) => value != null);
  if (arrays.some((value) => !Array.isArray(value)))
    return { items: [], conflict: true };
  if (
    arrays.some((items) =>
      items.some(
        (item) => !item || typeof item !== "object" || Array.isArray(item),
      ),
    )
  )
    return { items: [], conflict: true };
  const normalizeType = (item) => {
    const type = String(item.category || item.type || "")
      .replace(/[^a-z]/gi, "")
      .toLowerCase();
    if (["extras", "extraservice", "extraservices"].includes(type))
      return "extraService";
    if (
      ["room", "rooms", "roomtype", "roomtypes", "hotel", "hotels"].includes(
        type,
      )
    )
      return "room";
    if (
      [
        "trip",
        "trips",
        "flight",
        "flights",
        "ticket",
        "ziyarat",
        "ziyarats",
      ].includes(type)
    )
      return "trip";
    return type;
  };
  const identity = (item) =>
    String(
      item.departureId ||
        item.roomTypeId ||
        item.productId ||
        item.refId ||
        getProductSelectionId(item) ||
        "",
    );
  const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object")
      return Object.keys(value)
        .sort()
        .reduce((result, key) => {
          result[key] = stable(value[key]);
          return result;
        }, {});
    return value;
  };
  const signature = (item) => {
    const {
      type,
      category,
      _id,
      id,
      refId,
      productId,
      departureId,
      roomTypeId,
      ...details
    } = item;
    return JSON.stringify(
      stable({
        type: normalizeType(item),
        identity: identity(item),
        ...details,
      }),
    );
  };
  let conflict = arrays.some((items) => {
    const keys = items.map(
      (item) => `${normalizeType(item)}:${identity(item)}`,
    );
    return (
      keys.some((key) => key.endsWith(":")) ||
      new Set(keys).size !== keys.length
    );
  });
  if (
    arrays.length === 2 &&
    JSON.stringify(arrays[0].map(signature)) !==
      JSON.stringify(arrays[1].map(signature))
  )
    conflict = true;
  const seen = new Set();
  const items = arrays.flat().filter((item) => {
    const key = `${normalizeType(item)}:${identity(item)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { items, conflict };
};
