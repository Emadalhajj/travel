import { Card, Button, Badge } from "react-bootstrap";
import { Check, Plus, Trash2, Package, MapPin } from "lucide-react";
import {
  formatTravelRoute,
  getProductPrice,
  getProductSelectionId,
  getTravelAvailableSeats,
  isTravelCategory,
} from "../../../Utils/products/productSelection";
import TruncatedText from "../../common/TruncatedText";
import UniversalCard from "../../common/cards/UniversalCard";
import ActionButton from "../../common/buttons/ActionButton";
import { formatImagePath } from "../../../Utils/imageUtils";

function getLocalizedText(value, isArabic) {
  if (!value) return "";
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "object") {
    return (
      (isArabic ? value.ar : value.en) ||
      value.ar || value.en || value.nameAr || value.nameEn ||
      value.titleAr || value.titleEn || ""
    );
  }
  return "";
}

function getProductImage(product) {
  const image = product.thumbnailUrl || product.images?.[0] || product.image;
  const path = typeof image === "string" ? image : image?.thumbnailUrl || image?.url || image?.src || image?.path || image?.filename;
  return formatImagePath(path, { fallback: "" });
}

export default function ProductCard({
  product,
  category,
  isSelected = false,
  onAddItem,
  onRemoveItem,
  addLabel,
  lang = "ar",
  mode = "admin",
  travelersCount = 1,
}) {
  const isArabic = lang === "ar";
  const localized = (value) => getLocalizedText(value, isArabic);
  const productId = getProductSelectionId(product);

  const name =
    localized(product.name) || localized(product.nameAr) ||
    localized(product.nameEn) || localized(product.title) ||
    localized(product.titleAr) || localized(product.titleEn) || "-";
  const description =
    localized(product.description) || localized(product.descriptionAr) ||
    localized(product.descriptionEn) || localized(product.shortDescriptionAr) ||
    localized(product.shortDescriptionEn) || "";

  // Preserve the existing selection payload; the backend remains authoritative.
  const price = getProductPrice(product);
  const hasDisplayPrice = [
    product.price, product.basePrice, product.priceAtTime, product.finalPrice,
    product.discountPrice, product.pricing?.finalPrice, product.pricing?.discountPrice,
    product.pricing?.basePrice, product.pricing?.totalPrice, product.pricing?.price,
  ].some((value) => value !== undefined && value !== null && value !== "");
  const currency = product.currency || product.pricing?.currency || "SAR";
  const normalizedItem = {
    ...product,
    category: category.key,
    categoryLabel: isArabic ? category.labelAr : category.labelEn,
    productId,
    refId: productId,
    name,
    nameAr: product.nameAr || product.name?.ar || name,
    nameEn: product.nameEn || product.name?.en || name,
    priceAtTime: Number(price || 0),
    currency,
    quantity: 1,
    raw: product,
  };

  const isTravel = isTravelCategory(category.key);
  const availableSeats = isTravel ? getTravelAvailableSeats(product) : null;
  const insufficientAvailability = isTravel && availableSeats !== null &&
    availableSeats < Number(travelersCount || 1);
  const handleAdd = () => onAddItem?.(normalizedItem);
  const handleRemove = () => onRemoveItem?.(normalizedItem);

  // Catalog cards share the existing UniversalCard. Admin keeps its previous
  // markup and behavior so this visual change is limited to public services.
  if (mode === "public") {
    const meta = [];
    if (isTravel) {
      const route = formatTravelRoute(product);
      if (route) meta.push({ key: "route", label: route, icon: <MapPin size={15} /> });
      if (product.departureAt) {
        meta.push({
          key: "departure",
          label: `${isArabic ? "المغادرة" : "Departure"}: ${new Date(product.departureAt).toLocaleString(isArabic ? "ar-SA" : "en-GB")}`,
        });
      }
      if (availableSeats !== null) {
        meta.push({
          key: "seats",
          label: `${isArabic ? "المقاعد المتاحة" : "Available seats"}: ${availableSeats}`,
        });
      }
    }
    if (!hasDisplayPrice) {
      meta.push({ key: "price", label: isArabic ? "السعر عند إتمام الاختيار" : "Price upon selection" });
    }

    return (
      <UniversalCard
        title={name}
        subtitle={description}
        image={getProductImage(product)}
        icon={<Package size={40} strokeWidth={1.5} aria-hidden="true" />}
        badges={[
          isArabic ? category.labelAr : category.labelEn,
          ...(isSelected ? [isArabic ? "مختار" : "Selected"] : []),
        ]}
        meta={meta}
        price={hasDisplayPrice ? Number(price).toLocaleString(isArabic ? "ar-SA" : "en-US", { maximumFractionDigits: 2 }) : undefined}
        currency={currency}
        showStatus={false}
        variant="catalog"
        className={isSelected ? "ring-2 ring-primary/25" : ""}
        footer={
          <ActionButton
            action={isSelected ? "delete" : "add"}
            showLabel
            fullWidth
            label={isSelected
              ? (isArabic ? "إزالة الخدمة" : "Remove service")
              : insufficientAvailability
                ? (isArabic ? `المتاح ${availableSeats} فقط` : `Only ${availableSeats} available`)
                : (addLabel || (isArabic ? "إضافة إلى الخدمات المختارة" : "Add to selected services"))}
            disabled={!isSelected && insufficientAvailability}
            onClick={isSelected ? handleRemove : handleAdd}
          />
        }
      />
    );
  }

  // Existing admin presentation is intentionally unchanged.
  return (
    <Card className="h-100 border-0 shadow-sm rounded-4 overflow-hidden">
      <Card.Body className="d-flex flex-column">
        <div className="d-flex justify-content-between align-items-start mb-2">
          <Badge bg={mode === "admin" ? "primary" : "success"}>
            {isArabic ? category.labelAr : category.labelEn}
          </Badge>
          {isSelected && (
            <Badge bg="success" className="d-flex align-items-center gap-1">
              <Check size={14} />
              {isArabic ? "مختار" : "Selected"}
            </Badge>
          )}
        </div>
        <h6 className="fw-bold mb-2">{name}</h6>
        {description && (
          <div className="text-muted small mb-3">
            <TruncatedText text={description} maxLines={3} />
          </div>
        )}
        {isTravel && (
          <div className="small text-muted mb-3 d-flex flex-column gap-1">
            <span><strong>{formatTravelRoute(product)}</strong></span>
            <span>{product.tripType || product.subtype || "-"}</span>
            {product.departureAt && (
              <span>
                {isArabic ? "المغادرة" : "Departure"}: {new Date(product.departureAt).toLocaleString(isArabic ? "ar-SA" : "en-GB")}
              </span>
            )}
            {product.arrivalAt && (
              <span>
                {isArabic ? "الوصول" : "Arrival"}: {new Date(product.arrivalAt).toLocaleString(isArabic ? "ar-SA" : "en-GB")}
              </span>
            )}
            {product.airline && <span>{product.airline} {product.flightNumber || ""}</span>}
            {product.cabinClass && <span>{isArabic ? "الدرجة" : "Cabin"}: {product.cabinClass}</span>}
            {product.baggage && <span>{isArabic ? "الأمتعة" : "Baggage"}: {product.baggage}</span>}
            {product.transport && (
              <span>
                {isArabic ? "وسيلة النقل" : "Transport"}: {localized(product.transport.name) || product.transport.vehicleType || product.transport.plateNumber || "-"}
              </span>
            )}
            {product.vesselName && <span>{product.vesselName}</span>}
            {product.cabinTypes && <span>{isArabic ? "المقصورة" : "Cabin"}: {localized(product.cabinTypes)}</span>}
            {product.mealsIncluded !== undefined && (
              <span>
                {isArabic ? "الوجبات" : "Meals"}: {product.mealsIncluded ? (isArabic ? "مشمولة" : "Included") : (isArabic ? "غير مشمولة" : "Not included")}
              </span>
            )}
            {availableSeats !== null && (
              <span className={insufficientAvailability ? "text-danger" : "text-success"}>
                {isArabic ? "المقاعد المتاحة" : "Available seats"}: {availableSeats}
              </span>
            )}
          </div>
        )}
        <div className="mt-auto">
          <div className="fw-bold text-success mb-3">
            {Number(price || 0).toLocaleString("en-US")} {currency}
          </div>
          {mode !== "catalog" && (
            isSelected ? (
              <Button
                variant="outline-danger"
                className="w-100 d-flex align-items-center justify-content-center gap-2"
                onClick={handleRemove}
              >
                <Trash2 size={16} />{isArabic ? "إزالة" : "Remove"}
              </Button>
            ) : (
              <Button
                variant="success"
                className="w-100 d-flex align-items-center justify-content-center gap-2"
                onClick={handleAdd}
                disabled={insufficientAvailability}
              >
                <Plus size={16} />
                {insufficientAvailability
                  ? (isArabic ? `المتاح ${availableSeats} فقط` : `Only ${availableSeats} available`)
                  : (addLabel || (isArabic ? "إضافة" : "Add"))}
              </Button>
            )
          )}
        </div>
      </Card.Body>
    </Card>
  );
}


