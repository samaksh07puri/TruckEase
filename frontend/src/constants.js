/* ------------------------------------------------------------------ *
 * StormRoute constants
 * All presentation thresholds, colours, sample trips and map settings
 * live here. The Django API remains the source of truth for scoring.
 * ------------------------------------------------------------------ */

export const APP = {
  name: "StormRoute",
  tagline: "Weather-aware truck routing",
  description:
    "Three road options, checkpoint-level weather risk, and a 48-hour corridor forecast — ranked around your load.",
  version: "1.0.0",
  horizonDays: 16,
  maxDepartureDays: 13,
};

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
export const API = {
  health: `${API_BASE}/api/health/`,
  geocode: `${API_BASE}/api/geocode/`,
  plan: `${API_BASE}/api/plan/`,
};

export const STORAGE = {
  theme: "stormroute.theme",
  form: "stormroute.form.v1",
};

export const MAP_INITIAL_VIEW = {
  center: [39.5, -98.35],
  zoom: 4,
};

export const MAP_TILES = {
  light:
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
  dark:
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
  attribution:
    'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> &mdash; Sources: Esri, TomTom, Garmin, FAO, NOAA, USGS, &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors, and the GIS User Community',
  maxNativeZoom: 16,
  maxZoom: 19,
};

/* Risk scale: 0 low → 4 no travel. Fills are used on maps/bars. */
export const RISK_LEVELS = [
  {
    level: 0,
    key: "low",
    label: "Low",
    color: "#15803D",
    fill: "#22C55E",
    soft: "rgba(34, 197, 94, 0.13)",
    softStrong: "rgba(34, 197, 94, 0.32)",
    ink: "#166534",
    inkDark: "#86EFAC",
    description: "Normal driving conditions.",
  },
  {
    level: 1,
    key: "moderate",
    label: "Moderate",
    color: "#B45309",
    fill: "#F59E0B",
    soft: "rgba(245, 158, 11, 0.14)",
    softStrong: "rgba(245, 158, 11, 0.34)",
    ink: "#92400E",
    inkDark: "#FCD34D",
    description: "Slow down and increase following distance.",
  },
  {
    level: 2,
    key: "high",
    label: "High",
    color: "#C2410C",
    fill: "#EA580C",
    soft: "rgba(234, 88, 12, 0.13)",
    softStrong: "rgba(234, 88, 12, 0.3)",
    ink: "#9A3412",
    inkDark: "#FDBA74",
    description: "Hazardous conditions; consider a different corridor or timing.",
  },
  {
    level: 3,
    key: "severe",
    label: "Severe",
    color: "#B91C1C",
    fill: "#DC2626",
    soft: "rgba(220, 38, 38, 0.13)",
    softStrong: "rgba(220, 38, 38, 0.3)",
    ink: "#991B1B",
    inkDark: "#FCA5A5",
    description: "Dangerous weather exposure. Strongly consider delaying or rerouting.",
  },
  {
    level: 4,
    key: "no_travel",
    label: "No travel",
    color: "#5B21B6",
    fill: "#7C3AED",
    soft: "rgba(124, 58, 237, 0.15)",
    softStrong: "rgba(124, 58, 237, 0.34)",
    ink: "#5B21B6",
    inkDark: "#C4B5FD",
    description: "Threshold reached: do not travel through this checkpoint.",
  },
];

export const RISK_BY_LEVEL = Object.fromEntries(
  RISK_LEVELS.map((item) => [item.level, item])
);

export function riskFor(level) {
  return RISK_BY_LEVEL[Math.max(0, Math.min(4, Number(level) || 0))];
}

/* Human-readable rule tables, matching backend/trips/services/risk.py. */
export const RISK_RULE_TABLE = [
  {
    key: "wind",
    title: "Wind",
    unit: "sustained mph",
    thresholds: ["< 25", "25–34", "35–44", "45–54", "≥ 55"],
  },
  {
    key: "rain",
    title: "Rain",
    unit: "in/hr",
    thresholds: ["< 0.10", "0.10–0.25", "0.25–0.50", "0.50–1.00", "> 1.00"],
  },
  {
    key: "snow",
    title: "Snow",
    unit: "in/hr",
    thresholds: ["< 0.5", "0.5–1.0", "1.0–2.0", "2.0–3.0", "> 3.0"],
  },
];

export const LOAD_RULES = [
  {
    condition: "Wind ≥ 55 mph",
    effect: "No travel for any load",
    level: 4,
  },
  {
    condition: "Wind 45–54 mph + load > 30,000 lb",
    effect: "No travel",
    level: 4,
  },
  {
    condition: "Wind 35–44 mph + load > 40,000 lb",
    effect: "Severe",
    level: 3,
  },
];

export const RANKING_RULES = [
  "Fewest severe miles (includes no-travel miles)",
  "Fewest high-risk miles",
  "Lowest distance-weighted average risk",
  "Shortest truck-adjusted travel time",
];

export const CHECKPOINT_INTERVALS = [10, 25, 50];

export const LOAD_PRESETS = [
  { label: "Light", value: 12000 },
  { label: "Mid", value: 28000 },
  { label: "Heavy", value: 42000 },
  { label: "Very heavy", value: 65000 },
];

export const MAX_LOAD_LB = 120000;
export const DEFAULT_LOAD_LB = 45000;
export const DEFAULT_INTERVAL = 25;

