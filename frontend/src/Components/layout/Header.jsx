import React, { useEffect, useRef, useState } from "react";
import { Navbar, Nav, Container, Image } from "react-bootstrap";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faUser,
  faGlobe,
  faRightFromBracket,
  faGauge,
  faShoppingCart,
} from "@fortawesome/free-solid-svg-icons";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useDispatch } from "react-redux";
import { logoutCurrentSession } from "../../redux/auth/authSlice";
import { useTranslation } from "react-i18next";
import useAuthorization from "../../hooks/auth/useAuthorization";
import { formatImagePath } from "../../Utils/imageUtils";
import NotificationBell from "../notifications/NotificationBell";
import { fetchUnreadCount } from "../../redux/notifications/notificationSlice";
import { apiGetDraftBookingById } from "../../services/api/public/bookingApi";
import { apiUpdateDraftCart } from "../../services/api/public/bookingApi";
import { updatePublicDraftBooking } from "../../redux/public/bookingSlice";
import { readCartSelections } from "../../Utils/products/productSelection";
import ConfirmDialog from "../common/ConfirmModal";
import ActionButton from "../common/buttons/ActionButton";
import PublicButton from "../shared/buttons/PublicButton";

const cartLabels = {
  ROOM_TYPE: ["Room", "غرفة"], TRIP_DEPARTURE: ["Trip", "رحلة"],
  FLIGHT_OFFER: ["Flight", "رحلة جوية"], EXTERNAL_FLIGHT: ["Flight", "رحلة جوية"],
  VISA: ["Visa", "تأشيرة"], EXTRA_SERVICE: ["Extra service", "خدمة إضافية"],
};