// import { Card, Button, Badge } from "react-bootstrap";
// import { Check, Plus, Trash2 } from "lucide-react";
// import {
//   formatTravelRoute,
//   getProductPrice,
//   getProductSelectionId,
//   getTravelAvailableSeats,
//   isTravelCategory,
// } from "../../../Utils/products/productSelection";
// import TruncatedText from "../../common/TruncatedText";

// export default function ProductCard({
//   product,
//   category,
//   isSelected = false,
//   onAddItem,
//   onRemoveItem,
//   lang = "ar",
//   mode = "admin",
//   travelersCount = 1,
// }) {
//   const isArabic = lang === "ar";

//   const getLocalizedText = (value) => {
//     if (!value) return "";

//     if (typeof value === "string" || typeof value === "number") {
//       return value;
//     }

//     if (typeof value === "object") {
//       return (
//         (isArabic ? value.ar : value.en) ||
//         value.ar ||
//         value.en ||
//         value.nameAr ||
//         value.nameEn ||
//         value.titleAr ||
//         value.titleEn ||
//         ""
//       );
//     }

//     return "";
//   };

//   const productId = getProductSelectionId(product);

//   const name =
//     getLocalizedText(product.name) ||
//     getLocalizedText(product.nameAr) ||
//     getLocalizedText(product.nameEn) ||
//     getLocalizedText(product.title) ||
//     getLocalizedText(product.titleAr) ||
//     getLocalizedText(product.titleEn) ||
//     "-";

