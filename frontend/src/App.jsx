import { Fragment, forwardRef, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import logoImg from "./assets/logo.png";
import L from "leaflet";
import {
  Activity,
  ArrowRight,
  ArrowUpDown,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Clock3,
  Compass,
  Crosshair,
  Droplets,
  ExternalLink,
  Gauge,
  Info,
  Layers,
  ListOrdered,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Menu,
  Pause,
  Play,
  Printer,
  RefreshCw,
  Route as RouteIcon,
  Scale,
  Search,
  Share2,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Sun,
  Thermometer,
  Timer,
  TriangleAlert,
  Truck,
  Wind,
  X,
  Zap,
} from "lucide-react";
import heroImg from "./assets/hero-global-logistics.webp";
import heroMobileImg from "./assets/hero-mobile.jpeg";
import {
  API,
  APP,
  CHECKPOINT_INTERVALS,
  DATA_SOURCES,
  DEFAULT_INTERVAL,
  DEFAULT_LOAD_LB,
  HEATMAP_PLAY_MS,
  LOADING_STEPS,
  LOAD_PRESETS,
  LOAD_RULES,
  MAP_INITIAL_VIEW,
  MAP_TILES,
  MAX_LOAD_LB,
  RANKING_RULES,
  RISK_LEVELS,
  RISK_RULE_TABLE,
  SAMPLE_TRIPS,
  STORAGE,
  riskFor,
  weatherForCode,
} from "./constants";

/* ------------------------------------------------------------------ *
 * Formatting & small utilities
 * ------------------------------------------------------------------ */

const cn = (...values) => values.filter(Boolean).join(" ");
const pad = (value) => String(value).padStart(2, "0");
const NUM = new Intl.NumberFormat("en-US");

function formatNumber(value, digits = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return NUM.format(digits === 0 ? Math.round(number) : Number(number.toFixed(digits)));
}

const formatMiles = (value) => `${formatNumber(value)} mi`;

function formatDuration(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}

function formatClock(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function formatDayTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatShortDay(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric" });
}

function toLocalInput(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultDeparture() {
  const date = new Date(Date.now() + 6 * 3600 * 1000);
  date.setMinutes(0, 0, 0);
  date.setHours(date.getHours() + 1);
  return toLocalInput(date);
}

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return `rgba(34, 197, 94, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function readStoredForm() {
  try {
    const raw = localStorage.getItem(STORAGE.form);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Shared presentational pieces
 * ------------------------------------------------------------------ */

const WEATHER_ICONS = {
  sun: Sun,
  "cloud-sun": CloudSun,
  cloud: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  snow: CloudSnow,
  storm: CloudLightning,
};

function WeatherIcon({ code, size = 18, className }) {
  const condition = weatherForCode(code);
  const Icon = WEATHER_ICONS[condition.icon] || Cloud;
  return <Icon size={size} className={className} aria-label={condition.label} />;
}

function Spinner({ size = 16, className }) {
  return <Loader2 size={size} className={cn("spin", className)} aria-hidden="true" />;
}

function RiskPill({ level, label, size = "md" }) {
  const risk = riskFor(level);
  return (
    <span
      className={cn("risk-pill", `risk-pill-${size}`)}
      style={{ color: risk.ink, background: risk.soft, borderColor: risk.softStrong }}
    >
      <span className="risk-dot" style={{ background: risk.fill }} />
      {label || risk.label}
    </span>
  );
}

function RiskStrip({ summary, height = 8 }) {
  const total = Math.max(Number(summary?.total_miles) || 0, 1);
  return (
    <div className="risk-strip" style={{ height }} aria-label="Miles by risk level">
      {RISK_LEVELS.map((risk) => {
        const miles = Number(summary?.level_miles?.[risk.key] || 0);
        if (miles <= 0) return null;
        return (
          <span
            key={risk.key}
            style={{ width: `${(miles / total) * 100}%`, background: risk.fill }}
            title={`${risk.label}: ${formatMiles(miles)}`}
          />
        );
      })}
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone }) {
  return (
    <div className={cn("stat", tone && `stat-${tone}`)}>
      {Icon ? <Icon size={16} aria-hidden="true" /> : null}
      <div>
        <span className="stat-label">{label}</span>
        <strong className="stat-value">{value}</strong>
      </div>
    </div>
  );
}

function Toast({ toast, onClose }) {
  if (!toast) return null;
  return (
    <div className={cn("toast", toast.tone === "error" && "toast-error")} role="status">
      {toast.tone === "error" ? <TriangleAlert size={17} /> : <CheckCircle2 size={17} />}
      <span>{toast.message}</span>
      <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss">
        <X size={14} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Place autocomplete
 * ------------------------------------------------------------------ */

const DEFAULT_CITY_SUGGESTIONS = [
  { id: "default-chicago", label: "Chicago, Illinois, US", context: "Illinois, US", latitude: 41.8781, longitude: -87.6298 },
  { id: "default-dallas", label: "Dallas, Texas, US", context: "Texas, US", latitude: 32.7767, longitude: -96.797 },
  { id: "default-atlanta", label: "Atlanta, Georgia, US", context: "Georgia, US", latitude: 33.749, longitude: -84.388 },
  { id: "default-denver", label: "Denver, Colorado, US", context: "Colorado, US", latitude: 39.7392, longitude: -104.9903 },
  { id: "default-los-angeles", label: "Los Angeles, California, US", context: "California, US", latitude: 34.0522, longitude: -118.2437 },
  { id: "default-seattle", label: "Seattle, Washington, US", context: "Washington, US", latitude: 47.6062, longitude: -122.3321 },
];

function PlaceInput({
  id,
  label,
  icon: Icon,
  value,
  selectedLabel,
  placeholder,
  onChange,
  onSelect,
  autoFocus,
}) {
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(-1);
  const [message, setMessage] = useState("");
  const boxRef = useRef(null);
  const lastQueryRef = useRef("");
  const requestRef = useRef(0);

  const runSearch = async (query) => {
    const q = (query || "").trim();
    if (q.length < 2 || q === selectedLabel) {
      setResults([]);
      setLoading(false);
      setMessage("");
      setOpen(false);
      return;
    }
    const requestId = ++requestRef.current;
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch(`${API.geocode}?q=${encodeURIComponent(q)}&limit=6`);
      if (!response.ok) throw new Error("Search unavailable");
      const data = await response.json();
      if (requestId !== requestRef.current) return;
      const list = Array.isArray(data.results) ? data.results : [];
      lastQueryRef.current = q;
      setResults(list);
      setOpen(true);
      setActive(-1);
      setMessage(list.length === 0 ? "Sorry Result not found" : "");
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setResults([]);
      setOpen(true);
      setMessage("Location search is unavailable - you can enter lat,lng instead.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    const query = (value || "").trim();
    if (!query) {
      setResults(DEFAULT_CITY_SUGGESTIONS);
      setLoading(false);
      setMessage("");
      lastQueryRef.current = "";
      return undefined;
    }
    if (query.length < 2 || query === selectedLabel) {
      setResults([]);
      setLoading(false);
      setMessage("");
      lastQueryRef.current = "";
      return undefined;
    }
    // If we already have results for this exact query, just keep them ready.
    if (lastQueryRef.current === query && results.length > 0) return undefined;
    const timer = setTimeout(() => {
      runSearch(query);
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, selectedLabel]);

  useEffect(() => {
    const onDocClick = (event) => {
      if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const choose = (place) => {
    onSelect(place);
    setOpen(false);
    setResults([]);
    setActive(-1);
    setMessage("");
    lastQueryRef.current = place?.label || "";
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!open || results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (current + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (current <= 0 ? results.length - 1 : current - 1));
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(results[active]);
    }
  };

  const showSuggestions = () => {
    const query = (value || "").trim();
    if (!query) {
      setResults(DEFAULT_CITY_SUGGESTIONS);
      setMessage("");
      setActive(-1);
      setOpen(true);
      return;
    }
    if (query.length < 2 || query === selectedLabel) return;
    if (results.length > 0 && lastQueryRef.current === query) {
      setOpen(true);
      return;
    }
    setOpen(true);
    runSearch(query);
  };

  return (
    <div className="field place-field" ref={boxRef}>
      <label className="field-label" htmlFor={id}>
        {label} <span className="req-star" aria-hidden="true">*</span>
      </label>
      <div className={cn("input-wrap", open && (results.length > 0 || (!!message && !loading)) && "input-wrap-open")}>
        {Icon ? <Icon size={17} className="input-icon" aria-hidden="true" /> : null}
        <input
          id={id}
          className="text-input"
          type="text"
          autoComplete="off"
          spellCheck="false"
          placeholder={placeholder}
          value={value}
          autoFocus={autoFocus}
          onChange={(event) => {
            const next = event.target.value;
            onChange(next);
            if (!next.trim()) {
              setResults(DEFAULT_CITY_SUGGESTIONS);
              setMessage("");
              setActive(-1);
              setOpen(true);
            } else {
              setOpen(true);
            }
          }}
          onFocus={showSuggestions}
          onClick={showSuggestions}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-autocomplete="list"
          aria-controls={`${id}-listbox`}
        />
        {loading ? <Spinner size={16} className="input-trailing" /> : null}
        {!loading && value ? (
          <button
            type="button"
            className="input-clear"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => {
              onChange("");
              onSelect(null);
              setResults([]);
              setOpen(false);
              setMessage("");
              lastQueryRef.current = "";
            }}
          >
            <X size={14} />
          </button>
        ) : null}
      </div>
      {open && results.length > 0 ? (
        <ul className="suggestions" id={`${id}-listbox`} role="listbox">
          {results.map((place, index) => (
            <li key={`${place.id}-${place.latitude}-${place.longitude}`} role="option" aria-selected={index === active}>
              <button
                type="button"
                className={cn("suggestion", index === active && "suggestion-active")}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(place)}
              >
                <MapPin size={15} className="suggestion-icon" />
                <span>
                  <strong>{place.label}</strong>
                  {place.context ? <small>{place.context}</small> : null}
                </span>
                <span className="suggestion-coords">
                  {Number(place.latitude).toFixed(2)}, {Number(place.longitude).toFixed(2)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {message ? <span className="field-hint field-hint-warn">{message}</span> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Planner form
 * ------------------------------------------------------------------ */

function PlannerForm({
  form,
  setForm,
  onSubmit,
  loading,
  onSample,
  onLocate,
  locating,
  showTitle = true,
}) {
  const originId = useId();
  const destinationId = useId();
  const departureId = useId();
  const loadId = useId();
  const now = useMemo(() => new Date(), []);
  const minDeparture = toLocalInput(new Date(now.getTime() + 60 * 1000));
  const maxDeparture = toLocalInput(new Date(now.getTime() + APP.maxDepartureDays * 86400 * 1000));

  const update = (patch) => setForm((current) => ({ ...current, ...patch }));

  const updatePlace = (which, text, place) => {
    setForm((current) => ({
      ...current,
      [which]: {
        text,
        place: place === undefined ? (current[which].place?.label === text ? current[which].place : null) : place,
      },
    }));
  };

  const swap = () => {
    setForm((current) => ({
      ...current,
      origin: current.destination,
      destination: current.origin,
    }));
  };

  const canSubmit = Boolean(
    form.origin.text.trim() &&
    form.destination.text.trim() &&
    form.departure &&
    !String(form.departure).endsWith("T00:00") &&
    String(form.loadLb).trim() !== "" &&
    Number(String(form.loadLb).replace(/,/g, "")) > 0
  );

  return (
    <form
      className="planner"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      aria-label="Trip planner"
    >
      <div className="planner-head">
        <div>
          {showTitle ? <h2 className="planner-title">Plan a weather-safe run</h2> : <span />}
        </div>
        <button type="button" className="btn btn-ghost planner-locate" onClick={onLocate} disabled={loading || locating} aria-label="Use my location" title="Use my location">
          {locating ? <Spinner size={15} /> : <LocateFixed size={16} />}
          <span className="planner-locate-text">Use my location</span>
        </button>
      </div>

      <div className="planner-grid">
        <div className="route-fields">
          <PlaceInput
            id={originId}
            label="Origin"
            icon={CircleDot}
            value={form.origin.text}
            selectedLabel={form.origin.place?.label}
            placeholder="e.g. Chicago, IL"
            onChange={(text) => updatePlace("origin", text)}
            onSelect={(place) => updatePlace("origin", place?.label || "", place)}
          />
          <button type="button" className="swap-btn" onClick={swap} title="Swap origin and destination" aria-label="Swap origin and destination">
            <ArrowUpDown size={15} />
          </button>
          <PlaceInput
            id={destinationId}
            label="Destination"
            icon={MapPin}
            value={form.destination.text}
            selectedLabel={form.destination.place?.label}
            placeholder="e.g. Dallas, TX"
            onChange={(text) => updatePlace("destination", text)}
            onSelect={(place) => updatePlace("destination", place?.label || "", place)}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor={departureId}>
            Departure <span className="field-optional">local time</span> <span className="req-star" aria-hidden="true">*</span>
          </label>
          <div className="input-wrap">
            <CalendarClock size={17} className="input-icon" aria-hidden="true" />
            <input
              id={departureId}
              className="text-input"
              type="datetime-local"
              value={form.departure}
              min={minDeparture}
              max={maxDeparture}
              onChange={(event) => update({ departure: event.target.value })}
              required
            />
          </div>
          <span className="field-hint">Next {APP.maxDepartureDays} days of hourly forecast</span>
        </div>

        <div className="field load-field">
          <label className="field-label" htmlFor={loadId}>
            <Scale size={14} /> Load weight <span className="req-star" aria-hidden="true">*</span>
          </label>
          <div className="input-wrap">
            <input
              id={loadId}
              className="text-input load-input"
              type="number"
              min="1"
              max={MAX_LOAD_LB}
              step="1"
              inputMode="numeric"
              value={form.loadLb}
              onChange={(event) => update({ loadLb: event.target.value })}
              required
            />
            <span className="input-suffix">lb</span>
          </div>
        </div>

        <div className="field">
          <span className="field-label">
            <Gauge size={14} /> Weather sampling <span className="req-star" aria-hidden="true">*</span>
          </span>
          <div className="segmented" role="group" aria-label="Checkpoint interval">
            {CHECKPOINT_INTERVALS.map((interval) => (
              <button
                key={interval}
                type="button"
                className={cn("segment", Number(form.interval) === interval && "segment-active")}
                onClick={() => update({ interval })}
              >
                {interval} mi
              </button>
            ))}
          </div>
          <span className="field-hint">Weather at each checkpoint ETA</span>
        </div>
      </div>

      <div className="planner-actions">
        <button type="submit" className="btn btn-primary plan-btn" disabled={loading || !canSubmit}>
          {loading ? <Spinner size={17} /> : <Search size={17} />}
          {loading ? "Searching..." : "Search"}
        </button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ *
 * Canvas heat layer + Leaflet map
 * ------------------------------------------------------------------ */

const HeatLayer = L.Layer.extend({
  initialize(options = {}) {
    this._cells = [];
    this._index = 0;
    this._opacity = options.opacity ?? 0.92;
  },

  setData(cells, index) {
    this._cells = Array.isArray(cells) ? cells : [];
    this._index = Number(index) || 0;
    if (this._map) this._draw();
    return this;
  },

  onAdd(map) {
    this._map = map;
    this._canvas = L.DomUtil.create("canvas", "storm-heatmap");
    this._canvas.setAttribute("aria-hidden", "true");
    map.getPanes().overlayPane.appendChild(this._canvas);
    map.on("move zoom resize viewreset", this._reset, this);
    this._reset();
  },

  onRemove(map) {
    map.off("move zoom resize viewreset", this._reset, this);
    if (this._canvas) this._canvas.remove();
    this._canvas = null;
    this._map = null;
  },

  _reset() {
    const map = this._map;
    const canvas = this._canvas;
    if (!map || !canvas) return;
    const size = map.getSize();
    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(size.x * ratio));
    canvas.height = Math.max(1, Math.round(size.y * ratio));
    canvas.style.width = `${size.x}px`;
    canvas.style.height = `${size.y}px`;
    canvas.style.opacity = this._opacity;
    this._draw();
  },

  _draw() {
    const map = this._map;
    const canvas = this._canvas;
    if (!map || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const size = map.getSize();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    if (this._cells.length === 0) return;

    const zoom = map.getZoom();
    const radius = Math.max(12, Math.min(30, 12 + (zoom - 3) * 3.6));
    const index = this._index;

    for (const cell of this._cells) {
      const level = cell.levels?.[index];
      if (level === null || level === undefined) continue;
      const point = map.latLngToContainerPoint([cell.lat, cell.lon]);
      if (
        point.x < -radius ||
        point.y < -radius ||
        point.x > size.x + radius ||
        point.y > size.y + radius
      ) {
        continue;
      }
      const risk = riskFor(level);
      const grow = level >= 3 ? 1.1 : 1;
      const r = radius * grow;
      const gradient = ctx.createRadialGradient(point.x, point.y, 0, point.x, point.y, r);
      gradient.addColorStop(0, hexToRgba(risk.fill, level >= 3 ? 0.46 : 0.36));
      gradient.addColorStop(0.5, hexToRgba(risk.fill, level >= 3 ? 0.24 : 0.16));
      gradient.addColorStop(1, hexToRgba(risk.fill, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  },
});

function checkpointPopup(route, checkpoint) {
  const risk = checkpoint.risk || {};
  const weather = checkpoint.weather || {};
  const riskMeta = riskFor(risk.level);
  const condition = weatherForCode(weather.weather_code);
  const drivers = (risk.drivers || [])
    .filter((driver) => driver.level > 0)
    .map((driver) => `<span class="popup-chip" style="color:${riskFor(driver.level).ink};background:${riskFor(driver.level).soft}">${escapeHtml(driver.label)} ${escapeHtml(driver.value)} ${escapeHtml(driver.unit)}</span>`)
    .join("");
  return `
    <div class="storm-popup">
      <div class="popup-top">
        <span class="popup-route" style="color:${route.color}">${escapeHtml(route.name)}</span>
        <span class="popup-mile">Mile ${formatNumber(checkpoint.distance_miles)}</span>
      </div>
      <div class="popup-risk" style="color:${riskMeta.ink};background:${riskMeta.soft}">
        <span style="background:${riskMeta.fill}"></span>${escapeHtml(risk.label || riskMeta.label)} risk
      </div>
      <div class="popup-weather">
        <strong>${escapeHtml(condition.label)}</strong>
        <span>${formatClock(checkpoint.eta)} · ${formatNumber(weather.temp_f)}°F</span>
      </div>
      <div class="popup-grid">
        <span>Wind <strong>${formatNumber(weather.wind_mph)} mph</strong></span>
        <span>Gusts <strong>${formatNumber(weather.gust_mph)} mph</strong></span>
        <span>Rain <strong>${Number(weather.rain_in || 0).toFixed(2)} in/hr</strong></span>
        <span>Snow <strong>${Number(weather.snow_in || 0).toFixed(2)} in/hr</strong></span>
      </div>
      ${drivers ? `<div class="popup-drivers">${drivers}</div>` : ""}
    </div>`;
}

function RouteMap({ plan, activeRouteId, onSelectRoute, heatIndex, heatVisible }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileRef = useRef(null);
  const routeLayerRef = useRef(null);
  const checkpointLayerRef = useRef(null);
  const heatLayerRef = useRef(null);
  const onSelectRef = useRef(onSelectRoute);

  useEffect(() => {
    onSelectRef.current = onSelectRoute;
  }, [onSelectRoute]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    const map = L.map(containerRef.current, {
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
      worldCopyJump: true,
      scrollWheelZoom: true,
    });
    map.setView(MAP_INITIAL_VIEW.center, MAP_INITIAL_VIEW.zoom);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.control.scale({ position: "bottomright", imperial: true, metric: false, maxWidth: 120 }).addTo(map);
    const tiles = L.tileLayer(MAP_TILES.light, {
      attribution: MAP_TILES.attribution,
      maxZoom: MAP_TILES.maxZoom || 18,
      maxNativeZoom: MAP_TILES.maxNativeZoom || 18,
      detectRetina: false,
    }).addTo(map);

    const routeLayer = L.layerGroup().addTo(map);
    const checkpointLayer = L.layerGroup().addTo(map);
    const heatLayer = new HeatLayer().addTo(map);

    mapRef.current = map;
    tileRef.current = tiles;
    routeLayerRef.current = routeLayer;
    checkpointLayerRef.current = checkpointLayer;
    heatLayerRef.current = heatLayer;

    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      routeLayerRef.current = null;
      checkpointLayerRef.current = null;
      heatLayerRef.current = null;
    };
  }, []);



  useEffect(() => {
    const map = mapRef.current;
    const routeLayer = routeLayerRef.current;
    const checkpointLayer = checkpointLayerRef.current;
    if (!map || !routeLayer || !checkpointLayer) return;

    routeLayer.clearLayers();
    checkpointLayer.clearLayers();
    if (!plan || !Array.isArray(plan.routes)) return;

    const ordered = [...plan.routes].sort((a, b) => {
      if (a.id === activeRouteId) return 1;
      if (b.id === activeRouteId) return -1;
      return (b.rank || 0) - (a.rank || 0);
    });

    for (const route of ordered) {
      const isActive = route.id === activeRouteId;
      const geometry = Array.isArray(route.geometry) ? route.geometry : [];
      if (geometry.length === 0) continue;

      if (isActive) {
        L.polyline(geometry, {
          color: route.color || "#0F766E",
          weight: 11,
          opacity: 0.18,
          lineJoin: "round",
          lineCap: "round",
        }).addTo(routeLayer);
      }

      const line = L.polyline(geometry, {
        color: route.color || "#0F766E",
        weight: isActive ? 5.5 : 3.5,
        opacity: isActive ? 0.98 : 0.42,
        lineJoin: "round",
        lineCap: "round",
      }).addTo(routeLayer);
      line.on("click", () => onSelectRef.current?.(route.id));

      if (isActive) {
        line.bindTooltip(
          `${escapeHtml(route.name)} · ${formatMiles(route.distance_miles)}`,
          { sticky: true, direction: "top", className: "route-tooltip" }
        );
      }

      const checkpoints = route.checkpoints || [];
      checkpoints.forEach((checkpoint, index) => {
        const risk = checkpoint.risk || {};
        const level = Number(risk.level) || 0;
        const isImportant = level >= 2;
        const isEndpoint = index === 0 || index === checkpoints.length - 1;
        const showMarker = isActive ? (isEndpoint || isImportant || index % 2 === 0) : (isEndpoint || isImportant);
        if (!showMarker) return;

        const marker = L.circleMarker([checkpoint.lat, checkpoint.lon], {
          radius: isActive ? (isImportant ? 4.2 : 3.2) : (isImportant ? 3.2 : 2.2),
          color: isActive ? "#ffffff" : riskFor(level).fill,
          weight: isActive ? 1.25 : 0.5,
          fillColor: riskFor(level).fill,
          fillOpacity: isActive ? (isImportant ? 0.98 : 0.72) : 0.45,
          opacity: isActive ? 1 : 0.55,
        });
        marker.bindPopup(checkpointPopup(route, checkpoint), {
          maxWidth: 280,
          className: "storm-popup-wrap",
          closeButton: true,
        });
        marker.on("click", () => onSelectRef.current?.(route.id));
        marker.addTo(checkpointLayer);
      });
    }

    const origin = plan.meta?.origin;
    const destination = plan.meta?.destination;
    const endpointIcon = (text, type) =>
      L.divIcon({
        className: "endpoint-icon-wrap",
        html: `<span class="endpoint-icon endpoint-${type}">${escapeHtml(text)}</span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
    if (origin?.latitude != null) {
      L.marker([origin.latitude, origin.longitude], {
        icon: endpointIcon("A", "origin"),
        zIndexOffset: 900,
      })
        .bindTooltip(plan.meta.origin_label || "Origin", { direction: "top", offset: [0, -12] })
        .addTo(routeLayer);
    }
    if (destination?.latitude != null) {
      L.marker([destination.latitude, destination.longitude], {
        icon: endpointIcon("B", "destination"),
        zIndexOffset: 900,
      })
        .bindTooltip(plan.meta.destination_label || "Destination", { direction: "top", offset: [0, -12] })
        .addTo(routeLayer);
    }

    const bounds = L.latLngBounds([]);
    for (const route of plan.routes) {
      for (const point of route.geometry || []) bounds.extend(point);
    }
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [38, 38], maxZoom: 8 });
    }
  }, [plan, activeRouteId]);

  useEffect(() => {
    if (!heatLayerRef.current) return;
    const cells = heatVisible && plan?.heatmap?.cells ? plan.heatmap.cells : [];
    heatLayerRef.current.setData(cells, heatIndex);
  }, [plan, heatIndex, heatVisible]);

  return (
    <div className="map-wrap">
      <div ref={containerRef} className="route-map" role="application" aria-label="Route weather map" />
      <div className="map-legend" aria-label="Risk legend">
        <span className="map-legend-title">
          <Layers size={13} /> Risk
        </span>
        {RISK_LEVELS.map((risk) => (
          <span key={risk.key} className="legend-item">
            <span style={{ background: risk.fill }} /> {risk.label}
          </span>
        ))}
      </div>
      <div className="map-source">OSRM routing · Open-Meteo forecast · CARTO tiles</div>
    </div>
  );
}

