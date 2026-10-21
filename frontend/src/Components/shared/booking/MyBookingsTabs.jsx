import { NavLink } from "react-router-dom";

const tabClass = ({ isActive }) =>
  `rounded-full px-5 py-2 text-sm font-bold transition ${
    isActive
      ? "bg-emerald-600 text-white"
      : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
  }`;

export default function MyBookingsTabs({ isArabic = true }) {
  return (
    <nav className="mb-6 flex flex-wrap gap-2">
      <NavLink to="/my-bookings" className={tabClass}>
        {isArabic ? "الحجوزات" : "Bookings"}
      </NavLink>
      <NavLink to="/my-draft-bookings" className={tabClass}>
        {isArabic ? "المسودات" : "Drafts"}
      </NavLink>
    </nav>
  );
}
