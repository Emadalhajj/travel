import { useEffect, useState } from "react";
import { Bed } from "lucide-react";
import { useTranslation } from "react-i18next";

import ActionButton from "../buttons/ActionButton";
import StatusBadge from "../../shared/common/StatusBadge";
import TruncatedText from "../TruncatedText";

/**
 * Shared card for admin lists and public service catalog.
 * The optional `footer` slot adds a public selection action without changing
 * the existing admin actions or their props.
 */
export default function UniversalCard({
  title,
  subtitle,
  image,
  icon,
  badges = [],
  meta = [],
  price,
  currency,
  discountPercent = 0,
  isActive = true,
  showStatus = true,
  clickable = false,
  onNavigate,
  onView,
  onEdit,
  onDelete,
  onDuplicate,
  footer,
  variant = "default", // catalog styling is opt-in; admin cards remain unchanged
  className = "",
}) {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const isCatalog = variant === "catalog";
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => setImageFailed(false), [image]);

  const handleNavigate = () => onNavigate?.();
  const handleKeyDown = (event) => {
    if (!clickable || !onNavigate) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleNavigate();
    }
  };
  const stopPropagation = (handler) => (event) => {
    event.stopPropagation();
    handler?.();
  };

  const hasActions = onView || onEdit || onDelete || onDuplicate;
  const currencyLabel = currency || (isArabic ? "ر.س" : "SAR");

  return (
    <article
      onClick={clickable && onNavigate ? handleNavigate : undefined}
      onKeyDown={handleKeyDown}
      role={clickable && onNavigate ? "link" : undefined}
      tabIndex={clickable && onNavigate ? 0 : undefined}
      className={[
        "group flex h-full min-w-0 flex-col overflow-hidden",
        "rounded-app-lg border border-line bg-surface shadow-app",
        "transition-all duration-200 hover:-translate-y-0.5 hover:shadow-app-md",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
        clickable && onNavigate ? "cursor-pointer" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="relative h-44 shrink-0 overflow-hidden bg-surface-muted">
        {image && !imageFailed ? (
          <img
            src={image}
            alt={title || ""}
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className={[
              "h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]",
              !isActive ? "grayscale opacity-70" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-content-subtle">
            {icon || <Bed size={40} strokeWidth={1.6} aria-hidden="true" />}
          </div>
        )}
        {showStatus && (
          <div className="absolute start-2 top-2">
            <StatusBadge
              value={isActive ? "active" : "inactive"}
              type="user"
              isArabic={isArabic}
            />
          </div>
        )}
        {discountPercent > 0 && (
          <span className="absolute end-2 top-2 rounded-full border border-rose-200 bg-rose-600 px-2.5 py-1 text-xs font-bold text-white">
            -{discountPercent}%
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col p-4">
        {title && (
          <h3
            className={
              isCatalog
                ? "m-0 line-clamp-2 text-base font-bold leading-6 text-content"
                : "m-0 line-clamp-1 text-lg font-semibold text-content"
            }
          >
            {title}
          </h3>
        )}
        {subtitle && (
          <div className="mt-1 text-sm leading-6 text-content-muted">
            <TruncatedText text={subtitle} maxLines={2} />
          </div>
        )}
        {meta.length > 0 && (
          <div
            className={
              isCatalog
                ? "mt-3 grid grid-cols-1 gap-2 text-xs text-content-muted"
                : "mt-4 grid grid-cols-1 gap-2 text-sm text-content-muted sm:grid-cols-2"
            }
          >
            {meta.map((item, index) => (
              <div
                key={item.key ?? item.label ?? index}
                className="flex min-w-0 items-center gap-2"
              >
                {item.icon && (
                  <span className="shrink-0 text-primary">{item.icon}</span>
                )}
                <span className="min-w-0 break-words">{item.label}</span>
              </div>
            ))}
          </div>
        )}
        {badges.length > 0 && (
          <div
            className={
              isCatalog
                ? "mt-3 flex flex-wrap gap-1.5"
                : "mt-4 flex flex-wrap gap-2"
            }
          >
            {badges.map((badge, index) => {
              const label = badge?.label ?? badge;
              if (!label) return null;
              return (
                <span
                  key={badge?.key ?? label ?? index}
                  className={
                    isCatalog
                      ? "inline-flex items-center rounded-full border border-line bg-surface-muted px-2.5 py-1 text-xs font-medium text-content-muted"
                      : "inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700"
                  }
                >
                  {label}
                </span>
              );
            })}
          </div>
        )}
        {price !== undefined && price !== null && (
          <div className="mt-auto flex items-end gap-1 pt-4">
            <span
              className={
                isCatalog
                  ? "text-xl font-bold text-content"
                  : "text-2xl font-bold text-content"
              }
            >
              {price}
            </span>
            <span
              className={
                isCatalog
                  ? "mb-1 text-xs text-content-muted"
                  : "mb-1 text-sm text-content-muted"
              }
            >
              {currencyLabel}
            </span>
          </div>
        )}
      </div>

      {hasActions && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted px-4 py-3">
          <div>
            {onView && (
              <ActionButton
                action="view"
                showLabel
                onClick={stopPropagation(onView)}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onEdit && (
              <ActionButton action="edit" onClick={stopPropagation(onEdit)} />
            )}
            {onDuplicate && (
              <ActionButton
                action="clone"
                onClick={stopPropagation(onDuplicate)}
              />
            )}
            {onDelete && (
              <ActionButton
                action="delete"
                onClick={stopPropagation(onDelete)}
              />
            )}
          </div>
        </div>
      )}

      {footer && (
        <div className="mt-auto border-t border-line bg-surface-muted px-4 py-3">
          {footer}
        </div>
      )}
    </article>
  );
}

// import { Bed } from "lucide-react";
// import { useTranslation } from "react-i18next";

// import ActionButton from "../buttons/ActionButton";
// import StatusBadge from "../../shared/common/StatusBadge";
// import TruncatedText from "../TruncatedText";

// export default function UniversalCard({
//   title,
//   subtitle,

//   image,
//   icon,

//   badges = [],
//   meta = [],

//   price,
//   currency,

//   discountPercent = 0,

//   isActive = true,
//   showStatus = true,
//   compact = false,

//   clickable = false,

//   onNavigate,
//   onView,
//   onEdit,
//   onDelete,
//   onDuplicate,

//   className = "",
// }) {
//   const { i18n } = useTranslation();

//   const isArabic = i18n.language === "ar";

//   const handleNavigate = () => {
//     if (onNavigate) {
//       onNavigate();
//     }
//   };

//   const handleKeyDown = (event) => {
//     if (!clickable || !onNavigate) {
//       return;
//     }

//     if (event.key === "Enter" || event.key === " ") {
//       event.preventDefault();

//       handleNavigate();
//     }
//   };

//   const stopPropagation = (handler) => (event) => {
//     event.stopPropagation();

//     handler?.();
//   };

//   const hasActions = onView || onEdit || onDelete || onDuplicate;

//   const currencyLabel = currency || (isArabic ? "ر.س" : "SAR");

//   return (
//     <article
//       onClick={clickable && onNavigate ? handleNavigate : undefined}
//       onKeyDown={handleKeyDown}
//       role={clickable && onNavigate ? "link" : undefined}
//       tabIndex={clickable && onNavigate ? 0 : undefined}
//       className={[
//         "group flex h-full flex-col overflow-hidden",

//         "rounded-app-lg border border-line",

//         "bg-surface",

//         "shadow-app",

//         "transition-all duration-200",

//         "hover:-translate-y-0.5 hover:shadow-app-md",

//         "focus-visible:outline-none",
//         "focus-visible:ring-2",
//         "focus-visible:ring-primary/30",

//         clickable && onNavigate ? "cursor-pointer" : "",

//         className,
//       ]
//         .filter(Boolean)
//         .join(" ")}
//     >
//       {/* =========================
//           MEDIA
//       ========================= */}

//       <div
//         className={`relative ${compact ? "h-20" : "h-44"} overflow-hidden bg-surface-muted`}
//       >
//         {image ? (
//           <img
//             src={image}
//             alt={title || ""}
//             loading="lazy"
//             decoding="async"
//             className={[
//               "h-full w-full object-cover",

//               "transition-transform duration-300",

//               "group-hover:scale-[1.03]",

//               !isActive ? "grayscale opacity-70" : "",
//             ]
//               .filter(Boolean)
//               .join(" ")}
//           />
//         ) : icon ? (
//           <div className="flex h-full items-center justify-center text-content-muted">
//             {icon}
//           </div>
//         ) : (
//           <div className="flex h-full items-center justify-center">
//             <Bed
//               size={40}
//               strokeWidth={1.6}
//               className="text-content-subtle"
//               aria-hidden="true"
//             />
//           </div>
//         )}

//         {showStatus && (
//           <div className="absolute start-2 top-2">
//             <StatusBadge
//               value={isActive ? "active" : "inactive"}
//               type="user"
//               isArabic={isArabic}
//             />
//           </div>
//         )}

//         {discountPercent > 0 && (
//           <span
//             className="
//               absolute end-2 top-2

//               rounded-full

//               border border-rose-200
//               bg-rose-600

//               px-2.5 py-1

//               text-xs font-bold text-white
//             "
//           >
//             -{discountPercent}%
//           </span>
//         )}
//       </div>

//       {/* =========================
//           CONTENT
//       ========================= */}

//       <div className={`flex flex-1 flex-col ${compact ? "p-3" : "p-4"}`}>
//         {title && (
//           <h3
//             className={`m-0 line-clamp-1 font-semibold text-content ${compact ? "text-sm" : "text-lg"}`}
//           >
//             {title}
//           </h3>
//         )}

//         {subtitle && (
//           <div
//             className={`mt-1 text-content-muted ${compact ? "text-xs leading-5" : "text-sm leading-6"}`}
//           >
//             <TruncatedText text={subtitle} maxLines={2} />
//           </div>
//         )}

//         {meta.length > 0 && (
//           <div
//             className={`${compact ? "mt-2" : "mt-4"} grid grid-cols-1 gap-2 text-sm sm:grid-cols-2`}
//           >
//             {meta.map((item, index) => (
//               <div
//                 key={item.key ?? item.label ?? index}
//                 className="flex min-w-0 items-center gap-2 text-content-muted"
//               >
//                 {item.icon && (
//                   <span className="shrink-0 text-primary">{item.icon}</span>
//                 )}

//                 <span className="min-w-0 break-words">{item.label}</span>
//               </div>
//             ))}
//           </div>
//         )}

//         {badges.length > 0 && (
//           <div className="mt-4 flex flex-wrap gap-2">
//             {badges.map((badge, index) => {
//               const label = badge?.label ?? badge;

//               if (!label) {
//                 return null;
//               }

//               return (
//                 <span
//                   key={badge?.key ?? label ?? index}
//                   className="
//                     inline-flex items-center

//                     rounded-full

//                     border border-blue-200
//                     bg-blue-50

//                     px-2.5 py-1

//                     text-xs font-semibold
//                     text-blue-700
//                   "
//                 >
//                   {label}
//                 </span>
//               );
//             })}
//           </div>
//         )}

//         {price !== undefined && price !== null && (
//           <div className="mt-auto flex items-end gap-1 pt-4">
//             <span
//               className={`${compact ? "text-base" : "text-2xl"} font-bold text-content`}
//             >
//               {price}
//             </span>

//             <span className="mb-1 text-sm text-content-muted">
//               {currencyLabel}
//             </span>
//           </div>
//         )}
//       </div>

//       {/* =========================
//           ACTIONS
//       ========================= */}

//       {hasActions && (
//         <div
//           className="
//             flex flex-wrap items-center justify-between gap-2

//             border-t border-line

//             bg-surface-muted

//             px-4 py-3
//           "
//         >
//           <div>
//             {onView && (
//               <ActionButton
//                 action="view"
//                 showLabel
//                 onClick={stopPropagation(onView)}
//               />
//             )}
//           </div>

//           <div className="flex flex-wrap items-center gap-2">
//             {onEdit && (
//               <ActionButton action="edit" onClick={stopPropagation(onEdit)} />
//             )}

//             {onDuplicate && (
//               <ActionButton
//                 action="clone"
//                 onClick={stopPropagation(onDuplicate)}
//               />
//             )}

//             {onDelete && (
//               <ActionButton
//                 action="delete"
//                 onClick={stopPropagation(onDelete)}
//               />
//             )}
//           </div>
//         </div>
//       )}
//     </article>
//   );
// }