//   const description =
//     getLocalizedText(product.description) ||
//     getLocalizedText(product.descriptionAr) ||
//     getLocalizedText(product.descriptionEn) ||
//     getLocalizedText(product.shortDescriptionAr) ||
//     getLocalizedText(product.shortDescriptionEn) ||
//     "";

//   const price = getProductPrice(product);

//   const currency = product.currency || product.pricing?.currency || "SAR";

//   const normalizedItem = {
//     ...product,

//     category: category.key,
//     categoryLabel: isArabic ? category.labelAr : category.labelEn,

//     productId,
//     refId: productId,

//     name,
//     nameAr: product.nameAr || product.name?.ar || name,
//     nameEn: product.nameEn || product.name?.en || name,

//     priceAtTime: Number(price || 0),
//     currency,
//     quantity: 1,

//     raw: product,
//   };

//   const isTravel = isTravelCategory(category.key);
//   const availableSeats = isTravel ? getTravelAvailableSeats(product) : null;
//   const insufficientAvailability =
//     isTravel &&
//     availableSeats !== null &&
//     availableSeats < Number(travelersCount || 1);

//   const handleAdd = () => {
//     onAddItem?.(normalizedItem);
//   };

//   const handleRemove = () => {
//     onRemoveItem?.(normalizedItem);
//   };

//   return (
//     <Card className="h-100 border-0 shadow-sm rounded-4 overflow-hidden">
//       <Card.Body className="d-flex flex-column">
//         <div className="d-flex justify-content-between align-items-start mb-2">
//           <Badge bg={mode === "admin" ? "primary" : "success"}>
//             {isArabic ? category.labelAr : category.labelEn}
//           </Badge>

//           {isSelected && (
//             <Badge bg="success" className="d-flex align-items-center gap-1">
//               <Check size={14} />
//               {isArabic ? "مختار" : "Selected"}
//             </Badge>
//           )}
//         </div>

//         <h6 className="fw-bold mb-2">{name}</h6>