export const SAMPLE_TRIPS = [
  {
    id: "chicago-denver",
    name: "Chicago → Denver",
    note: "I-80 vs I-70 · mountain finish",
    loadLb: 65000,
    interval: 25,
    origin: {
      label: "Chicago, Illinois, US",
      latitude: 41.8781,
      longitude: -87.6298,
    },
    destination: {
      label: "Denver, Colorado, US",
      latitude: 39.7392,
      longitude: -104.9903,
    },
  },
  {
    id: "seattle-slc",
    name: "Seattle → Salt Lake City",
    note: "Cascade & Wasatch passes",
    loadLb: 72000,
    interval: 25,
    origin: {
      label: "Seattle, Washington, US",
      latitude: 47.6062,
      longitude: -122.3321,
    },
    destination: {
      label: "Salt Lake City, Utah, US",
      latitude: 40.7608,
      longitude: -111.891,
    },
  },
  {
    id: "dallas-atlanta",
    name: "Dallas → Atlanta",
    note: "Gulf moisture corridor",
    loadLb: 42000,
    interval: 25,
    origin: {
      label: "Dallas, Texas, US",
      latitude: 32.7767,
      longitude: -96.797,
    },
    destination: {
      label: "Atlanta, Georgia, US",
      latitude: 33.749,
      longitude: -84.388,
    },
  },
  {
    id: "kansas-nashville",
    name: "Kansas City → Nashville",
    note: "Short regional haul",
    loadLb: 32000,
    interval: 10,
    origin: {
      label: "Kansas City, Missouri, US",
      latitude: 39.0997,
      longitude: -94.5786,
    },
    destination: {
      label: "Nashville, Tennessee, US",
      latitude: 36.1627,
      longitude: -86.7816,
    },
  },
  {
    id: "minneapolis-fargo",
    name: "Minneapolis → Fargo",
    note: "Northern Plains wind",
    loadLb: 48000,
    interval: 10,
    origin: {
      label: "Minneapolis, Minnesota, US",
      latitude: 44.9778,
      longitude: -93.265,
    },
    destination: {
      label: "Fargo, North Dakota, US",
      latitude: 46.8772,
      longitude: -96.7898,
    },
  },
  {
    id: "la-phoenix",
    name: "Los Angeles → Phoenix",
    note: "Desert heat & crosswinds",
    loadLb: 55000,
    interval: 25,
    origin: {
      label: "Los Angeles, California, US",
      latitude: 34.0522,
      longitude: -118.2437,
    },
    destination: {
      label: "Phoenix, Arizona, US",
      latitude: 33.4484,
      longitude: -112.074,
    },
  },
];

export const WMO_CONDITIONS = {
  0: { label: "Clear", icon: "sun" },
  1: { label: "Mostly clear", icon: "cloud-sun" },
  2: { label: "Partly cloudy", icon: "cloud-sun" },
  3: { label: "Overcast", icon: "cloud" },
  45: { label: "Fog", icon: "fog" },
  48: { label: "Freezing fog", icon: "fog" },
  51: { label: "Light drizzle", icon: "drizzle" },
  53: { label: "Drizzle", icon: "drizzle" },
  55: { label: "Heavy drizzle", icon: "drizzle" },
  56: { label: "Freezing drizzle", icon: "drizzle" },
  57: { label: "Freezing drizzle", icon: "drizzle" },
  61: { label: "Light rain", icon: "rain" },
  63: { label: "Rain", icon: "rain" },
  65: { label: "Heavy rain", icon: "rain" },
  66: { label: "Freezing rain", icon: "rain" },
  67: { label: "Freezing rain", icon: "rain" },
  71: { label: "Light snow", icon: "snow" },
  73: { label: "Snow", icon: "snow" },
  75: { label: "Heavy snow", icon: "snow" },
  77: { label: "Snow grains", icon: "snow" },
  80: { label: "Rain showers", icon: "rain" },
  81: { label: "Rain showers", icon: "rain" },
  82: { label: "Violent showers", icon: "rain" },
  85: { label: "Snow showers", icon: "snow" },
  86: { label: "Heavy snow showers", icon: "snow" },
  95: { label: "Thunderstorm", icon: "storm" },
  96: { label: "Storm with hail", icon: "storm" },
  99: { label: "Severe hail storm", icon: "storm" },
};

export function weatherForCode(code) {
  return WMO_CONDITIONS[Number(code)] || { label: "Mixed weather", icon: "cloud" };
}

export const LOADING_STEPS = [
  "Resolving origin and destination",
  "Building three road alternatives",
  "Sampling weather at each checkpoint",
  "Scoring wind, rain, snow and load",
  "Composing the 48-hour corridor heatmap",
];

export const HEATMAP_PLAY_MS = 750;

export const DATA_SOURCES = [
  {
    name: "OSRM",
    role: "Road routing & alternatives",
    href: "https://project-osrm.org",
  },
  {
    name: "Open-Meteo",
    role: "Hourly weather forecasts",
    href: "https://open-meteo.com",
  },
  {
    name: "Photon",
    role: "Address & place search",
    href: "https://photon.komoot.io",
  },
  {
    name: "OpenStreetMap",
    role: "Map data",
    href: "https://www.openstreetmap.org",
  },
  {
    name: "Esri",
    role: "Light & dark basemaps",
    href: "https://www.esri.com/en-us/maps-we-love/overview",
  },
];

export const DISCLAIMER =
  "StormRoute is a planning aid, not a substitute for official road closures, chain laws, weigh-station guidance, or driver judgment. Forecasts are hourly model data and can change. Always check state DOT and NWS alerts before departure.";
