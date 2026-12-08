"""Hourly weather retrieval from Open-Meteo (no API key required)."""

from __future__ import annotations

import bisect
import hashlib
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable

import requests
from django.conf import settings
from django.core.cache import cache

HOURLY_VARIABLES = (
    "temperature_2m",
    "precipitation",
    "rain",
    "showers",
    "snowfall",
    "weather_code",
    "wind_speed_10m",
    "wind_gusts_10m",
    "visibility",
    "precipitation_probability",
)
BATCH_SIZE = 50
MAX_WORKERS = 4
METERS_PER_MILE = 1609.344


class WeatherError(Exception):
    pass


def _chunks(items: list[Any], size: int) -> Iterable[list[Any]]:
    for index in range(0, len(items), size):
        yield items[index : index + size]


def _parse_location(location: dict[str, Any]) -> dict[str, Any]:
    hourly = location.get("hourly") or {}
    raw_times = hourly.get("time") or []
    times = [
        datetime.strptime(value, "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
        for value in raw_times
    ]

    def number_array(name: str) -> list[float | None]:
        values = hourly.get(name) or []
        return [None if value is None else float(value) for value in values]

    visibility = number_array("visibility")
    visibility_miles = [
        None if value is None else round(value / METERS_PER_MILE, 2) for value in visibility
    ]

    return {
        "times": times,
        "times_naive": [item.replace(tzinfo=None) for item in times],
        "temp_f": number_array("temperature_2m"),
        "precipitation_in": number_array("precipitation"),
        "rain_in": number_array("rain"),
        "showers_in": number_array("showers"),
        "snow_in": number_array("snowfall"),
        "weather_code": [None if value is None else int(value) for value in number_array("weather_code")],
        "wind_mph": number_array("wind_speed_10m"),
        "gust_mph": number_array("wind_gusts_10m"),
        "visibility_mi": visibility_miles,
        "precip_probability": number_array("precipitation_probability"),
    }


def _fetch_batch(points: list[tuple[float, float]], start_date: date, end_date: date) -> list[dict[str, Any]]:
    params = {
        "latitude": ",".join(f"{lat:.4f}" for lat, _ in points),
        "longitude": ",".join(f"{lon:.4f}" for _, lon in points),
        "hourly": ",".join(HOURLY_VARIABLES),
        "temperature_unit": "fahrenheit",
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "GMT",
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
    }

    last_error: Exception | None = None
    for attempt in range(3):
        try:
            response = requests.get(
                settings.WEATHER_BASE_URL,
                params=params,
                timeout=35,
                headers={"User-Agent": "StormRoute/1.0 (truck weather routing demo)"},
            )
            if response.status_code == 429:
                raise WeatherError("The weather service is rate-limiting requests. Try again shortly.")
            response.raise_for_status()
            payload = response.json()
            if isinstance(payload, dict) and payload.get("error"):
                raise WeatherError(str(payload.get("reason") or "Weather request failed."))
            locations = payload if isinstance(payload, list) else [payload]
            if len(locations) != len(points):
                raise WeatherError("Weather service returned an unexpected number of locations.")
            return [_parse_location(location) for location in locations]
        except requests.RequestException as exc:
            last_error = exc
            if attempt < 2:
                time.sleep(0.7 * (attempt + 1))
        except (ValueError, KeyError) as exc:
            last_error = exc
            if attempt < 2:
                time.sleep(0.4)

    raise WeatherError("The weather forecast service is unavailable. Please try again.") from last_error


def fetch_hourly(
    points: list[tuple[float, float]],
    start_date: date,
    end_date: date,
) -> list[dict[str, Any]]:
    """Fetch hourly weather for each point, in the same order as the input."""
    if not points:
        return []
    if end_date < start_date:
        raise WeatherError("Invalid weather date range.")
    if (end_date - start_date).days > settings.MAX_FORECAST_DAYS:
        raise WeatherError("Requested trip is beyond the 16-day forecast horizon.")

    normalized = [(round(float(lat), 4), round(float(lon), 4)) for lat, lon in points]
    cache_key = "weather:" + hashlib.sha1(
        (
            ",".join(f"{lat},{lon}" for lat, lon in normalized)
            + f"|{start_date.isoformat()}|{end_date.isoformat()}"
        ).encode("utf-8")
    ).hexdigest()
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    batches = list(_chunks(normalized, BATCH_SIZE))
    results: list[list[dict[str, Any]] | None] = [None] * len(batches)

    with ThreadPoolExecutor(max_workers=min(MAX_WORKERS, len(batches))) as executor:
        futures = {
            executor.submit(_fetch_batch, batch, start_date, end_date): index
            for index, batch in enumerate(batches)
        }
        for future in as_completed(futures):
            index = futures[future]
            try:
                results[index] = future.result()
            except WeatherError:
                raise
            except Exception as exc:  # pragma: no cover - defensive boundary
                raise WeatherError("Weather data could not be loaded.") from exc

    flattened: list[dict[str, Any]] = []
    for batch_result in results:
        flattened.extend(batch_result or [])
    if len(flattened) != len(normalized):
        raise WeatherError("Weather data was incomplete for this trip.")

    cache.set(cache_key, flattened, settings.WEATHER_CACHE_SECONDS)
    return flattened


def series_value(series: dict[str, Any], field: str, target: datetime) -> float | None:
    if target.tzinfo is None:
        target = target.replace(tzinfo=timezone.utc)
    target = target.astimezone(timezone.utc)
    times: list[datetime] = series.get("times") or []
    values = series.get(field) or []
    if not times or not values:
        return None

    keys = series.get("times_naive") or [item.replace(tzinfo=None) for item in times]
    target_key = target.replace(tzinfo=None, minute=0, second=0, microsecond=0)
    index = bisect.bisect_left(keys, target_key)

    candidates: list[int] = []
    if index < len(keys):
        candidates.append(index)
    if index > 0:
        candidates.append(index - 1)
    if not candidates:
        return None

    best = min(candidates, key=lambda idx: abs((keys[idx] - target_key).total_seconds()))
    if abs((keys[best] - target_key).total_seconds()) > 90 * 60:
        return None
    return values[best]


def weather_at(series: dict[str, Any], target: datetime) -> dict[str, Any] | None:
    """Return a display-ready weather snapshot at a target time."""
    times: list[datetime] = series.get("times") or []
    if not times:
        return None

    # Confirm the target is inside the cached forecast window.
    if target.tzinfo is None:
        target = target.replace(tzinfo=timezone.utc)
    target_utc = target.astimezone(timezone.utc)
    if target_utc < times[0] - timedelta(hours=2) or target_utc > times[-1] + timedelta(hours=2):
        return None

    def value(field: str) -> float | None:
        return series_value(series, field, target_utc)

    wind = value("wind_mph")
    gust = value("gust_mph")
    rain = value("rain_in")
    showers = value("showers_in")
    snow = value("snow_in")
    temp = value("temp_f")
    visibility = value("visibility_mi")
    precip_prob = value("precip_probability")
    code = value("weather_code")

    liquid = (rain or 0) + (showers or 0)
    return {
        "time": target_utc.isoformat().replace("+00:00", "Z"),
        "temp_f": None if temp is None else round(temp, 1),
        "wind_mph": None if wind is None else round(wind, 1),
        "gust_mph": None if gust is None else round(gust, 1),
        "rain_in": round(liquid, 3),
        "snow_in": None if snow is None else round(snow, 3),
        "visibility_mi": None if visibility is None else round(visibility, 1),
        "precip_probability": None if precip_prob is None else round(precip_prob),
        "weather_code": None if code is None else int(code),
    }


def hour_index(series: dict[str, Any], target: datetime) -> int | None:
    """Return the index of the nearest forecast hour for a target time."""
    times = series.get("times") or []
    if not times:
        return None
    if target.tzinfo is None:
        target = target.replace(tzinfo=timezone.utc)
    target_utc = target.astimezone(timezone.utc)
    target_key = target_utc.replace(tzinfo=None, minute=0, second=0, microsecond=0)
    keys = series.get("times_naive") or [item.replace(tzinfo=None) for item in times]
    index = bisect.bisect_left(keys, target_key)
    candidates = [idx for idx in (index, index - 1) if 0 <= idx < len(keys)]
    if not candidates:
        return None
    best = min(candidates, key=lambda idx: abs((keys[idx] - target_key).total_seconds()))
    if abs((keys[best] - target_key).total_seconds()) > 90 * 60:
        return None
    return best


def series_value_at_index(series: dict[str, Any], field: str, index: int | None) -> float | None:
    if index is None:
        return None
    values = series.get(field) or []
    if index < 0 or index >= len(values):
        return None
    return values[index]