//         {description && (
//           <div className="text-muted small mb-3">
//             <TruncatedText text={description} maxLines={3} />
//           </div>
//         )}

//         {isTravel && (
//           <div className="small text-muted mb-3 d-flex flex-column gap-1">
//             <span>
//               <strong>{formatTravelRoute(product)}</strong>
//             </span>
//             <span>{product.tripType || product.subtype || "-"}</span>
//             {product.departureAt && (
//               <span>
//                 {isArabic ? "المغادرة" : "Departure"}:{" "}
//                 {new Date(product.departureAt).toLocaleString(
//                   isArabic ? "ar-SA" : "en-GB",
//                 )}
//               </span>
//             )}
//             {product.arrivalAt && (
//               <span>
//                 {isArabic ? "الوصول" : "Arrival"}:{" "}
//                 {new Date(product.arrivalAt).toLocaleString(
//                   isArabic ? "ar-SA" : "en-GB",
//                 )}
//               </span>
//             )}
//             {product.airline && (
//               <span>
//                 {product.airline} {product.flightNumber || ""}
//               </span>
//             )}
//             {product.cabinClass && (
//               <span>
//                 {isArabic ? "الدرجة" : "Cabin"}: {product.cabinClass}
//               </span>
//             )}
//             {product.baggage && (
//               <span>
//                 {isArabic ? "الأمتعة" : "Baggage"}: {product.baggage}
//               </span>
//             )}
//             {product.transport && (
//               <span>
//                 {isArabic ? "وسيلة النقل" : "Transport"}:{" "}
//                 {getLocalizedText(product.transport.name) ||
//                   product.transport.vehicleType ||
//                   product.transport.plateNumber ||
//                   "-"}
//               </span>
//             )}
//             {product.vesselName && <span>{product.vesselName}</span>}
//             {product.cabinTypes && (
//               <span>
//                 {isArabic ? "المقصورة" : "Cabin"}:{" "}
//                 {getLocalizedText(product.cabinTypes)}
//               </span>
//             )}
//             {product.mealsIncluded !== undefined && (
//               <span>
//                 {isArabic ? "الوجبات" : "Meals"}:{" "}
//                 {product.mealsIncluded
//                   ? isArabic
//                     ? "مشمولة"
//                     : "Included"
//                   : isArabic
//                     ? "غير مشمولة"
//                     : "Not included"}
//               </span>
//             )}
//             {availableSeats !== null && (
//               <span
//                 className={
//                   insufficientAvailability ? "text-danger" : "text-success"
//                 }
//               >
//                 {isArabic ? "المقاعد المتاحة" : "Available seats"}:{" "}
//                 {availableSeats}
//               </span>
//             )}
//           </div>
//         )}

//         <div className="mt-auto">
//           <div className="fw-bold text-success mb-3">
//             {Number(price || 0).toLocaleString("en-US")} {currency}
//           </div>

//           {mode !== "catalog" &&
//             (isSelected ? (
//               <Button
//                 variant="outline-danger"
//                 className="w-100 d-flex align-items-center justify-content-center gap-2"
//                 onClick={handleRemove}
//               >
//                 <Trash2 size={16} />
//                 {isArabic ? "إزالة" : "Remove"}
//               </Button>
//             ) : (
//               <Button
//                 variant="success"
//                 className="w-100 d-flex align-items-center justify-content-center gap-2"
//                 onClick={handleAdd}
//                 disabled={insufficientAvailability}
//               >
//                 <Plus size={16} />
//                 {insufficientAvailability
//                   ? isArabic
//                     ? `المتاح ${availableSeats} فقط`
//                     : `Only ${availableSeats} available`
//                   : isArabic
//                     ? "إضافة"
//                     : "Add"}
//               </Button>
//             ))}
//         </div>
//       </Card.Body>
//     </Card>
//   );
// }

/*
شرح الملف:
هذا المكون يعرض بطاقة منتج واحدة داخل ProductTabs.
أصبح مشتركًا بين الإدارة وصفحات العملاء.
يعرض اسم المنتج، وصفه، سعره، وزر الإضافة أو الإزالة.
يرسل للـ parent عنصرًا موحدًا يحتوي category و productId و priceAtTime و currency.
*/