function MapCard({
  plan,
  activeRoute,
  activeRouteId,
  onSelectRoute,
  heatIndex,
  setHeatIndex,
  playing,
  setPlaying,
  onShare,
  onPrint,
}) {
  const [heatVisible, setHeatVisible] = useState(true);
  const hourCount = plan.heatmap?.hour_count || 49;
  const summary = plan.heatmap?.hour_summary?.[Math.min(heatIndex, hourCount - 1)];
  const maxRisk = riskFor(summary?.max_level || 0);
  const selectedTime = plan.heatmap?.hour_summary?.[Math.min(heatIndex, hourCount - 1)]?.time;

  useEffect(() => {
    if (!playing) return undefined;
    const timer = setInterval(() => {
      setHeatIndex((current) => (current + 1) % Math.max(1, hourCount));
    }, HEATMAP_PLAY_MS);
    return () => clearInterval(timer);
  }, [playing, hourCount, setHeatIndex]);

  return (
    <section className="card map-card" aria-label="Route map and corridor weather">
      <div className="card-head map-head">
        <div>
          <h3>Three corridors, checkpoint by checkpoint</h3>
        </div>
        <div className="map-actions map-actions-top">
          <button type="button" className="icon-btn" onClick={onShare} title="Copy share link" aria-label="Copy share link">
            <Share2 size={16} />
          </button>
          <button type="button" className="btn btn-soft btn-small print-btn" onClick={onPrint} title="Print" aria-label="Print">
            <Printer size={15} /> Print
          </button>
        </div>
      </div>

      <RouteMap
        plan={plan}
        activeRouteId={activeRouteId}
        onSelectRoute={onSelectRoute}
        heatIndex={heatIndex}
        heatVisible={heatVisible}
      />

      <div className="map-bottom-actions">
        <button
          type="button"
          className={cn("btn btn-soft btn-small", heatVisible && "btn-soft-active")}
          onClick={() => setHeatVisible((value) => !value)}
          aria-pressed={heatVisible}
        >
          <Layers size={15} /> Weather heat
        </button>
      </div>

      <div className="heat-controls">
        <div className="heat-top">
          <div className="heat-title">
            <span>
              <Timer size={13} /> 48-hour corridor heatmap
            </span>
            <strong>
              {heatVisible ? `Hour +${heatIndex}` : "Heat layer hidden"}
              {heatVisible ? <span className="heat-time"> · {formatDayTime(selectedTime)}</span> : null}
            </strong>
          </div>
          <div className="heat-actions">
            <button
              type="button"
              className="play-btn"
              onClick={() => {
                if (!heatVisible) setHeatVisible(true);
                setPlaying((value) => !value);
              }}
              aria-label={playing ? "Pause heatmap animation" : "Play heatmap animation"}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-small"
              onClick={() => {
                setPlaying(false);
                setHeatIndex(0);
              }}
            >
              <RefreshCw size={13} /> Reset
            </button>
          </div>
        </div>

        <input
          className="heat-slider"
          type="range"
          min="0"
          max={hourCount - 1}
          step="1"
          value={Math.min(heatIndex, hourCount - 1)}
          onChange={(event) => {
            setPlaying(false);
            setHeatIndex(Number(event.target.value));
          }}
          aria-label="Forecast hour"
        />
        <div className="heat-ticks" aria-hidden="true">
          <span>Now</span>
          <span>+12h</span>
          <span>+24h</span>
          <span>+36h</span>
          <span>+48h</span>
        </div>

        <div className="heat-summary">
          <span className="heat-chip">
            <span className="dot" style={{ background: maxRisk.fill }} />
            Peak: {maxRisk.label}
          </span>
          <span className="heat-chip">
            <TriangleAlert size={13} /> Severe cells: {summary?.severe_cells ?? 0}
          </span>
          <span className="heat-chip">
            <ShieldCheck size={13} /> No-travel cells: {summary?.no_travel_cells ?? 0}
          </span>
          <span className="heat-chip heat-chip-muted">
            <Compass size={13} /> 40-mile corridor · {plan.heatmap?.cells?.length || 0} cells
          </span>
          {!heatVisible ? (
            <button type="button" className="btn btn-link btn-small" onClick={() => setHeatVisible(true)}>
              Show heat layer
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}


/* ------------------------------------------------------------------ *
 * Results: recommendation, route cards, checkpoints, optimizer
 * ------------------------------------------------------------------ */

function RecommendationCard({ plan, onSelect }) {
  const recommendation = plan.recommendation;
  const best =
    plan.routes.find((route) => route.id === recommendation.route_id) || plan.routes[0];
  if (!best) return null;
  const summary = best.summary;

  return (
    <section className="reco-card" style={{ "--route-color": best.color }}>
      <div className="reco-accent" aria-hidden="true" />
      <div className="reco-badge">
        <ShieldCheck size={24} />
      </div>
      <div className="reco-body">
        <span>Recommended corridor</span>
        <h2>
          {best.name}
          <span className="reco-rank">Rank #{best.rank}</span>
        </h2>
        <p className="reco-headline">{recommendation.headline}</p>
        <ul className="reco-reasons">
          {recommendation.reasons.map((reason) => (
            <li key={reason}>
              <Check size={15} /> {reason}
            </li>
          ))}
        </ul>
        {recommendation.tradeoffs?.length ? (
          <div className="reco-tradeoffs">
            {recommendation.tradeoffs.map((item) => (
              <span key={item}>
                <Clock3 size={14} /> {item}
              </span>
            ))}
          </div>
        ) : null}
        {recommendation.warning ? (
          <div className="reco-warning">
            <TriangleAlert size={16} />
            Every option has no-travel miles. Check the departure optimizer below before rolling.
          </div>
        ) : null}
      </div>
      <div className="reco-side">
        <div className="reco-side-grid">
          <div>
            <span>Severe exposure</span>
            <strong>{formatMiles(summary.severe_miles)}</strong>
          </div>
          <div>
            <span>High-risk miles</span>
            <strong>{formatMiles(summary.high_miles)}</strong>
          </div>
          <div>
            <span>Average risk</span>
            <strong>
              {Number(summary.avg_risk_level).toFixed(2)} <small>/ 4</small>
            </strong>
          </div>
          <div>
            <span>Arrival</span>
            <strong className="reco-arrival">{formatClock(best.arrival)}</strong>
          </div>
        </div>
        <RiskStrip summary={summary} height={7} />
        <button type="button" className="btn btn-primary btn-small" onClick={() => onSelect(best.id)}>
          <MapPin size={15} /> Show this route
        </button>
      </div>
    </section>
  );
}

function RouteCard({ route, active, onSelect }) {
  const summary = route.summary || {};
  const risk = riskFor(summary.max_risk_level);

  const activate = () => onSelect(route.id);

  return (
    <article
      className={cn(
        "route-card",
        active && "route-card-active",
        !active && "route-card-inactive",
        route.recommended && "route-card-recommended"
      )}
      style={{ "--route-color": route.color }}
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          activate();
        }
      }}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      aria-label={`${route.name}, ${formatMiles(route.distance_miles)}, ${summary.avg_risk_label} average risk`}
    >
      <div className="route-card-top">
        <div className="route-badges">
          {route.recommended ? (
            <span className="badge badge-reco">
              <ShieldCheck size={13} /> Recommended
            </span>
          ) : null}
          {route.is_fastest ? (
            <span className="badge">
              <Zap size={13} /> Fastest
            </span>
          ) : null}
        </div>
      </div>

      <h3>{route.name}</h3>
      <p className="route-road">{route.road_summary || "Road route"}</p>

      <div className="route-stats">
        <div>
          <strong>{formatNumber(route.distance_miles)}</strong>
          <span>miles</span>
        </div>
        <div>
          <strong>{formatDuration(route.duration_minutes)}</strong>
          <span>truck time</span>
        </div>
        <div>
          <strong>{formatClock(route.arrival)}</strong>
          <span>arrival</span>
        </div>
      </div>

      <RiskStrip summary={summary} />
      <div className="route-legend-row">
        <span>{formatNumber(summary.low_miles)} low</span>
        <span>{formatNumber(summary.moderate_miles)} moderate</span>
        <span>{formatNumber(summary.high_miles)} high</span>
        <span>{formatNumber(summary.severe_miles)} severe</span>
      </div>

      <div className="route-card-foot">
        <span className="route-headline">
          <span className="risk-dot" style={{ background: risk.fill }} />
          {summary.headline}
        </span>
        <span className="route-view">
          {active ? (
            <>
              <Check size={14} /> Selected
            </>
          ) : (
            <>
              View route <ArrowRight size={14} />
            </>
          )}
        </span>
      </div>
    </article>
  );
}