export default function Header() {
  const { user, isAdmin } = useAuthorization();
  const currentUser = user;
  // const items = useSelector((state) => state.cart.items) || [];
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const [cartOpen, setCartOpen] = useState(false);
  const cartMenuRef = useRef(null);
  const [cartRevision, setCartRevision] = useState(0);
  const [removeItem, setRemoveItem] = useState(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [cartSnapshot, setCartSnapshot] = useState({ owner: "", guest: [], saved: [], pending: 0, error: false });
  const { t, i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const cartOwner = String(currentUser?._id || currentUser?.id || "");
  const cart = cartSnapshot.owner === cartOwner ? cartSnapshot : { guest: [], saved: [], pending: 0, error: false };

  useEffect(() => {
    const refresh = () => setCartRevision((value) => value + 1);
    window.addEventListener("travel:cart-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("travel:cart-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  useEffect(() => { setCartOpen(false); }, [location.pathname, location.search]);
  useEffect(() => {
    if (!cartOpen) return undefined;
    const closeOutside = (event) => {
      if (!cartMenuRef.current?.contains(event.target)) setCartOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [cartOpen]);

  useEffect(() => {
    let active = true;
    const key = cartOwner ? `travel.guest-cart.${cartOwner}` : "travel.guest-cart";
    let guest = [];
    let pending = 0;
    try {
      const parsed = JSON.parse(sessionStorage.getItem(key) || "{}");
      guest = Array.isArray(parsed.items) ? parsed.items : [];
      if (cartOwner) pending = Object.keys(sessionStorage).filter((entry) => entry.startsWith(`${key}.pending.`)).length;
    } catch (_) { /* Leave invalid cart data untouched for recovery. */ }
    setCartSnapshot({ owner: cartOwner, guest, saved: [], pending, error: false });
    const draftId = cartOwner && (sessionStorage.getItem(`travel.extra-cart.${cartOwner}`) || sessionStorage.getItem(`travel.extra-cart.${cartOwner}.pending`));
    if (draftId) apiGetDraftBookingById(draftId).then((response) => {
      if (!active) return;
      const draft = response?.data;
      if (!draft || draft.status !== "draft") throw new Error("CART_UNAVAILABLE");
      let lines = Array.isArray(draft?.pricing?.lines) ? draft.pricing.lines : [];
      const products = draft?.data?.selectedProducts || draft?.data?.selectedProductsList || [];
      lines = [...lines];
      let pricingIncomplete = false;
      const include = (sourceType, sourceId) => {
        if (!sourceId || lines.some((line) => String(line.sourceId) === String(sourceId))) return;
        pricingIncomplete = true;
        lines.push({ sourceType, sourceId });
      };
      include("ROOM_TYPE", draft.hotel?.roomTypeId);
      if (draft.trip?.external?.offerId) include("EXTERNAL_FLIGHT", draft.trip.external.offerId);
      else include("TRIP_DEPARTURE", draft.trip?.departureId);
      const selections = readCartSelections(draft);
      if (selections.conflict) pricingIncomplete = true;
      selections.items.forEach((item) => {
        const category = String(item.type || item.category || "").replace(/[^a-z]/gi, "").toLowerCase();
        const sourceType = ["visa", "visas"].includes(category) ? "VISA" : ["extras", "extraservice", "extraservices"].includes(category) ? "EXTRA_SERVICE" : null;
        if (sourceType) include(sourceType, item.productId || item.refId || item._id);
      });
      const saved = lines.map((line) => {
        const product = products.find((item) => String(item.productId || item.refId || item._id || "") === String(line.sourceId || ""));
        return { ...line, nameAr: product?.nameAr || product?.name?.ar || (line.sourceType === "ROOM_TYPE" ? draft?.hotel?.roomTypeNameAr : line.sourceType === "TRIP_DEPARTURE" ? draft?.trip?.nameAr : ""), nameEn: product?.nameEn || product?.name?.en || (line.sourceType === "ROOM_TYPE" ? draft?.hotel?.roomTypeNameEn : line.sourceType === "TRIP_DEPARTURE" ? draft?.trip?.nameEn : ""), details: line.sourceType === "ROOM_TYPE" ? [draft?.hotel?.checkIn, draft?.hotel?.checkOut].filter(Boolean).map((value) => String(value).slice(0, 10)).join(" – ") : line.sourceType === "TRIP_DEPARTURE" ? String(draft?.trip?.departureAt || "").slice(0, 10) : "" };
      });
      setCartSnapshot({ owner: cartOwner, guest, pending, saved, draft, pricingIncomplete, error: false });
    }).catch(() => {
      if (active) setCartSnapshot({ owner: cartOwner, guest, saved: [], pending, error: true });
    });
    return () => { active = false; };
  }, [cartOwner, cartRevision, location.pathname, location.search]);

  const cartCount = cart.guest.length + cart.saved.length;
  const isArabic = lang === "ar";
  const removeFromCart = async () => {
    if (!removeItem || removing) return;
    setRemoving(true);
    setRemoveError("");
    try {
      if (removeItem.guest) {
        const key = cartOwner ? `travel.guest-cart.${cartOwner}` : "travel.guest-cart";
        const current = JSON.parse(sessionStorage.getItem(key) || "{}");
        if (!Array.isArray(current.items)) throw new Error("CART_UNAVAILABLE");
        const target = removeItem.item;
        const identity = (item) => `${item.type || "EXTRA_SERVICE"}:${item.productId || item.offerId || ""}`;
        const items = current.items.filter((item) => identity(item) !== identity(target));
        sessionStorage.setItem(key, JSON.stringify({ ...current, items }));
        window.dispatchEvent(new Event("travel:header-cart-changed"));
      } else {
        const draft = cart.draft;
        const selections = readCartSelections(draft);
        if (!draft?._id || selections.conflict) throw new Error("CART_UNAVAILABLE");
        const type = removeItem.item.sourceType;
        if (!["ROOM_TYPE", "TRIP_DEPARTURE", "EXTERNAL_FLIGHT", "VISA", "EXTRA_SERVICE"].includes(type)) throw new Error("CART_UNAVAILABLE");
        const id = String(removeItem.item.sourceId || "");
        const items = selections.items.filter((item) => /^(extras?|extraservices?|visa|visas)$/i.test(String(item.type || item.category || "").replace(/[^a-z]/gi, "")))
          .map((item) => ({ type: /visa/i.test(item.type || item.category || "") ? "VISA" : "EXTRA_SERVICE", productId: String(item.productId || item.refId || item._id || "") }))
          .filter((item) => !(item.type === type && item.productId === id));
        const criteria = draft.data?.searchCriteria || {};
        const response = await apiUpdateDraftCart(draft._id, {
          expectedVersion: draft.__v,
          items,
          ...(["ROOM_TYPE", "TRIP_DEPARTURE", "EXTERNAL_FLIGHT"].includes(type) ? { removeComponents: [type === "EXTERNAL_FLIGHT" ? "FLIGHT_OFFER" : type] } : {}),
          travelersCount: Number(criteria.travelersCount || 1),
        });
        dispatch(updatePublicDraftBooking.fulfilled(response, `header-${Date.now()}`, { draftId: draft._id }));
        window.dispatchEvent(new Event("travel:header-cart-changed"));
      }
      setRemoveItem(null);
      window.dispatchEvent(new Event("travel:cart-changed"));
    } catch (error) {
      setRemoveError(error?.response?.data?.message || (isArabic ? "تعذر حذف العنصر؛ راجع السلة وأعد المحاولة." : "Unable to remove this item; review the cart and try again."));
      window.dispatchEvent(new Event("travel:cart-changed"));
      setRemoveItem(null);
    } finally { setRemoving(false); }
  };

  // تبديل اللغة
  const toggleLanguage = () => {
    const newLang = i18n.language === "ar" ? "en" : "ar";
    i18n.changeLanguage(newLang);
    localStorage.setItem("lang", newLang);
    document.documentElement.dir = newLang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = newLang;
  };

  useEffect(() => {
    const savedLang = localStorage.getItem("lang") || "en";
    i18n.changeLanguage(savedLang);
    document.documentElement.dir = savedLang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = savedLang;
  }, [i18n]);

  useEffect(() => {
    if (currentUser) dispatch(fetchUnreadCount());
  }, [currentUser, dispatch]);

  const handleLogout = () => {
    dispatch(logoutCurrentSession());
    navigate("/authpage");
  };

  return (
    <Navbar expand="lg" bg="dark" variant="dark" className="px-3">
      <Container
        fluid
        className="d-flex justify-content-between align-items-center"
      >
        {/* ✅ الشعار */}

        <Navbar.Brand as={Link} to="/">
          <img
            style={{ width: "35px" }}
            src="/favicon.ico"
            alt={lang === "ar" ? "الصفحة الرئيسية" : "Home"}
          />
        </Navbar.Brand>

        <Navbar.Toggle aria-controls="primary-navigation" />

        {/* ✅ روابط التنقل */}

        <Navbar.Collapse id="primary-navigation">
          <Nav className="mx-auto gap-3">
            <Nav.Link as={Link} to="/">
              {t("home")}
            </Nav.Link>
            <Nav.Link as={Link} to="/programs">
              {lang === "ar" ? "البرامج" : "Programs"}
            </Nav.Link>
            <Nav.Link as={Link} to="/services">
              {lang === "ar" ? "الخدمات" : "Services"}
            </Nav.Link>
            {isAdmin && (
              <Nav.Link as={Link} to="/admin">
                {lang === "ar" ? "لوحة الإدارة" : "Admin"}
              </Nav.Link>
            )}
          </Nav>

          {/* ✅ أيقونات ويمين الهيدر */}
          <div className="d-flex flex-wrap align-items-center gap-3 position-relative">
            {currentUser && (
              <Nav.Link
                as={Link}
                to="/my-bookings"
                className="btn btn-info text-white"
              >
                {t("myOrders")}
              </Nav.Link>
            )}

            {currentUser && (
              <span className="text-white fw-bold">
                {t("welcome")} {user?.username}
              </span>
            )}

            {currentUser && <NotificationBell />}

            {/* ShoppingCart */}

            {/* <div className="position-relative">
            <FontAwesomeIcon
              onClick={() => navigate("/cartPage")}
              icon={faShoppingCart}
              className="text-white fs-5 cursor-pointer"
            />
            {items.length > 0 && (
              <span
                style={{
                  position: "absolute",
                  top: "-8px",
                  [i18n.language === "ar" ? "left" : "right"]: "-10px", // ✅ يتغير حسب اللغة
                  backgroundColor: "red",
                  color: "white",
                  borderRadius: "50%",
                  padding: "2px 6px",
                  fontSize: "12px",
                  fontWeight: "bold",
                }}
              >
                {items.length}
              </span>
            )}
          </div> */}

            <button
              type="button"
              onClick={toggleLanguage}
              className="d-flex align-items-center gap-1 border-0 bg-transparent p-0 fw-bold text-white"
              aria-label={
                lang === "ar" ? "Switch to English" : "التبديل إلى العربية"
              }
            >
              <FontAwesomeIcon icon={faGlobe} className="fs-5" />
              <span>{i18n.language === "ar" ? "AR" : "EN"}</span>
            </button>

            {currentUser && (
              <button
                type="button"
                onClick={handleLogout}
                className="border-0 bg-transparent p-0 text-white"
                aria-label={t("logout")}
              >
                <FontAwesomeIcon icon={faRightFromBracket} className="fs-5" />
              </button>
            )}
          </div>
        </Navbar.Collapse>

        <div className="d-flex align-items-center gap-3 ms-3">
          <div className="position-relative" ref={cartMenuRef}>
            <button type="button" className="border-0 bg-transparent p-1 text-white" aria-label={lang === "ar" ? `السلة، ${cartCount} عناصر` : `Cart, ${cartCount} items`} aria-expanded={cartOpen} onClick={() => setCartOpen((open) => !open)}>
              <FontAwesomeIcon icon={faShoppingCart} aria-hidden="true" /> <span>{cartCount}</span>
            </button>
            {cartOpen && <div className="position-absolute end-0 bg-white text-dark rounded shadow p-3" style={{ zIndex: 1050, width: 340, maxWidth: "85vw", maxHeight: "70vh", overflowY: "auto" }} aria-label={lang === "ar" ? "تفاصيل السلة" : "Cart details"}>
              <strong>{lang === "ar" ? "السلة" : "Cart"}</strong>
              {cart.guest.map((item, index) => <div className="border-bottom py-2 d-flex justify-content-between align-items-start gap-2" key={`guest-${item.type}-${item.productId || item.offerId}-${index}`}><div><div>{item[isArabic ? "nameAr" : "nameEn"] || cartLabels[item.type || "EXTRA_SERVICE"]?.[isArabic ? 1 : 0] || item.type} · {item.quantity || 1}</div>{item.hotel && <div><small>{item.hotel.checkIn} – {item.hotel.checkOut}</small></div>}<small>{isArabic ? "السعر عند إتمام التسعير" : "Price calculated at checkout"}</small></div><ActionButton action="delete" tooltip={isArabic ? "حذف" : "Remove"} onClick={() => setRemoveItem({ guest: true, item })} /></div>)}
              {cart.saved.map((line, index) => <div className="border-bottom py-2 d-flex justify-content-between align-items-start gap-2" key={`saved-${line.sourceType}-${line.sourceId}-${index}`}><div><div>{line[isArabic ? "nameAr" : "nameEn"] || cartLabels[line.sourceType]?.[isArabic ? 1 : 0] || line.sourceType} · {line.quantity ?? 1}</div>{line.details && <div><small>{line.details}</small></div>}<small>{line.total != null ? `${line.total} ${line.currency || cart.draft?.pricing?.currency || "SAR"}` : "—"}</small></div>{["ROOM_TYPE", "TRIP_DEPARTURE", "EXTERNAL_FLIGHT", "VISA", "EXTRA_SERVICE"].includes(line.sourceType) && <ActionButton action="delete" tooltip={isArabic ? "حذف" : "Remove"} onClick={() => setRemoveItem({ item: line })} />}</div>)}
              {cart.pricingIncomplete ? <p role="alert">{isArabic ? "يجب تحديث السعر قبل عرض الإجمالي." : "Refresh pricing before relying on the total."}</p> : cart.draft?.pricing?.currencyTotals?.length > 1 ? cart.draft.pricing.currencyTotals.map((item) => <p className="mt-2" key={item.currency}><strong>{isArabic ? "الإجمالي المحفوظ" : "Saved total"}: {item.total} {item.currency}</strong></p>) : cart.draft?.pricing?.total != null && <p className="mt-2"><strong>{isArabic ? "الإجمالي المحفوظ" : "Saved total"}: {cart.draft.pricing.total} {cart.draft.pricing.currency || "SAR"}</strong></p>}
              {cart.guest.length > 0 && <p><small>{isArabic ? "يُحسب سعر عناصر الضيف بعد تسجيل الدخول." : "Guest item prices are calculated after sign-in."}</small></p>}
              {removeError && <p role="alert">{removeError}</p>}
              {!cartCount && !cart.error && <p>{lang === "ar" ? "السلة فارغة" : "Your cart is empty"}</p>}
              {cart.pending > 0 && <p>{lang === "ar" ? "توجد سلات ضيف محفوظة أخرى." : "Other guest carts are saved."}</p>}
              {cart.error && <p role="alert">{lang === "ar" ? "تعذر تحميل السلة المحفوظة." : "Unable to load the saved cart."}</p>}
              <div className="d-flex flex-column gap-2 mt-2"><PublicButton variant="secondary" size="sm" onClick={() => { setCartOpen(false); navigate("/cart"); }}>{isArabic ? "إدارة السلة" : "Manage cart"}</PublicButton>
              {cartCount > 0 && <PublicButton size="sm" onClick={() => { setCartOpen(false); navigate(cartOwner && !cart.guest.length && !cart.pending && cart.draft?._id ? `/booking/draft/${cart.draft._id}/details` : cartOwner ? "/cart" : `/authpage?returnTo=${encodeURIComponent("/cart")}`); }}>{isArabic ? "متابعة الحجز" : "Continue booking"}</PublicButton>}</div>
            </div>}
          </div>
          <ConfirmDialog show={Boolean(removeItem)} onHide={() => setRemoveItem(null)} onConfirm={removeFromCart} loading={removing} title={isArabic ? "حذف العنصر" : "Remove item"} message={isArabic ? "هل تريد حذف هذا العنصر من السلة؟" : "Remove this item from the cart?"} />
          {isAdmin && (
            <Nav.Link
              as={Link}
              to="/admin"
              className="p-1 text-white"
              aria-label={lang === "ar" ? "لوحة الإدارة" : "Admin dashboard"}
              title={lang === "ar" ? "لوحة الإدارة" : "Admin dashboard"}
            >
              <FontAwesomeIcon
                icon={faGauge}
                className="fs-5"
                aria-hidden="true"
              />
            </Nav.Link>
          )}
          <Nav.Link
            as={Link}
            to={currentUser ? "/profile" : "/authpage"}
            className="d-flex align-items-center gap-2 p-1 text-white"
            aria-label={
              currentUser
                ? t("profile", "الملف الشخصي")
                : lang === "ar"
                  ? "تسجيل الدخول أو إنشاء حساب"
                  : "Sign in or create an account"
            }
            title={
              currentUser
                ? t("profile", "الملف الشخصي")
                : lang === "ar"
                  ? "تسجيل الدخول أو إنشاء حساب"
                  : "Sign in or create an account"
            }
          >
            {currentUser?.profileImage ? (
              <Image
                src={formatImagePath(currentUser.profileImage)}
                alt=""
                width={36}
                height={36}
                roundedCircle
              />
            ) : (
              <FontAwesomeIcon
                icon={faUser}
                className="fs-5"
                aria-hidden="true"
              />
            )}
            {!currentUser && <span>{t("SignIn")}</span>}
          </Nav.Link>
        </div>
      </Container>
    </Navbar>
  );
}
