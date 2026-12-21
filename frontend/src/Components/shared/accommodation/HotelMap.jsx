import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { MapContainer, Marker, Popup, TileLayer, Tooltip, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Search,
  Share2,
} from "lucide-react";
import { formatImagePath } from "../../../Utils/imageUtils";

const EMPTY_HOTELS = [];
const marker = L.icon({ iconUrl: markerIcon, shadowUrl: markerShadow, iconAnchor: [12, 41], popupAnchor: [1, -34] });
let mapsPromise;
const loadGoogleMaps = () => {
  if (window.google?.maps?.Map) return Promise.resolve(window.google.maps);
  const key = process.env.REACT_APP_GOOGLE_MAPS_API_KEY?.trim();
  if (!key) return Promise.reject(new Error("MAPS_KEY_MISSING"));
  if (!mapsPromise) {
    mapsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const callback = "travelGoogleMapsReady";
      const previousAuthFailure = window.gm_authFailure;
      const timeout = window.setTimeout(() => { delete window[callback]; script.remove(); reject(new Error("MAPS_LOAD_TIMEOUT")); }, 15000);
      window.gm_authFailure = () => {
        previousAuthFailure?.();
        window.clearTimeout(timeout);
        window.dispatchEvent(new Event("travel-google-maps-auth-error"));
        reject(new Error("MAPS_AUTH_FAILED"));
      };
      window[callback] = () => { window.clearTimeout(timeout); delete window[callback]; resolve(window.google.maps); };
      script.async = true;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&loading=async&callback=${callback}`;
      script.onerror = () => { window.clearTimeout(timeout); delete window[callback]; script.remove(); reject(new Error("MAPS_LOAD_FAILED")); };
      document.head.appendChild(script);
    }).catch((error) => { mapsPromise = null; throw error; });
  }
  return mapsPromise;
};

const valid = (point) => {
  if (
    !point ||
    [point.lat, point.lng].some(
      (value) =>
        value === null || value === undefined || String(value).trim() === "",
    )
  )
    return false;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
};

// Google Maps URLs are derived from the saved point, never the map camera center.
export const getGoogleMapsUrl = (point) => {
  if (!valid(point)) return null;
  const coordinates = `${Number(point.lat)},${Number(point.lng)}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates)}`;
};

export const parseCoordinates = (value = "") => {
  const match = String(value)
    .trim()
    .match(/^([+-]?\d{1,3}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  const coordinates = { lat: Number(match[1]), lng: Number(match[2]) };
  return valid(coordinates) ? coordinates : null;
};

export const extractGoogleMapCoordinates = (value = "") => {
  try {
    const url = new URL(String(value).trim());
    // Do not accept arbitrary hosts such as google.evil.com.
    if (
      !/^https?:$/.test(url.protocol) ||
      !/(^|\.)google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/i.test(
        url.hostname,
      )
    )
      return null;

    // Google place links often contain the actual place point in !3d...!4d...;
    // @lat,lng is merely the map camera center, so it is only a fallback.
    const place = url.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    if (place) {
      const point = parseCoordinates(`${place[1]},${place[2]}`);
      if (point) return point;
    }

    for (const key of ["q", "query", "ll", "center"]) {
      const parameter = url.searchParams.get(key);
      const point = parseCoordinates(parameter?.replace(/^loc:/i, "") || "");
      if (point) return point;
    }

    const camera = url.href.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    return camera ? parseCoordinates(`${camera[1]},${camera[2]}`) : null;
  } catch {
    return null;
  }
};

// Used both for the admin's selected point and public hotel popups.
// No extra project component, API endpoint, or dependency is needed.
function LocationActions({ coordinates, isArabic, name }) {
  const url = getGoogleMapsUrl(coordinates);
  const [status, setStatus] = useState("");
  const [manualCopyUrl, setManualCopyUrl] = useState("");
  if (!url) return null;

  const shareLocation = async () => {
    setStatus("");
    setManualCopyUrl("");
    try {
      if (navigator.share) {
        await navigator.share({
          title: name || (isArabic ? "موقع الفندق" : "Hotel location"),
          url,
        });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setStatus(isArabic ? "تم نسخ رابط الموقع" : "Location link copied");
        return;
      }
    } catch (error) {
      // Cancelling the native share dialog is not an error.
      if (error?.name === "AbortError") return;
    }
    // Clipboard access may be blocked on HTTP or by browser permissions.
    setManualCopyUrl(url);
    setStatus(
      isArabic
        ? "انسخ الرابط أدناه لمشاركته"
        : "Copy the link below to share it",
    );
  };

  return (
    <div className="space-y-2" dir={isArabic ? "rtl" : "ltr"}>
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-app border border-line bg-surface px-3 py-2 text-sm"
        >
          <ExternalLink size={15} aria-hidden="true" />
          {isArabic ? "فتح في خرائط Google" : "Open in Google Maps"}
        </a>
        <button
          type="button"
          onClick={() => void shareLocation()}
          className="inline-flex items-center gap-1 rounded-app border border-line bg-surface px-3 py-2 text-sm"
        >
          <Share2 size={15} aria-hidden="true" />
          {isArabic ? "مشاركة الموقع" : "Share location"}
        </button>
      </div>
      {status && (
        <p role="status" className="m-0 text-xs">
          {status}
        </p>
      )}
      {manualCopyUrl && (
        <input
          readOnly
          value={manualCopyUrl}
          onFocus={(event) => event.target.select()}
          aria-label={isArabic ? "رابط الموقع للنسخ" : "Location link to copy"}
          className="w-full min-w-0 rounded-app border border-line bg-surface px-2 py-1 text-xs"
        />
      )}
    </div>
  );
}

function PublicMapBounds({ boundsKey }) {
  const map = useMap();
  useEffect(() => {
    const points = boundsKey ? boundsKey.split("|").map((pair) => pair.split(",").map(Number)) : [];
    if (points.length === 1) map.setView(points[0], 16);
    else if (points.length > 1) map.fitBounds(points, { padding: [28, 28], maxZoom: 18 });
  }, [map, boundsKey]);
  return null;
}

function PublicMapCanvas({ hotels, isArabic, onDetails }) {
  const first = hotels[0]?.coordinates || { lat: 21.3891, lng: 39.8262 };
  const boundsKey = hotels.map((hotel) => `${Number(hotel.coordinates.lat)},${Number(hotel.coordinates.lng)}`).join("|");
  return <MapContainer center={[Number(first.lat), Number(first.lng)]} zoom={12} maxZoom={19} className="h-full w-full rounded-xl" dir={isArabic ? "rtl" : "ltr"}>
    <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} maxNativeZoom={19} />
    <PublicMapBounds boundsKey={boundsKey} />
    {hotels.map((hotel) => {
      const name = (isArabic ? hotel.nameAr : hotel.nameEn) || hotel.nameEn || hotel.nameAr;
      const card = <div className="min-w-40 max-w-56 space-y-2 whitespace-normal" dir={isArabic ? "rtl" : "ltr"}>
        {hotel.image && <img src={formatImagePath(hotel.image?.url || hotel.image)} alt={name} className="h-24 w-full rounded object-cover" />}
        <strong>{name}</strong>
        {hotel.stars != null && hotel.stars !== "" && <div>{hotel.stars} ★</div>}
        {(isArabic ? hotel.descriptionAr : hotel.descriptionEn) && <p>{isArabic ? hotel.descriptionAr : hotel.descriptionEn}</p>}
      </div>;
      return <Marker key={hotel.id || hotel._id} icon={marker} position={[Number(hotel.coordinates.lat), Number(hotel.coordinates.lng)]}>
        <Tooltip direction="top" opacity={1}>{card}</Tooltip>
        <Popup>{card}{onDetails && <button type="button" onClick={() => onDetails(hotel)}>{isArabic ? "عرض التفاصيل" : "View details"}</button>}</Popup>
      </Marker>;
    })}
  </MapContainer>;
}

function EditableLeafletMap({ hotels, onPick, selectedCoordinates, isArabic, boundsKey }) {
  const first = valid(selectedCoordinates)
    ? selectedCoordinates
    : valid(hotels[0]?.coordinates)
      ? hotels[0].coordinates
      : { lat: 21.3891, lng: 39.8262 };
  return (
    <MapContainer
      center={[Number(first.lat), Number(first.lng)]}
      zoom={12}
      maxZoom={19}
      className="h-full w-full rounded-xl"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
        maxNativeZoom={19}
      />
      <EditableLeafletEvents
        hotels={hotels}
        onPick={onPick}
        selectedCoordinates={selectedCoordinates}
        boundsKey={boundsKey}
      />
      {hotels.map((hotel) => (
        <Marker
          key={hotel.id || hotel._id}
          icon={marker}
          position={[Number(hotel.coordinates.lat), Number(hotel.coordinates.lng)]}
        />
      ))}
      {valid(selectedCoordinates) && (
        <Marker
          icon={marker}
          position={[Number(selectedCoordinates.lat), Number(selectedCoordinates.lng)]}
        />
      )}
    </MapContainer>
  );
}

function EditableLeafletEvents({ hotels, onPick, selectedCoordinates, boundsKey }) {
  const map = useMap();
  useEffect(() => {
    const handleClick = (event) => {
      onPick?.({ lat: event.latlng.lat, lng: event.latlng.lng });
    };
    map.on("click", handleClick);
    return () => map.off("click", handleClick);
  }, [map, onPick]);

  useEffect(() => {
    const points = [];
    hotels.forEach((hotel) => {
      if (valid(hotel.coordinates))
        points.push([Number(hotel.coordinates.lat), Number(hotel.coordinates.lng)]);
    });
    if (valid(selectedCoordinates))
      points.push([Number(selectedCoordinates.lat), Number(selectedCoordinates.lng)]);
    if (points.length === 1) map.setView(points[0], 16);
    else if (points.length > 1) map.fitBounds(points, { padding: [28, 28], maxZoom: 18 });
  }, [map, hotels, selectedCoordinates, boundsKey]);
  return null;
}

function MapCanvas({
  hotels,
  onPick,
  selectedCoordinates,
  isArabic,
  onHotelFocus,
  onSelectHotel,
  selectedHotelId,
}) {
  const container = useRef(null);
  const mapRef = useRef(null);
  const [maps, setMaps] = useState(null);
  const [useLeafletFallback, setUseLeafletFallback] = useState(false);
  const boundsKey = [...hotels.map((hotel) => `${Number(hotel.coordinates.lat)},${Number(hotel.coordinates.lng)}`), ...(valid(selectedCoordinates) ? [`${Number(selectedCoordinates.lat)},${Number(selectedCoordinates.lng)}`] : [])].join("|");

  useEffect(() => {
    let active = true;
    const authFailure = () => { if (active) setUseLeafletFallback(true); };
    window.addEventListener("travel-google-maps-auth-error", authFailure);
    loadGoogleMaps()
      .then((api) => { if (active) setMaps(api); })
      .catch(() => { if (active) setUseLeafletFallback(true); });
    return () => { active = false; window.removeEventListener("travel-google-maps-auth-error", authFailure); };
  }, []);

  useEffect(() => {
    if (!maps || !container.current || mapRef.current) return;
    mapRef.current = new maps.Map(container.current, { center: { lat: 21.3891, lng: 39.8262 }, zoom: 12, maxZoom: 19, mapTypeControl: false });
  }, [maps]);

  useEffect(() => {
    const map = mapRef.current;
    if (!maps || !map) return undefined;
    const markers = hotels.map((hotel) => {
      const hotelMarker = new maps.Marker({ map, position: { lat: Number(hotel.coordinates.lat), lng: Number(hotel.coordinates.lng) }, title: (isArabic ? hotel.nameAr : hotel.nameEn) || hotel.nameEn || hotel.nameAr || "", animation: String(hotel.id || hotel._id) === String(selectedHotelId || "") ? maps.Animation?.DROP : undefined });
      hotelMarker.addListener("mouseover", () => onHotelFocus(hotel));
      hotelMarker.addListener("click", () => { onHotelFocus(hotel); onSelectHotel?.(hotel); });
      return hotelMarker;
    });
    if (valid(selectedCoordinates)) markers.push(new maps.Marker({ map, position: { lat: Number(selectedCoordinates.lat), lng: Number(selectedCoordinates.lng) } }));
    const clickListener = onPick && map.addListener("click", (event) => onPick({ lat: event.latLng.lat(), lng: event.latLng.lng() }));
    return () => { markers.forEach((item) => { maps.event.clearInstanceListeners(item); item.setMap(null); }); clickListener?.remove(); };
  }, [maps, hotels, onPick, selectedCoordinates, isArabic, onHotelFocus, onSelectHotel, selectedHotelId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!maps || !map || !boundsKey) return;
    const points = boundsKey.split("|").map((pair) => { const [lat, lng] = pair.split(",").map(Number); return { lat, lng }; });
    if (points.length === 1) { map.setCenter(points[0]); map.setZoom(16); }
    else { const bounds = new maps.LatLngBounds(); points.forEach((point) => bounds.extend(point)); map.fitBounds(bounds, 28); }
  }, [maps, boundsKey]);

  if (useLeafletFallback) {
    return (
      <EditableLeafletMap
        hotels={hotels}
        onPick={onPick}
        selectedCoordinates={selectedCoordinates}
        isArabic={isArabic}
        boundsKey={boundsKey}
      />
    );
  }
  return (
    <>
      <div
        ref={container}
        className="h-full w-full rounded-xl"
        aria-label={isArabic ? "خريطة الفنادق" : "Hotel map"}
      />
      {!maps && (
        <p role="status">
          {isArabic ? "جارٍ تحميل الخريطة..." : "Loading map..."}
        </p>
      )}
    </>
  );
}

export default function HotelMap({
  hotels = EMPTY_HOTELS,
  onPick,
  selectedCoordinates,
  isArabic = true,
  onDetails,
  onSelectHotel,
  selectedHotelId,
  fullPage = false,
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [focusedHotel, setFocusedHotel] = useState(null);
  const fullscreenRootRef = useRef(null);
  const searchInputRef = useRef(null);
  const lastSearchAt = useRef(0);
  const activeRequest = useRef(null);
  const searchEnabled = Boolean(onPick);
  const mapHotels = useMemo(
    () => hotels.filter((hotel) => valid(hotel.coordinates)),
    [hotels],
  );

  useEffect(() => {
    if (!selectedHotelId) return;
    const selectedHotel = mapHotels.find((hotel) => String(hotel.id || hotel._id) === String(selectedHotelId));
    setFocusedHotel(selectedHotel || null);
  }, [mapHotels, selectedHotelId]);

  useEffect(() => () => activeRequest.current?.abort(), []);

  // Native fullscreen keeps the search input inside UniversalFormModal's focus scope.
  // Portaling to document.body made the modal's focus trap reject typing.
  useEffect(() => {
    const syncFullscreen = () => {
      setFullscreen(document.fullscreenElement === fullscreenRootRef.current);
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () =>
      document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      if (document.fullscreenElement === fullscreenRootRef.current) {
        void document.exitFullscreen();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [fullscreen]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === fullscreenRootRef.current) {
        await document.exitFullscreen();
      } else if (fullscreenRootRef.current?.requestFullscreen) {
        await fullscreenRootRef.current.requestFullscreen();
        // Keep keyboard input usable immediately after entering fullscreen.
        searchInputRef.current?.focus({ preventScroll: true });
      } else {
        setSearchMessage(
          isArabic
            ? "ملء الشاشة غير مدعوم في هذا المتصفح."
            : "Fullscreen is not supported in this browser.",
        );
      }
    } catch {
      setSearchMessage(
        isArabic
          ? "تعذر فتح ملء الشاشة. تحقق من أذونات المتصفح."
          : "Unable to enter fullscreen. Check browser permissions.",
      );
    }
  };

  const cancelPendingSearch = () => {
    activeRequest.current?.abort();
    activeRequest.current = null;
    setSearching(false);
  };

  const applyCoordinates = (coordinates) => {
    cancelPendingSearch();
    onPick?.(coordinates);
    setResults([]);
    setSearchMessage("");
  };

  const searchLocation = async () => {
    const value = query.trim();
    if (!value) return;

    const directCoordinates =
      parseCoordinates(value) || extractGoogleMapCoordinates(value);
    if (directCoordinates) {
      applyCoordinates(directCoordinates);
      return;
    }

    if (/^https?:\/\/maps\.app\.goo\.gl(?:\/|$)/i.test(value)) {
      setResults([]);
      setSearchMessage(
        isArabic
          ? "الرابط المختصر لا يمكن تحويله بأمان هنا. ألصق رابط Google Maps الكامل أو الإحداثيات."
          : "This short link cannot be resolved safely here. Paste the full Google Maps URL or coordinates.",
      );
      return;
    }

    if (/^https?:\/\//i.test(value)) {
      setResults([]);
      setSearchMessage(
        isArabic
          ? "أدخل رابط Google Maps كاملًا يحتوي على الإحداثيات أو عنوانًا للبحث."
          : "Enter a full Google Maps URL containing coordinates or an address to search.",
      );
      return;
    }

    if (searching) return;
    if (Date.now() - lastSearchAt.current < 1100) {
      setSearchMessage(
        isArabic
          ? "انتظر ثانية قبل إعادة البحث."
          : "Please wait a second before searching again.",
      );
      return;
    }

    lastSearchAt.current = Date.now();
    const controller = new AbortController();
    activeRequest.current = controller;
    setSearching(true);
    setResults([]);
    setSearchMessage("");

    try {
      const maps = await loadGoogleMaps();
      const payload = await new maps.Geocoder().geocode({ address: value, language: isArabic ? "ar" : "en" });
      if (controller.signal.aborted) return;
      const nextResults = (payload.results || [])
        .map((item) => ({
          label: item.formatted_address,
          coordinates: { lat: item.geometry.location.lat(), lng: item.geometry.location.lng() },
        }))
        .filter((item) => valid(item.coordinates));
      setResults(nextResults);
      if (!nextResults.length)
        setSearchMessage(
          isArabic
            ? "لم يتم العثور على موقع مطابق."
            : "No matching location was found.",
        );
    } catch (error) {
      if (error.name !== "AbortError" && !controller.signal.aborted) {
        try {
          const response = await fetch(
            `https://nominatim.openstreetmap.org/search?${new URLSearchParams({
              format: "jsonv2",
              limit: "5",
              accept_language: isArabic ? "ar" : "en",
              q: value,
            }).toString()}`,
            { headers: { Accept: "application/json" } },
          );
          if (!response.ok) throw new Error("NOMINATIM_FAILED");
          const payload = await response.json();
          const nextResults = (Array.isArray(payload) ? payload : [])
            .map((item) => ({
              label: item.display_name,
              coordinates: { lat: Number(item.lat), lng: Number(item.lon) },
            }))
            .filter((item) => valid(item.coordinates));
          if (nextResults.length) {
            setResults(nextResults);
            setSearchMessage("");
          } else {
            setSearchMessage(
              isArabic
                ? "لم يتم العثور على موقع مطابق."
                : "No matching location was found.",
            );
          }
        } catch {
          setSearchMessage(
            isArabic
              ? "تعذر البحث عن الموقع الآن. أدخل الإحداثيات أو حاول لاحقًا."
              : "Location search is unavailable. Enter coordinates or try later.",
          );
        }
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setSearching(false);
      }
    }
  };

  const content = (
    <div
      ref={fullscreenRootRef}
      className={
        fullscreen
          ? "flex h-screen w-screen flex-col bg-surface p-3 sm:p-5"
          : "space-y-3"
      }
      dir={isArabic ? "rtl" : "ltr"}
    >
      {searchEnabled && (
        // Deliberately NOT a <form>: HotelMap lives inside UniversalForm.
        <div className="flex flex-wrap gap-2" role="search">
          <input
            ref={searchInputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              event.stopPropagation();
              void searchLocation();
            }}
            className="min-w-0 flex-1 rounded-app border border-line bg-surface px-3 py-2 text-sm"
            placeholder={
              isArabic
                ? "عنوان، رابط Google Maps، أو lat,lng"
                : "Address, Google Maps URL, or lat,lng"
            }
            aria-label={
              isArabic ? "البحث عن موقع الفندق" : "Search hotel location"
            }
          />
          <button
            type="button"
            onClick={() => void searchLocation()}
            disabled={searching}
            className="inline-flex items-center gap-2 rounded-app bg-primary px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            <Search size={16} aria-hidden="true" />
            {searching
              ? isArabic
                ? "جارٍ البحث"
                : "Searching"
              : isArabic
                ? "بحث"
                : "Search"}
          </button>
        </div>
      )}
      {searchMessage && (
        <p role="alert" className="m-0 text-sm text-danger">
          {searchMessage}
        </p>
      )}
      {results.length > 0 && (
        <div
          className="max-h-36 overflow-y-auto rounded-app border border-line bg-surface"
          role="listbox"
          aria-label={isArabic ? "نتائج الموقع" : "Location results"}
        >
          {results.map((result) => (
            <button
              key={`${result.coordinates.lat},${result.coordinates.lng}`}
              type="button"
              role="option"
              aria-selected={false}
              className="block w-full border-b border-line px-3 py-2 text-start text-sm last:border-b-0 hover:bg-surface-muted"
              onClick={() => applyCoordinates(result.coordinates)}
            >
              {result.label}
            </button>
          ))}
        </div>
      )}
      <div className={fullscreen ? "relative min-h-0 flex-1" : fullPage ? "relative h-[80vh]" : "relative h-80"}>
        {onPick ? <MapCanvas
          hotels={mapHotels}
          onPick={onPick}
          selectedCoordinates={selectedCoordinates}
          isArabic={isArabic}
          onHotelFocus={setFocusedHotel}
          onSelectHotel={onSelectHotel}
          selectedHotelId={selectedHotelId}
        /> : <PublicMapCanvas hotels={mapHotels} isArabic={isArabic} onDetails={onDetails} />}
        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          className="absolute end-3 top-3 z-[500] inline-flex items-center gap-2 rounded-app bg-surface px-3 py-2 text-sm font-medium shadow-app"
          aria-label={
            fullscreen
              ? isArabic
                ? "إنهاء ملء الشاشة"
                : "Exit fullscreen"
              : isArabic
                ? "ملء الشاشة"
                : "Fullscreen"
          }
        >
          {fullscreen ? (
            <Minimize2 size={17} aria-hidden="true" />
          ) : (
            <Maximize2 size={17} aria-hidden="true" />
          )}
          {fullscreen
            ? isArabic
              ? "إنهاء ملء الشاشة"
              : "Exit fullscreen"
            : isArabic
              ? "ملء الشاشة"
              : "Fullscreen"}
        </button>
      </div>
      {focusedHotel && mapHotels.some((hotel) => String(hotel.id || hotel._id) === String(focusedHotel.id || focusedHotel._id)) && <div className="rounded-xl border border-line bg-surface p-3" dir={isArabic ? "rtl" : "ltr"}>
        {focusedHotel.image && <img src={formatImagePath(focusedHotel.image)} alt={isArabic ? focusedHotel.nameAr : focusedHotel.nameEn} className="h-24 w-full rounded object-cover sm:w-48" />}
        <strong>{(isArabic ? focusedHotel.nameAr : focusedHotel.nameEn) || focusedHotel.nameEn || focusedHotel.nameAr}</strong>
        {focusedHotel.stars != null && focusedHotel.stars !== "" && <div>{focusedHotel.stars} ★</div>}
        {onSelectHotel && <button type="button" onClick={() => onSelectHotel(focusedHotel)} className="me-2 rounded-app bg-primary px-3 py-2 text-sm text-white">{isArabic ? "اختيار الفندق" : "Select hotel"}</button>}
        {onDetails && <button type="button" onClick={() => onDetails(focusedHotel)} className="rounded-app border border-line px-3 py-2 text-sm">{isArabic ? "عرض التفاصيل" : "View details"}</button>}
        <LocationActions coordinates={focusedHotel.coordinates} isArabic={isArabic} name={isArabic ? focusedHotel.nameAr : focusedHotel.nameEn} />
      </div>}
      {searchEnabled && valid(selectedCoordinates) && (
        <LocationActions
          coordinates={selectedCoordinates}
          isArabic={isArabic}
        />
      )}
    </div>
  );

  return content;
}