function RouteCards({ plan, activeRouteId, onSelect }) {
  return (
    <section className="route-card-section" aria-label="Route comparison">
      <div className="section-heading">
        <div>
          <h2>Three ways to run it</h2>
        </div>
        <span className="muted section-note">
          Ranked by severe miles → high miles → average risk → drive time
        </span>
      </div>
      <div className="route-cards">
        {plan.routes.map((route) => (
          <RouteCard
            key={route.id}
            route={route}
            active={route.id === activeRouteId}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  );
}

function CheckpointTable({ route, interval }) {
  const checkpoints = route.checkpoints || [];
  const [criticalOnly, setCriticalOnly] = useState(false);
  const [expanded, setExpanded] = useState(() => checkpoints[0]?.mile ?? null);

  useEffect(() => {
    setExpanded((route.checkpoints || [])[0]?.mile ?? null);
    setCriticalOnly(false);
  }, [route.id]);

  const visible = criticalOnly
    ? checkpoints.filter((checkpoint) => checkpoint.risk.level >= 2)
    : checkpoints;

  return (
    <section className="card checkpoint-card" aria-label={`${route.name} checkpoints`}>
      <div className="card-head">
        <div>
          <h3>{route.name}</h3>
          <p className="card-sub">
            {checkpoints.length} samples every {interval} mi · weather at the truck ETA
          </p>
        </div>
        <button
          type="button"
          className={cn("btn btn-soft btn-small", criticalOnly && "btn-soft-active")}
          onClick={() => setCriticalOnly((value) => !value)}
          aria-pressed={criticalOnly}
        >
          <TriangleAlert size={14} /> High risk only
        </button>
      </div>

      <div className="table-scroll">
        <table className="checkpoint-table">
          <thead>
            <tr>
              <th>Mile</th>
              <th>ETA</th>
              <th>Conditions</th>
              <th>Wind</th>
              <th>Rain</th>
              <th>Snow</th>
              <th>Temp</th>
              <th>Risk</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((checkpoint) => {
              const risk = checkpoint.risk;
              const weather = checkpoint.weather;
              const riskMeta = riskFor(risk.level);
              const isOpen = expanded === checkpoint.distance_miles;
              return (
                <Fragment key={`${route.id}-${checkpoint.distance_miles}`}>
                  <tr
                    className={cn("cp-row", isOpen && "cp-row-open")}
                    style={{ "--risk": riskMeta.fill }}
                    onClick={() => setExpanded(isOpen ? null : checkpoint.distance_miles)}
                  >
                    <td className="cp-mile" data-label="Mile">
                      <div className="cp-mile-cell">
                        <span className="cp-mile-main">
                          <span className="cp-mile-mark" />
                          <span className="cp-mile-value">{formatNumber(checkpoint.distance_miles)}</span>
                          <span className="cp-mile-unit">Miles</span>
                        </span>
                        <ChevronDown size={16} className={cn("cp-row-chevron", isOpen && "cp-row-chevron-open")} aria-hidden="true" />
                      </div>
                    </td>
                    <td>{formatClock(checkpoint.eta)}</td>
                    <td>
                      <span className="condition">
                        <WeatherIcon code={weather.weather_code} size={16} />
                        {weatherForCode(weather.weather_code).label}
                      </span>
                    </td>
                    <td className={cn(Number(weather.wind_mph) >= 25 && "metric-warn")}>
                      <span className="cp-metric">{formatNumber(weather.wind_mph)} <small>mph</small></span>
                    </td>
                    <td className={cn(Number(weather.rain_in) >= 0.1 && "metric-warn")}>
                      <span className="cp-metric">{Number(weather.rain_in || 0).toFixed(2)}</span>
                    </td>
                    <td className={cn(Number(weather.snow_in) >= 0.5 && "metric-warn")}>
                      <span className="cp-metric">{Number(weather.snow_in || 0).toFixed(2)}</span>
                    </td>
                    <td>
                      <span className="cp-metric">{formatNumber(weather.temp_f)}°</span>
                    </td>
                    <td>
                      <span className="cp-metric cp-metric-risk">
                        <RiskPill level={risk.level} label={risk.label} size="sm" />
                        {risk.ice_risk ? (
                          <span className="ice-flag" title="Freezing temperatures">
                            <Snowflake size={12} />
                          </span>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                  <tr className={cn("cp-detail-row", isOpen && "cp-detail-row-open")}>
                    <td colSpan={8}>
                      <div className="cp-detail-anim" aria-hidden={!isOpen}>
                        <div className="cp-detail-anim-inner">
                          <div className="cp-detail">
                            <div className="cp-detail-grid">
                              <span>Gusts <strong>{formatNumber(weather.gust_mph)} mph</strong></span>
                              <span>Visibility <strong>{formatNumber(weather.visibility_mi, 1)} mi</strong></span>
                              <span>Precip chance <strong>{formatNumber(weather.precip_probability)}%</strong></span>
                              <span>Segment <strong>{formatMiles(checkpoint.segment_miles)}</strong></span>
                            </div>
                            <div className="cp-drivers">
                              {(risk.drivers || []).map((driver) => (
                                <span key={driver.factor} className="driver-chip" style={{ borderColor: riskFor(driver.level).fill }}>
                                  {driver.label}: {formatNumber(driver.value, driver.factor === "wind" ? 0 : 2)} {driver.unit}
                                </span>
                              ))}
                            </div>
                            {risk.notes?.length ? (
                              <ul className="cp-notes">
                                {risk.notes.map((note) => (
                                  <li key={note}>{note}</li>
                                ))}
                              </ul>
                            ) : null}
                            {risk.load_note ? <p className="cp-load-note">{risk.load_note}</p> : null}
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {visible.length === 0 ? (
          <div className="empty-inline">
            <CheckCircle2 size={18} /> No high-risk checkpoints on this route.
          </div>
        ) : null}
      </div>
      <div className="table-foot">
        <span>
          <Info size={13} /> Click a checkpoint for gusts, visibility and risk drivers.
        </span>
        <span className="muted">{visible.length} of {checkpoints.length} shown</span>
      </div>
    </section>
  );
}

function AlertsCard({ route }) {
  const alerts = route.summary?.alerts || [];
  const ice = route.summary?.ice_checkpoints || 0;

  return (
    <section className="card alerts-card" aria-label="Weather alerts">
      <div className="card-head">
        <div>
          <h3>{alerts.length ? `${alerts.length} corridor alert${alerts.length > 1 ? "s" : ""}` : "Corridor is clear"}</h3>
        </div>
        {ice > 0 ? (
          <span className="badge badge-ice">
            <Snowflake size={13} /> {ice} ice risk
          </span>
        ) : null}
      </div>

      {alerts.length ? (
        <div className="alerts-list">
          {alerts.map((alert) => {
            const risk = riskFor(alert.level);
            return (
              <div
                key={`${alert.start_mile}-${alert.end_mile}-${alert.title}`}
                className="alert-item"
                style={{ borderLeftColor: risk.fill }}
              >
                <div className="alert-top">
                  <strong>{alert.title}</strong>
                  <span className="alert-level" style={{ color: risk.ink, background: risk.soft }}>
                    {alert.level_label}
                  </span>
                </div>
                <p>{alert.message}</p>
                <div className="alert-meta">
                  <span>
                    <RouteIcon size={13} /> Mile {formatNumber(alert.start_mile)}–{formatNumber(alert.end_mile)}
                  </span>
                  <span>
                    <Clock3 size={13} /> {formatClock(alert.start_eta)}–{formatClock(alert.end_eta)}
                  </span>
                  <span>{formatMiles(alert.miles)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="all-clear">
          <div className="all-clear-icon">
            <CheckCircle2 size={22} />
          </div>
          <div>
            <strong>No moderate, high, severe, or no-travel checkpoints.</strong>
            <p>
              Every sampled point stayed below the threshold for wind, rain, snow, and
              load-adjusted wind. Still verify official DOT alerts before departure.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function OptimizerCard({ optimizer, onApplyDeparture, loading }) {
  if (!optimizer?.options?.length) return null;
  const options = optimizer.options;
  const current = options.find((option) => option.offset_hours === 0);
  const savings = optimizer.savings || {};

  return (
    <section className="card optimizer-card" aria-label="Departure optimizer">
      <div className="card-head">
        <div>
          <h3>Could a later start avoid the worst weather?</h3>
          <p className="card-sub">{optimizer.headline}</p>
        </div>
        <div className="savings-chips">
          <span>
            <strong>{formatNumber(Math.max(0, savings.severe_miles))}</strong> severe mi saved
          </span>
          <span>
            <strong>{formatNumber(Math.max(0, savings.high_miles))}</strong> high mi saved
          </span>
        </div>
      </div>

      <div className="opt-list">
        {options.map((option) => {
          const isBest = option.offset_hours === optimizer.best_offset_hours;
          const isCurrent = option.offset_hours === 0;
          const level = Math.round(option.avg_risk_level);
          const risk = riskFor(level);
          return (
            <div
              key={option.offset_hours}
              className={cn("opt-row", isBest && "opt-row-best", isCurrent && "opt-row-current")}
            >
              <div className="opt-offset">
                <strong>{isCurrent ? "As planned" : `+${option.offset_hours}h`}</strong>
                <span>{formatShortDay(option.departure)}</span>
              </div>
              <div className="opt-bar-wrap">
                <div
                  className="opt-bar"
                  style={{
                    width: `${Math.max(3, Math.min(100, (option.avg_risk_level / 4) * 100))}%`,
                    background: risk.fill,
                  }}
                />
              </div>
              <div className="opt-metrics">
                <span>{formatNumber(option.severe_miles)} severe</span>
                <span>{formatNumber(option.high_miles)} high</span>
                <span>{Number(option.avg_risk_level).toFixed(2)} avg</span>
              </div>
              <div className="opt-tags">
                {isCurrent ? <span className="badge">Current</span> : null}
                {isBest ? (
                  <span className="badge badge-reco">
                    <Sparkles size={12} /> Best
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="opt-foot">
        <button
          type="button"
          className="btn btn-primary btn-small"
          disabled={loading || optimizer.best_offset_hours === 0}
          onClick={() => onApplyDeparture(optimizer.best_departure)}
        >
          <CalendarClock size={15} />
          {optimizer.best_offset_hours === 0
            ? "Current departure is best"
            : `Re-plan for ${formatShortDay(optimizer.best_departure)}`}
        </button>
        <span className="muted">
          Uses the same corridor forecast at 2–4 hour steps. Re-planning refreshes all route weather.
        </span>
      </div>
    </section>
  );
}

function WarningsCard({ warnings }) {
  if (!warnings?.length) return null;
  return (
    <section className="card warnings-card" aria-label="Data warnings">
      <div className="card-head">
        <div>
          <span>
            <Info size={13} /> Data notes
          </span>
          <h3>What to know about this plan</h3>
        </div>
      </div>
      <ul>
        {warnings.map((warning) => (
          <li key={warning}>
            <TriangleAlert size={15} /> {warning}
          </li>
        ))}
      </ul>
    </section>
  );
}

function MethodologyCard() {
  return (
    <details className="card method-card">
      <summary>
        <span className="method-summary">
          <Info size={16} />
          <span>
            <strong>How risk is scored</strong>
            <small>Thresholds, load rules, ranking order, and data sources</small>
          </span>
        </span>
        <ChevronDown size={17} className="method-chevron" />
      </summary>
      <div className="method-body">
        <div className="method-grid">
          <div>
            <h4>Weather thresholds</h4>
            <div className="mini-rule-table">
              <div className="mini-rule-row mini-rule-head">
                <span>Metric</span>
                {RISK_LEVELS.map((risk) => (
                  <span key={risk.key} style={{ color: risk.ink }}>
                    {risk.label}
                  </span>
                ))}
              </div>
              {RISK_RULE_TABLE.map((rule) => (
                <div className="mini-rule-row" key={rule.key}>
                  <span>
                    <strong>{rule.title}</strong>
                    <small>{rule.unit}</small>
                  </span>
                  {rule.thresholds.map((threshold, index) => (
                    <span key={threshold} className="mini-threshold">
                      <span className="mini-dot" style={{ background: RISK_LEVELS[index].fill }} />
                      {threshold}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <p className="method-note">
              The overall checkpoint risk is the highest of wind, rain and snow. Gusts are
              reported but risk uses sustained wind, matching the rule set.
            </p>
          </div>

          <div>
            <h4>Load escalation</h4>
            <ul className="method-list">
              {LOAD_RULES.map((rule) => (
                <li key={rule.condition}>
                  <span className="mini-dot" style={{ background: riskFor(rule.level).fill }} />
                  <span>
                    <strong>{rule.condition}</strong>
                    <small>{rule.effect}</small>
                  </span>
                </li>
              ))}
            </ul>


            <ol className="rank-list">
              {RANKING_RULES.map((rule, index) => (
                <li key={rule}>
                  <span>{index + 1}</span>
                  {rule}
                </li>
              ))}
            </ol>
          </div>
        </div>


      </div>
    </details>
  );
}

function Results({
  plan,
  activeRouteId,
  onSelectRoute,
  heatIndex,
  setHeatIndex,
  playing,
  setPlaying,
  onShare,
  onPrint,
  onEdit,
  onApplyDeparture,
  loading,
  resultsRef,
}) {
  const activeRoute =
    plan.routes.find((route) => route.id === activeRouteId) || plan.routes[0];
  const meta = plan.meta;

  return (
    <div className="results" ref={resultsRef}>
      <div className="print-only print-brand-bar print-brand-bar-top" aria-hidden="true">
        <div className="print-brand-left">
          <img src={logoImg} alt="" className="print-brand-logo" />
          <div className="print-brand-name">
            <strong>{APP.name}</strong>
            <small>{APP.tagline}</small>
          </div>
        </div>
        <div className="print-brand-right">
          <strong>{APP.name}</strong>
          <span>Trip brief</span>
        </div>
      </div>

      <div className="results-head">
        <div className="results-title">
          <h2>
            <span>{meta.origin_label || meta.origin?.label}</span>
            <ArrowRight size={22} className="route-arrow" />
            <span>{meta.destination_label || meta.destination?.label}</span>
          </h2>
          <div className="results-facts">
            <span className="fact-chip">
              <CalendarClock size={14} /> Depart {formatDayTime(meta.departure)}
            </span>
            <span className="fact-chip">
              <Scale size={14} /> {formatNumber(meta.load_lb)} lb
            </span>
            <span className="fact-chip">
              <Gauge size={14} /> Every {meta.interval_miles} mi
            </span>
            <span className="fact-chip">
              <Activity size={14} /> {formatNumber(meta.sample_count)} samples
            </span>
            <span className="fact-chip">
              <RouteIcon size={14} /> {meta.route_count} routes
            </span>
          </div>
        </div>

      </div>

      <RouteCards plan={plan} activeRouteId={activeRouteId} onSelect={onSelectRoute} />

      <MapCard
        plan={plan}
        activeRoute={activeRoute}
        activeRouteId={activeRouteId}
        onSelectRoute={onSelectRoute}
        heatIndex={heatIndex}
        setHeatIndex={setHeatIndex}
        playing={playing}
        setPlaying={setPlaying}
        onShare={onShare}
        onPrint={onPrint}
      />

      <div className="detail-grid detail-grid-with-optimizer">
        <div className="detail-left">
          <CheckpointTable route={activeRoute} interval={meta.interval_miles} />
          <AlertsCard route={activeRoute} />
        </div>
        <OptimizerCard
          optimizer={plan.departure_optimizer}
          onApplyDeparture={onApplyDeparture}
          loading={loading}
        />
      </div>

      <WarningsCard warnings={plan.warnings} />
      <MethodologyCard />

      <div className="print-only print-brand-bar print-brand-bar-bottom" aria-hidden="true">
        <div className="print-brand-left">
          <img src={logoImg} alt="" className="print-brand-logo" />
          <div className="print-brand-name">
            <strong>{APP.name}</strong>
            <small>{APP.tagline}</small>
          </div>
        </div>
        <div className="print-brand-right">
          <strong>{APP.name}</strong>
          <span>{meta.origin_label || meta.origin?.label} to {meta.destination_label || meta.destination?.label}</span>
        </div>
      </div>
    </div>
  );
}


/* ------------------------------------------------------------------ *
 * Marketing / empty state
 * ------------------------------------------------------------------ */

const FEATURES = [
  {
    icon: RouteIcon,
    title: "Three real road routes",
    text: "OSRM alternatives, with via-point fallbacks when a corridor only returns two.",
  },
  {
    icon: Gauge,
    title: "10, 25 or 50 mile sampling",
    text: "Wind, rain, snow and visibility are read at the truck's estimated arrival time.",
  },
  {
    icon: Layers,
    title: "48-hour corridor heatmap",
    text: "A scrubable, playable forecast layer over the full recommended corridor.",
  },
  {
    icon: ShieldCheck,
    title: "Load-aware escalation",
    text: "The 30,000 lb and 40,000 lb wind rules change no-travel and severe outcomes.",
  },
];

const HOW_STEPS = [
  {
    icon: Search,
    title: "Set the run",
    text: "Origin, destination, local departure time, load weight, and checkpoint interval. Address search, city search, and lat,lng all work.",
  },
  {
    icon: Gauge,
    title: "Sample the corridor",
    text: "Each route is divided into checkpoints. The API fetches hourly forecast data once per unique point and reads it at the truck-adjusted ETA.",
  },
  {
    icon: ShieldCheck,
    title: "Rank and recommend",
    text: "Risk miles are totaled by level, then routes are ordered by severe exposure, high exposure, average risk, and finally drive time.",
  },
];

function Hero({ form, setForm, onSubmit, loading, onSample, onLocate, locating }) {
  const mediaRef = useRef(null);
  const sectionRef = useRef(null);

  useEffect(() => {
    const section = sectionRef.current;
    const media = mediaRef.current;
    if (!section || !media) return undefined;

    let raf = 0;
    const update = () => {
      raf = 0;
      const rect = section.getBoundingClientRect();
      const viewport = window.innerHeight || 1;
      const total = Math.max(rect.height - viewport * 0.15, 1);
      const scrolled = Math.min(Math.max(-rect.top, 0), total);
      const progress = scrolled / total;
      const scale = 1 + progress * 0.18;
      const shift = progress * 48;
      media.style.transform = `translate3d(0, ${shift}px, 0) scale(${scale.toFixed(4)})`;
    };

    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <section className="hero hero-full" ref={sectionRef} id="planner" aria-label="Global Logistics Corridor Comparison">
      <div className="hero-media" aria-hidden="true">
        <picture>
          <source media="(max-width: 760px)" srcSet={heroMobileImg} />
          <img
            ref={mediaRef}
            src={heroImg}
            alt=""
            className="hero-media-img"
            loading="eager"
            fetchPriority="high"
            decoding="async"
          />
        </picture>
        <div className="hero-media-overlay" />
        <div className="hero-media-glow" />
      </div>

      <div className="hero-inner hero-inner-planner">
        <div className="hero-planner-wrap">
          <PlannerForm
            form={form}
            setForm={setForm}
            onSubmit={onSubmit}
            loading={loading}
            onSample={onSample}
            onLocate={onLocate}
            locating={locating}
            showTitle={true}
          />
        </div>
      </div>
    </section>
  );
}

function FeatureStrip() {
  const [pos, setPos] = useState(12);
  const trackRef = useRef(null);

  const checkpoints = [12, 38, 62, 86];

  const updatePos = (clientX) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    const minStop = checkpoints[0];
    const maxStop = checkpoints[checkpoints.length - 1];
    const pct = Math.min(maxStop, Math.max(minStop, ((clientX - rect.left) / rect.width) * 100));
    setPos(pct);
  };

  const handleMove = (event) => {
    updatePos(event.clientX);
  };

  const handleLeave = () => {};

  return (
    <section className="feature-strip feature-strip-road" aria-label="Capabilities">
      <div className="road-stage">
        <div className="road-copy">
          <h2>Every mile checked before your truck rolls</h2>
          <p>
            StormRoute compares routes, reads weather at arrival time, and applies load-aware risk rules so dispatchers can choose with confidence.
          </p>
        </div>

        <div
          className="road-track road-track-active"
          ref={trackRef}
          onPointerMove={handleMove}
          onPointerEnter={handleMove}
          onPointerLeave={handleLeave}
          tabIndex={0}
          role="group"
          aria-label="Road track showing StormRoute capabilities"
        >
          <div className="road-asphalt">
            <div className="road-edge road-edge-top" />
            <div className="road-line" />
            <div className="road-edge road-edge-bottom" />

            {checkpoints.map((cp, index) => {
              const reached = pos >= cp - 4;
              return (
                <div
                  key={`${cp}-${index}`}
                  className={cn("road-checkpoint", reached && "road-checkpoint-reached")}
                  style={{ left: `${cp}%` }}
                  aria-hidden="true"
                >
                  <span className="road-checkpoint-dot" />
                </div>
              );
            })}

            <div className="road-runner" style={{ left: `${pos}%` }}>
              <span className="road-runner-glow" aria-hidden="true" />
              <img src={logoImg} alt="" className="road-runner-logo" draggable="false" />
            </div>
          </div>
        </div>

        <div className="road-cards road-cards-reveal">
          {FEATURES.map(({ icon: Icon, title, text }, index) => {
            const reached = pos >= checkpoints[index] - 4;
            return (
              <div
                className={cn("feature road-feature-card", reached && "road-feature-card-visible")}
                key={title}
                aria-hidden={!reached}
              >
                <span className="feature-icon">
                  <Icon size={18} />
                </span>
                <div>
                  <strong>{title}</strong>
                  <p>{text}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="info-section" id="how" aria-label="How StormRoute works">
      <div className="section-heading">
        <div>
          <h2>From address to a weather-ranked decision</h2>
        </div>
        <span className="muted section-note">
          Stateless planning · no account · forecast data refreshed on every request
        </span>
      </div>
      <div className="how-grid">
        {HOW_STEPS.map(({ icon: Icon, title, text }, index) => (
          <div className="how-card" key={title}>
            <div className="how-top">
              <span className="how-index">0{index + 1}</span>
              <span className="how-icon">
                <Icon size={19} />
              </span>
            </div>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function RiskExplainer() {
  const [openLoad, setOpenLoad] = useState(false);
  const [openRules, setOpenRules] = useState({ wind: false, rain: false, snow: false });

  const isMobileRules = () =>
    typeof window !== "undefined" && window.matchMedia && window.matchMedia("(max-width: 640px)").matches;

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(max-width: 640px)");
    const sync = () => {
      // Keep desktop/tablet always expanded; mobile starts collapsed.
      if (!mq.matches) {
        setOpenLoad(true);
        setOpenRules({ wind: true, rain: true, snow: true });
      } else {
        setOpenLoad(false);
        setOpenRules({ wind: false, rain: false, snow: false });
      }
    };
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  return (
    <section className="info-section rules-section" id="rules" aria-label="Risk rules and ranking">
      <div className="section-heading">
        <div>
          <h2>The thresholds are visible, not hidden</h2>
        </div>
        <span className="muted section-note">
          Overall checkpoint risk is the highest of wind, rain and snow, then adjusted by load
        </span>
      </div>

      <div className="rules-grid">
        {RISK_RULE_TABLE.map((rule) => {
          const isOpen = !!openRules[rule.key];
          return (
            <div className={cn("rule-card rule-card-collapsible-card", isOpen && "rule-card-open")} key={rule.key}>
              <button
                type="button"
                className="rule-card-head rule-card-head-toggle"
                onClick={() => { if (isMobileRules()) setOpenRules((prev) => ({ ...prev, [rule.key]: !prev[rule.key] })); }}
                aria-expanded={isOpen}
                aria-controls={`rule-card-${rule.key}`}
              >
                <span className="rule-icon">
                  {rule.key === "wind" ? <Wind size={18} /> : rule.key === "rain" ? <Droplets size={18} /> : <Snowflake size={18} />}
                </span>
                <div className="rule-card-head-copy">
                  <h3>{rule.title}</h3>
                  <p>{rule.unit}</p>
                </div>
                <ChevronDown size={18} className={cn("rule-card-toggle-icon", isOpen && "rule-card-toggle-icon-open")} aria-hidden="true" />
              </button>
              <div id={`rule-card-${rule.key}`} className={cn("rule-card-collapsible", isOpen && "rule-card-collapsible-open")}>
                <div className="rule-card-collapsible-inner">
                  <div className="rule-rows">
                    {rule.thresholds.map((threshold, index) => (
                      <div className="rule-row" key={threshold}>
                        <span className="rule-level">
                          <span className="mini-dot" style={{ background: RISK_LEVELS[index].fill }} />
                          {RISK_LEVELS[index].label}
                        </span>
                        <span className="rule-threshold">{threshold}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        <div className={cn("rule-card rule-card-load", openLoad && "rule-card-load-open")}>
          <button
            type="button"
            className="rule-card-head rule-card-head-toggle"
            onClick={() => { if (isMobileRules()) setOpenLoad((v) => !v); }}
            aria-expanded={openLoad}
            aria-controls="load-escalation-body"
          >
            <span className="rule-icon">
              <Scale size={18} />
            </span>
            <div className="rule-card-head-copy">
              <h3>Load escalation</h3>
              <p>Applied after the base wind level</p>
            </div>
            <ChevronDown size={18} className={cn("rule-card-toggle-icon", openLoad && "rule-card-toggle-icon-open")} aria-hidden="true" />
          </button>
          <div id="load-escalation-body" className={cn("rule-card-collapsible", openLoad && "rule-card-collapsible-open")}>
            <div className="rule-card-collapsible-inner">
              <div className="load-rule-list">
                {LOAD_RULES.map((rule) => (
                  <div className="load-rule" key={rule.condition}>
                    <span className="mini-dot" style={{ background: riskFor(rule.level).fill }} />
                    <div>
                      <strong>{rule.condition}</strong>
                      <small>{rule.effect}</small>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="ranking-strip">
        <div className="ranking-copy">
          <h3>Safety first, then the clock</h3>
          <p>
            No-travel miles count as severe exposure. A route with fewer severe miles wins
            even if it is slower — the final tie-break is truck-adjusted drive time.
          </p>
        </div>
        <ol className="ranking-list">
          {RANKING_RULES.map((rule, index) => (
            <li key={rule}>
              <span>{index + 1}</span>
              {rule}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const LoadingPanel = forwardRef(function LoadingPanel({ step }, ref) {
  return (
    <section className="loading-panel" ref={ref} aria-live="polite" aria-busy="true">
      <div className="loading-visual">
        <div className="radar">
          <span className="radar-ring" />
          <span className="radar-ring" />
          <span className="radar-ring" />
          <span className="radar-sweep" />
          <img src={logoImg} alt="" className="radar-truck" />
        </div>
        <span className="loading-tag">Working</span>
      </div>
      <div className="loading-copy">
        <h3>Fetching roads and weather along three corridors…</h3>
        <p>
          Routing, checkpoint math and hourly forecast scoring usually takes 8–20 seconds
          on a long haul.
        </p>
        <div className="loading-progress">
          <span style={{ width: `${((step + 1) / LOADING_STEPS.length) * 100}%` }} />
        </div>
        <ol className="loading-steps">
          {LOADING_STEPS.map((label, index) => (
            <li
              key={label}
              className={cn(index < step && "step-done", index === step && "step-active")}
            >
              <span className="step-mark">
                {index < step ? <Check size={13} /> : index === step ? <Spinner size={13} /> : index + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
});

function ErrorBanner({ message, onRetry }) {
  return (
    <div className="error-banner" role="alert">
      <TriangleAlert size={19} />
      <div>
        <strong>We could not finish that plan.</strong>
        <p>{message}</p>
      </div>
      <button type="button" className="btn btn-soft btn-small" onClick={onRetry}>
        <RefreshCw size={14} /> Try again
      </button>
    </div>
  );
}

function Footer({ health }) {
  const [jumpOpen, setJumpOpen] = useState(false);

  return (
    <footer className="footer">
      <div className="footer-grid">
        <div className="footer-brand">
          <span className="brand brand-footer">
            <span className="brand-mark" aria-hidden="true">
              <img src={logoImg} alt="" className="brand-logo" />
            </span>
            <span className="brand-text">
              <strong>{APP.name}</strong>
              <small>{APP.tagline}</small>
            </span>
          </span>
          <p className="footer-about">
            A dispatcher-friendly planning aid that puts severe weather exposure next to
            route time, load weight, and checkpoint-level forecasts.
          </p>
        </div>
        <div className="footer-jump">
          <button
            type="button"
            className="footer-jump-toggle"
            onClick={() => setJumpOpen((v) => !v)}
            aria-expanded={jumpOpen}
            aria-controls="footer-jump-links"
          >
            <span>Jump to</span>
            <ChevronDown size={16} className={cn("footer-jump-arrow", jumpOpen && "footer-jump-arrow-open")} />
          </button>
          <h4 className="footer-jump-title">Jump to</h4>
          <ul id="footer-jump-links" className={cn("footer-links", jumpOpen && "footer-links-open")}>
            <li><a href="#planner">Trip planner</a></li>
          </ul>
        </div>
      </div>
      <div className="footer-bottom footer-bottom-centered">
        <p className="footer-name">
          <img src={logoImg} alt="" className="footer-name-logo" />
          <strong>{APP.name}</strong>
          <span>&middot; {new Date().getFullYear()}</span>
        </p>
        <p className="footer-credit">
          Map data ©{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap
          </a>{" "}
          contributors{" · "}
          Tiles by{" "}
          <a href="https://www.esri.com/" target="_blank" rel="noreferrer">
            Esri
          </a>
          {" · "}Routing by{" "}
          <a href="https://project-osrm.org" target="_blank" rel="noreferrer">
            OSRM
          </a>
          {" · "}Weather by{" "}
          <a href="https://open-meteo.com" target="_blank" rel="noreferrer">
            Open-Meteo
          </a>
        </p>
      </div>
    </footer>
  );
}

function createInitialForm() {
  const base = {
    origin: { text: "", place: null },
    destination: { text: "", place: null },
    departure: defaultDeparture(),
    loadLb: DEFAULT_LOAD_LB,
    interval: DEFAULT_INTERVAL,
  };
  const stored = readStoredForm();
  if (!stored) return base;

  const readPlace = (value) => {
    if (!value || typeof value !== "object") return { text: "", place: null };
    const text = typeof value.text === "string" ? value.text : "";
    const place =
      value.place &&
      Number.isFinite(Number(value.place.latitude)) &&
      Number.isFinite(Number(value.place.longitude))
        ? value.place
        : null;
    return { text, place };
  };

  const departure = stored.departure ? new Date(stored.departure) : null;
  const now = Date.now();
  const validDeparture =
    departure &&
    !Number.isNaN(departure.getTime()) &&
    departure.getTime() > now &&
    departure.getTime() < now + APP.maxDepartureDays * 86400 * 1000;

  const load = Number(stored.loadLb);
  const interval = Number(stored.interval);

  return {
    origin: base.origin,
    destination: base.destination,
    departure: validDeparture ? toLocalInput(departure) : base.departure,
    loadLb: Number.isFinite(load) && load > 0 && load <= MAX_LOAD_LB ? stored.loadLb : DEFAULT_LOAD_LB,
    interval: CHECKPOINT_INTERVALS.includes(interval) ? interval : DEFAULT_INTERVAL,
  };
}

function buildPayload(sourceForm) {
  const originText = (sourceForm.origin?.text || "").trim();
  const destinationText = (sourceForm.destination?.text || "").trim();
  if (!originText) return { error: "Enter an origin city, address, or lat,lng." };
  if (!destinationText) return { error: "Enter a destination city, address, or lat,lng." };

  if (!sourceForm.departure) {
    return { error: "Select departure date and time." };
  }
  if (String(sourceForm.departure).endsWith("T00:00")) {
    return { error: "Departure time cannot be 00:00. Select a valid local time." };
  }
  const departure = new Date(sourceForm.departure);
  if (Number.isNaN(departure.getTime())) {
    return { error: "Choose a valid departure date and time." };
  }
  const now = Date.now();
  if (departure.getTime() < now - 10 * 60 * 1000) {
    return { error: "Departure must be in the future. Pick a new departure time." };
  }
  if (departure.getTime() > now + APP.maxDepartureDays * 86400 * 1000) {
    return {
      error: `Departure must be within the next ${APP.maxDepartureDays} days to stay inside the forecast window.`,
    };
  }

  if (sourceForm.loadLb === "" || sourceForm.loadLb === null || sourceForm.loadLb === undefined) {
    return { error: "Enter the load weight in pounds." };
  }
  const load = Number(String(sourceForm.loadLb).replace(/,/g, ""));
  if (!Number.isFinite(load) || load <= 0 || load > MAX_LOAD_LB) {
    return { error: `Load weight must be greater than 0 and up to ${formatNumber(MAX_LOAD_LB)} lb.` };
  }

  const interval = Number(sourceForm.interval);
  if (!CHECKPOINT_INTERVALS.includes(interval)) {
    return { error: "Checkpoint interval must be 10, 25, or 50 miles." };
  }

  const asPlace = (field) => {
    const text = (field?.text || "").trim();
    const place = field?.place;
    if (
      place &&
      place.label === text &&
      Number.isFinite(Number(place.latitude)) &&
      Number.isFinite(Number(place.longitude))
    ) {
      return {
        label: place.label,
        latitude: Number(place.latitude),
        longitude: Number(place.longitude),
      };
    }
    return text;
  };

  const origin = asPlace(sourceForm.origin);
  const destination = asPlace(sourceForm.destination);
  if (
    typeof origin === "object" &&
    typeof destination === "object" &&
    Math.abs(origin.latitude - destination.latitude) < 0.0001 &&
    Math.abs(origin.longitude - destination.longitude) < 0.0001
  ) {
    return { error: "Origin and destination are the same place." };
  }

  return {
    payload: {
      origin,
      destination,
      departure: departure.toISOString(),
      load_lb: load,
      interval_miles: interval,
    },
  };
}

function formFromShare(params) {
  const readCoord = (latKey, lonKey) => {
    const lat = Number(params.get(latKey));
    const lon = Number(params.get(lonKey));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { latitude: lat, longitude: lon };
  };
  const originCoord = readCoord("olat", "olon");
  const destinationCoord = readCoord("dlat", "dlon");
  if (!originCoord || !destinationCoord) return null;

  const originLabel = params.get("olabel") || `${originCoord.latitude.toFixed(4)}, ${originCoord.longitude.toFixed(4)}`;
  const destinationLabel = params.get("dlabel") || `${destinationCoord.latitude.toFixed(4)}, ${destinationCoord.longitude.toFixed(4)}`;
  const departure = params.get("dep") ? new Date(params.get("dep")) : null;
  const now = Date.now();
  const validDeparture =
    departure &&
    !Number.isNaN(departure.getTime()) &&
    departure.getTime() > now - 10 * 60 * 1000 &&
    departure.getTime() < now + APP.maxDepartureDays * 86400 * 1000;

  const load = Number(params.get("load"));
  const interval = Number(params.get("interval"));

  return {
    origin: {
      text: originLabel,
      place: { label: originLabel, ...originCoord },
    },
    destination: {
      text: destinationLabel,
      place: { label: destinationLabel, ...destinationCoord },
    },
    departure: validDeparture ? toLocalInput(departure) : defaultDeparture(),
    loadLb: Number.isFinite(load) && load >= 0 && load <= MAX_LOAD_LB ? String(load) : DEFAULT_LOAD_LB,
    interval: CHECKPOINT_INTERVALS.includes(interval) ? interval : DEFAULT_INTERVAL,
  };
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function App() {
  const [form, setForm] = useState(createInitialForm);
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState(0);
  const [error, setError] = useState(null);
  const [activeRouteId, setActiveRouteId] = useState(null);
  const [heatIndex, setHeatIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [toast, setToast] = useState(null);
  const [health, setHealth] = useState("checking");
  const [locating, setLocating] = useState(false);
  const [navSolid, setNavSolid] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeNav, setActiveNav] = useState("#planner");

  const resultsRef = useRef(null);
  const loadingPanelRef = useRef(null);
  const plannerRef = useRef(null);
  const bootRan = useRef(false);

  const notify = useCallback((message, tone = "success") => {
    setToast({ message, tone, id: Date.now() });
  }, []);

  useEffect(() => {
    if (plan) {
      setNavSolid(true);
      return undefined;
    }
    const onScroll = () => {
      setNavSolid(window.scrollY > Math.max((window.innerHeight || 0) - 90, 120));
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [plan]);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 500);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE.form, JSON.stringify(form));
    } catch {
      /* ignore */
    }
  }, [form]);

  useEffect(() => {
    let active = true;
    fetch(API.health, { cache: "no-store" })
      .then((response) => {
        if (active) setHealth(response.ok ? "online" : "offline");
      })
      .catch(() => {
        if (active) setHealth("offline");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!loading) {
      setLoadingStep(0);
      return undefined;
    }
    setLoadingStep(0);
    const timer = setInterval(() => {
      setLoadingStep((current) => Math.min(current + 1, LOADING_STEPS.length - 1));
    }, 2400);
    return () => clearInterval(timer);
  }, [loading]);

  const requestPlan = useCallback(
    async (payload) => {
      setLoading(true);
      setError(null);
      setPlaying(false);
      setTimeout(() => {
        loadingPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
      try {
        const response = await fetch(API.plan, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(
            data.error || `The planner returned HTTP ${response.status}. Please try again.`
          );
        }
        setPlan(data);
        setActiveRouteId(data.recommended_route_id || data.routes?.[0]?.id || null);
        setHeatIndex(0);
        const params = new URLSearchParams({
          olabel: data.meta?.origin_label || "",
          olat: String(data.meta?.origin?.latitude ?? ""),
          olon: String(data.meta?.origin?.longitude ?? ""),
          dlabel: data.meta?.destination_label || "",
          dlat: String(data.meta?.destination?.latitude ?? ""),
          dlon: String(data.meta?.destination?.longitude ?? ""),
          dep: data.meta?.departure || "",
          load: String(data.meta?.load_lb ?? ""),
          interval: String(data.meta?.interval_miles ?? ""),
        });
        try {
          window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
        } catch {
          /* ignore */
        }
        notify(`Plan ready — ${data.routes?.length || 3} corridors scored.`);
        setTimeout(() => {
          resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 140);
        return data;
      } catch (requestError) {
        const message =
          requestError?.message ||
          "The planner is unreachable. Check that the Django API is running.";
        setError(message);
        notify(message, "error");
        return null;
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  const submit = useCallback(
    (sourceForm = form) => {
      const { payload, error: message } = buildPayload(sourceForm);
      if (!payload) {
        setError(message);
        notify(message, "error");
        return;
      }
      requestPlan(payload);
    },
    [form, notify, requestPlan]
  );

  useEffect(() => {
    if (bootRan.current) return;
    bootRan.current = true;
    const params = new URLSearchParams(window.location.search);
    if (!params.toString()) return;

    // Always start fresh on page load/refresh: clear URL params so previous
    // search results do not reappear and the user must search again.
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      /* ignore */
    }
  }, []);

  const handleSample = useCallback(
    (trip) => {
      const departure = new Date(form.departure);
      const validDeparture =
        !Number.isNaN(departure.getTime()) &&
        departure.getTime() > Date.now() &&
        departure.getTime() < Date.now() + APP.maxDepartureDays * 86400 * 1000;
      const next = {
        origin: { text: trip.origin.label, place: trip.origin },
        destination: { text: trip.destination.label, place: trip.destination },
        departure: validDeparture ? form.departure : defaultDeparture(),
        loadLb: trip.loadLb,
        interval: trip.interval,
      };
      setForm(next);
      const { payload, error: message } = buildPayload(next);
      if (!payload) {
        notify(message, "error");
        return;
      }
      requestPlan(payload);
    },
    [form.departure, notify, requestPlan]
  );

  const handleLocate = useCallback(() => {
    if (!navigator.geolocation) {
      notify("Geolocation is not supported by this browser.", "error");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = Number(position.coords.latitude.toFixed(5));
        const longitude = Number(position.coords.longitude.toFixed(5));
        const label = `Current location (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`;
        setForm((current) => ({
          ...current,
          origin: { text: label, place: { label, latitude, longitude } },
        }));
        setLocating(false);
        notify("Origin set to your current location.");
      },
      (geoError) => {
        setLocating(false);
        notify(
          geoError.code === 1
            ? "Location permission was denied. Enter an address instead."
            : "Could not get your location. Enter an address instead.",
          "error"
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }, [notify]);

  const handleShare = useCallback(async () => {
    const url = plan ? window.location.href : `${window.location.origin}${window.location.pathname}`;
    const copied = await copyText(url);
    if (copied) {
      notify("Share link copied — it restores this exact plan.");
    } else {
      window.prompt("Copy this share link:", url);
    }
  }, [notify, plan]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  const handleEdit = useCallback(() => {
    plannerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const handleApplyDeparture = useCallback(
    (iso) => {
      const next = { ...form, departure: toLocalInput(new Date(iso)) };
      setForm(next);
      const { payload, error: message } = buildPayload(next);
      if (!payload) {
        notify(message, "error");
        return;
      }
      requestPlan(payload);
    },
    [form, notify, requestPlan]
  );

  const handleStart = useCallback(() => {
    plannerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <div className="app" id="top">
      <header className={cn("topbar", navSolid && "topbar-solid", menuOpen && "topbar-menu-open")}>
        <div className="topbar-inner">
          <a
            className="brand"
            href="#top"
            onClick={(event) => {
              event.preventDefault();
              setMenuOpen(false);
              setActiveNav("#planner");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <span className="brand-mark" aria-hidden="true">
              <img src={logoImg} alt="" className="brand-logo" />
            </span>
            <span className="brand-text">
              <strong>{APP.name}</strong>
              <small>{APP.tagline}</small>
            </span>
          </a>
          <nav className={cn("topnav", menuOpen && "topnav-open")} aria-label="Primary">
            <a href="#planner" className={cn(activeNav === "#planner" && "nav-active")} onClick={() => { setActiveNav("#planner"); setMenuOpen(false); }}>Planner</a>
            <a href="#how" className={cn(activeNav === "#how" && "nav-active")} onClick={() => { setActiveNav("#how"); setMenuOpen(false); }}>How it works</a>
            <a href="#rules" className={cn(activeNav === "#rules" && "nav-active")} onClick={() => { setActiveNav("#rules"); setMenuOpen(false); }}>Risk rules</a>
          </nav>
          <div className="topbar-spacer" aria-hidden="true" />
          <button
            type="button"
            className="menu-toggle"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            onClick={() => setMenuOpen((v) => !v)}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
        <div id="mobile-nav" className={cn("mobile-nav", menuOpen && "mobile-nav-open")}>
          <a href="#planner" className={cn(activeNav === "#planner" && "nav-active")} onClick={() => { setActiveNav("#planner"); setMenuOpen(false); }}>Planner</a>
          <a href="#how" className={cn(activeNav === "#how" && "nav-active")} onClick={() => { setActiveNav("#how"); setMenuOpen(false); }}>How it works</a>
          <a href="#rules" className={cn(activeNav === "#rules" && "nav-active")} onClick={() => { setActiveNav("#rules"); setMenuOpen(false); }}>Risk rules</a>
        </div>
      </header>

      <Hero
        form={form}
        setForm={setForm}
        onSubmit={() => submit()}
        loading={loading}
        onSample={handleSample}
        onLocate={handleLocate}
        locating={locating}
      />

      <main className="page">
        <div className="landing-status" aria-live="polite">
          {error ? <ErrorBanner message={error} onRetry={() => submit()} /> : null}
          {loading && !plan ? <LoadingPanel ref={loadingPanelRef} step={loadingStep} /> : null}
          {loading && plan ? (
            <div className="replan-banner" ref={loadingPanelRef} role="status">
              <Spinner size={15} /> Refreshing all route weather and ranking...
            </div>
          ) : null}
        </div>

        {plan ? (
          <Results
            plan={plan}
            activeRouteId={activeRouteId}
            onSelectRoute={setActiveRouteId}
            heatIndex={heatIndex}
            setHeatIndex={setHeatIndex}
            playing={playing}
            setPlaying={setPlaying}
            onShare={handleShare}
            onPrint={handlePrint}
            onEdit={handleEdit}
            onApplyDeparture={handleApplyDeparture}
            loading={loading}
            resultsRef={resultsRef}
          />
        ) : null}

        <FeatureStrip />
        <HowItWorks />
        <RiskExplainer />
      </main>

      <Footer health={health} />
      <button
        type="button"
        className={cn("back-to-top", showTop && "back-to-top-visible")}
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        aria-label="Back to top"
        title="Back to top"
      >
        <ChevronUp size={20} />
      </button>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

export default App;
