# StormRoute

**Weather-aware truck routing.** Enter an origin, destination, departure time, and
load weight. StormRoute builds three road routes, samples the forecast at each
checkpoint using the truck's ETA, scores wind / rain / snow against load-aware
rules, and recommends the safest option.

> Live demo placeholder: add your deployed URL here.
> Walkthrough placeholder: add your Loom URL here.

---

## Screenshots

| Planner | Route comparison and recommendation |
| --- | --- |
| ![StormRoute planner](docs/screenshots/landing.png) | ![Route comparison](docs/screenshots/results.png) |

| Checkpoint detail | Dark mode |
| --- | --- |
| ![Checkpoint detail](docs/screenshots/results-detail.png) | ![Dark mode](docs/screenshots/dark.png) |

Mobile layout: [view screenshot](docs/screenshots/mobile.png)

---

## What it does

- **Three route options** from OSRM, with corridor-via fallbacks when the public
  server returns fewer than three distinct shapes.
- **ETA-based checkpoint weather** every 10, 25, or 50 miles. Each sample uses the
  forecast hour the truck is expected to reach that point, not the departure hour.
- **Load-aware risk scoring** across five levels: Low, Moderate, High, Severe, and
  No travel.
- **Safest-route recommendation** ranked by severe exposure, no-travel miles,
  high-risk miles, average risk, then travel time.
- **Interactive map** with all three routes, checkpoint markers, popups, a risk
  strip, and a 49-hour corridor heatmap (0–48h slider + playback).
- **Departure optimizer** that tests later departure windows and reports the best
  reduction in severe miles.
- **Trip brief** with corridor alerts, ice advisories, shareable URL, print view,
  geolocation, light/dark themes, and live API status.

No database is required. The planner is stateless and uses public APIs that do
not need keys.

---

## Risk rules

The backend is the single source of truth for scoring. The frontend only mirrors
labels and colors.

### Weather thresholds

| Level | Wind (sustained) | Rain | Snow |
| --- | --- | --- | --- |
| Low | `< 25 mph` | `< 0.10 in/hr` | `< 0.5 in/hr` |
| Moderate | `25–34 mph` | `0.10–0.25 in/hr` | `0.5–1.0 in/hr` |
| High | `35–44 mph` | `0.25–0.50 in/hr` | `1.0–2.0 in/hr` |
| Severe | `45–54 mph` | `0.50–1.00 in/hr` | `2.0–3.0 in/hr` |
| No travel | `≥ 55 mph` | `> 1.00 in/hr` | `> 3.0 in/hr` |

### Load escalation

| Condition | Result |
| --- | --- |
| Wind `≥ 55 mph` | No travel for any load |
| Wind `45–54 mph` with load `> 30,000 lb` | No travel |
| Wind `35–44 mph` with load `> 40,000 lb` | Severe |

Gusts, visibility, precipitation probability, and temperature are included as
supporting drivers and advisories; they do not replace the core thresholds above.

### Recommendation order

1. Fewest severe miles (severe + no-travel)
2. Fewest no-travel miles
3. Fewest high-risk miles
4. Lowest average risk
5. Shortest travel time

---

## Architecture

```text
frontend/                  React + Vite + Leaflet
  src/App.jsx              UI, map, planner, results, interactions
  src/styles.css           Themes, layout, responsive, print styles
  src/constants.js         Risk palette, sample trips, tiles, API paths
  src/main.jsx             Entry point and CSS imports
  vite.config.js           Dev proxy and production base path

backend/                   Django JSON API + static host
  config/settings.py       Env-driven settings, cache, static, CORS
  config/urls.py           API routes and SPA fallback
  trips/views.py           /api/health/, /api/geocode/, /api/plan/
  trips/services/
    planner.py             Orchestration, ranking, optimizer, heatmap
    routing.py             OSRM routes, via fallbacks, checkpoints
    weather.py             Open-Meteo batching, cache, time lookup
    risk.py                Thresholds, load escalation, drivers
    geocoding.py           Photon search + Open-Meteo fallback
    geo.py                 Distance, bearing, interpolation helpers
```

**Flow:** `POST /api/plan/` → geocode both places → fetch 3 OSRM routes →
build distance checkpoints → look up the forecast hour at each ETA → score each
checkpoint → aggregate route summaries → rank routes → build alerts, optimizer
windows, and the 48-hour corridor heatmap.

### External services

| Purpose | Provider | Key |
| --- | --- | --- |
| Road routing | OSRM public demo | No |
| Weather forecast | Open-Meteo | No |
| Geocoding | Photon (OSM) with Open-Meteo fallback | No |
| Map tiles | CARTO / OpenStreetMap | No |

The app caches routing and weather responses in-process for 10 minutes by default.

---

## Run locally

Requirements: Python 3.11+, Node.js 20+.

### 1. Backend

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt

cd backend
python manage.py migrate
python manage.py runserver 127.0.0.1:8000
```

macOS / Linux equivalents:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend
python manage.py migrate
python manage.py runserver 127.0.0.1:8000
```

### 2. Frontend (development)

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` to Django on port 8000.

### 3. Production build (single Django server)

```powershell
cd frontend
npm run build          # writes backend/frontend_dist

