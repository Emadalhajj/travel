import { useLocation } from "react-router-dom";

import UniversalTabs from "../../common/UniversalTabs";

export default function MyBookingsTabs({ isArabic = true }) {
  const { pathname } = useLocation();

  return (
    <div className="mb-6">
      <UniversalTabs
        ariaLabel={isArabic ? "قوائم الحجوزات" : "Booking views"}
        dir={isArabic ? "rtl" : "ltr"}
        variant="pills"
        value={pathname === "/my-draft-bookings" ? "drafts" : "bookings"}
        items={[
          {
            value: "bookings",
            label: isArabic ? "الحجوزات" : "Bookings",
            to: "/my-bookings",
          },
          {
            value: "drafts",
            label: isArabic ? "المسودات" : "Drafts",
            to: "/my-draft-bookings",
          },
        ]}
      />
    </div>
  );
}