cd ..\backend
python manage.py collectstatic --noinput
python manage.py runserver 127.0.0.1:8000
```

Open <http://127.0.0.1:8000>. Django serves the SPA and static assets.

---

## API

### `GET /api/health/`

Returns service status, version, forecast horizon, and providers.

### `GET /api/geocode/?q=Denver&limit=6`

Returns Photon place matches with `label`, `latitude`, `longitude`, and address
parts. Falls back to Open-Meteo geocoding.

### `POST /api/plan/`

Request:

```json
{
  "origin": {
    "label": "Chicago, Illinois, US",
    "latitude": 41.8781,
    "longitude": -87.6298
  },
  "destination": {
    "label": "Denver, Colorado, US",
    "latitude": 39.7392,
    "longitude": -104.9903
  },
  "departure": "2026-12-09T07:00:00Z",
  "load_lb": 65000,
  "interval_miles": 25
}
```

`origin` and `destination` also accept a free-text string or a `"lat,lng"` string.
`interval_miles` must be `10`, `25`, or `50`. Departures are limited to the next
13 days so every checkpoint stays inside the 16-day forecast.

Response includes:

- `meta` — trip inputs and generation time
- `recommended_route_id` and `recommendation` — ranking explanation
- `routes[]` — geometry, duration, distance, summary, checkpoints, alerts
- `departure_optimizer` — best later departure windows
- `heatmap` — 49 hourly corridor cells
- `warnings` and `data_sources`

Errors return `{ "error": "...", "code": "..." }` with a 4xx/5xx status.

---

## Tests

```powershell
cd backend
python manage.py test
python manage.py check
```

The suite covers every threshold boundary, load escalation, ranking order,
geometry helpers, and checkpoint sampling.

Frontend production build check:

```powershell
cd frontend
npm run build
```

---

## Docker

```bash
docker build -t stormroute .
docker run --rm -p 8000:8000 -e DJANGO_SECRET_KEY=change-me stormroute
```

Open <http://localhost:8000>. The multi-stage image builds the React app, collects
static files, and runs Gunicorn.

Or run everything with one command:

```bash
docker compose up --build
```

Open <http://localhost:8080>. Stop it with `docker compose down`.

### Share the image

Export a portable image file:

```bash
docker save stormroute:1.0 -o stormroute-1.0.tar
```

Send the `.tar` file through Drive, OneDrive, or another file transfer service.
The recipient loads and runs it:

```bash
docker load -i stormroute-1.0.tar
docker run --rm -p 8000:8000 -e DJANGO_SECRET_KEY=change-me stormroute:1.0
```

## Publish to GitHub

1. Create an **empty** repository at <https://github.com/new>. Name it `stormroute`.
   Do not add a README, license, or `.gitignore` — this project already has them.
2. In this folder, point the local commit at your new repository:

```powershell
git remote add origin https://github.com/YOUR-USERNAME/stormroute.git
git branch -M main
git push -u origin main
```

Git will ask you to sign in through the browser the first time. After pushing,
open `https://github.com/YOUR-USERNAME/stormroute` and confirm the README renders.

## Deploy to Render

1. Push this repository to GitHub (above).
2. In Render, choose **New → Blueprint** and select the repo.
3. Render reads `render.yaml`, builds the Dockerfile, generates a secret key, and
   health-checks `/api/health/`.
4. After the first deploy, copy the service URL into the README placeholders.

If you prefer a manual service instead of a Blueprint:

- **New → Web Service**, connect the repo, choose **Docker**.
- Health check path: `/api/health/`.
- Environment: `DJANGO_DEBUG=0`, `DJANGO_SECRET_KEY=<generated>`,
  `DJANGO_ALLOWED_HOSTS=*`.

Environment variables are documented in `.env.example`. At minimum set
`DJANGO_SECRET_KEY` and `DJANGO_DEBUG=0` in production. `DJANGO_ALLOWED_HOSTS=*`
is convenient for a demo; set the real host for a hardened deployment.

---

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DJANGO_SECRET_KEY` | dev value | Django signing key |
| `DJANGO_DEBUG` | `1` | Debug mode and permissive CORS |
| `DJANGO_ALLOWED_HOSTS` | `*` | Comma-separated hosts |
| `CORS_ALLOWED_ORIGINS` | Vite origins | Extra allowed frontend origins |
| `CSRF_TRUSTED_ORIGINS` | Vite origins | Trusted HTTPS origins |
| `OSRM_BASE_URL` | OSRM demo | Routing provider |
| `WEATHER_BASE_URL` | Open-Meteo | Forecast provider |
| `GEOCODING_BASE_URL` | Photon | Primary geocoder |
| `GEOCODING_FALLBACK_URL` | Open-Meteo | Fallback geocoder |
| `TRUCK_SPEED_FACTOR` | `1.15` | Car ETA → truck ETA multiplier |
| `WEATHER_CACHE_SECONDS` | `600` | Weather cache TTL |
| `ROUTING_CACHE_SECONDS` | `600` | Routing cache TTL |

---

## Notes and limitations

- The OSRM demo server is shared infrastructure. For production traffic, point
  `OSRM_BASE_URL` at a self-hosted or commercial OSRM instance.
- OSRM is car-based. `TRUCK_SPEED_FACTOR` approximates truck travel time; it does
  not model bridge heights, axle limits, or hazmat restrictions.
- When OSRM returns fewer than three alternatives, StormRoute synthesizes legal
  routes through offset via points. They are distinct road routes, not guaranteed
  to be the absolute best three.
- Weather is forecast data, not official guidance. Always check NWS/state alerts
  and road closures before dispatching.
- The in-memory cache is per process. A multi-worker deployment may fetch the same
  forecast more than once; add Redis if that matters.
- The planner stores no trips and requires no database tables.

---

## Deliverables

| Item | Status |
| --- | --- |
| Source code (React + Django) | Complete |
| Three frontend files (`App.jsx`, `styles.css`, `constants.js`) | Complete |
| Backend tests and build | Complete |
| Docker + Render blueprint | Complete |
| GitHub repository | Requires your GitHub account |
| Hosted application | Requires your hosting account |
| Loom walkthrough | Requires your recording |

---

Built with React, Vite, Leaflet, Django, OSRM, Open-Meteo, and Photon.
