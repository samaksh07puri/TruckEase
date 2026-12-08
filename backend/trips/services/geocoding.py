"""Forward geocoding with Photon, falling back to Open-Meteo.

Photon (OpenStreetMap data) handles street addresses and city searches without
an API key. Open-Meteo geocoding is retained as a fallback and as a provider
that is already part of the weather stack.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any

import requests
from django.conf import settings
from django.core.cache import cache

COORDINATE_RE = re.compile(
    r"^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$"
)


class GeocodingError(Exception):
    pass


def _is_us_coordinate(lat: float, lon: float) -> bool:
    # Continental US + Alaska + Hawaii (rough bounds)
    continental = 24.396308 <= lat <= 49.384358 and -125.0 <= lon <= -66.93457
    alaska = 51.0 <= lat <= 71.5388 and -179.148909 <= lon <= -129.974167
    hawaii = 18.5 <= lat <= 20.9 and -160.5 <= lon <= -154.5
    return continental or alaska or hawaii


def _direct_coordinates(query: str) -> dict[str, Any] | None:
    match = COORDINATE_RE.match(query)
    if not match:
        return None
    lat, lon = float(match.group(1)), float(match.group(2))
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise GeocodingError("Coordinates are outside valid latitude/longitude ranges.")
    if not _is_us_coordinate(lat, lon):
        return None
    hemisphere_lat = "N" if lat >= 0 else "S"
    hemisphere_lon = "E" if lon >= 0 else "W"
    return {
        "id": "coordinates",
        "label": f"{abs(lat):.4f}°{hemisphere_lat}, {abs(lon):.4f}°{hemisphere_lon}",
        "name": "Dropped pin",
        "admin1": None,
        "country": None,
        "country_code": None,
        "latitude": lat,
        "longitude": lon,
        "timezone": "UTC",
        "population": None,
        "context": None,
    }


def _photon_result(feature: dict[str, Any]) -> dict[str, Any] | None:
    properties = feature.get("properties") or {}
    coordinates = (feature.get("geometry") or {}).get("coordinates") or []
    if len(coordinates) < 2:
        return None
    try:
        longitude, latitude = float(coordinates[0]), float(coordinates[1])
    except (TypeError, ValueError):
        return None

    name = (
        properties.get("name")
        or properties.get("street")
        or properties.get("city")
        or properties.get("locality")
        or "Unknown place"
    )
    city = properties.get("city") or properties.get("locality") or properties.get("county")
    state = properties.get("state")
    country = properties.get("country")
    parts = [name]
    for value in (city, state, country):
        if value and value not in parts:
            parts.append(value)

    street = properties.get("street")
    house_number = properties.get("housenumber")
    context = None
    if street:
        context = " ".join(part for part in (house_number, street) if part)

    return {
        "id": properties.get("osm_id") or properties.get("osm_type") or name,
        "label": ", ".join(parts),
        "name": name,
        "admin1": state or city,
        "country": country,
        "country_code": properties.get("countrycode"),
        "latitude": round(latitude, 5),
        "longitude": round(longitude, 5),
        "timezone": None,
        "population": None,
        "context": context,
    }


def _is_us_result(item: dict[str, Any]) -> bool:
    code = str(item.get("country_code") or "").upper()
    if code == "US":
        return True
    country = str(item.get("country") or "").strip().lower()
    return country in {"united states", "united states of america", "usa"}


def _search_photon(query: str, limit: int) -> list[dict[str, Any]]:
    response = requests.get(
        settings.GEOCODING_BASE_URL,
        params={
            "q": query,
            "limit": max(limit * 3, 10),
            "lang": "en",
            "lat": 39.5,
            "lon": -98.35,
            "zoom": 5,
            "location_bias_scale": 0.6,
        },
        timeout=12,
        headers={"User-Agent": "StormRoute/1.0 (weather-aware truck routing demo)"},
    )
    response.raise_for_status()
    payload = response.json()
    results = []
    for feature in payload.get("features") or []:
        parsed = _photon_result(feature)
        if parsed and _is_us_result(parsed):
            results.append(parsed)
        if len(results) >= limit:
            break
    return results


def _search_open_meteo(query: str, limit: int) -> list[dict[str, Any]]:
    response = requests.get(
        settings.GEOCODING_FALLBACK_URL,
        params={
            "name": query,
            "count": limit,
            "language": "en",
            "format": "json",
            "countryCode": "US",
        },
        timeout=12,
        headers={"User-Agent": "StormRoute/1.0 (weather-aware truck routing demo)"},
    )
    response.raise_for_status()
    payload = response.json()
    results: list[dict[str, Any]] = []
    for item in payload.get("results") or []:
        name = item.get("name") or "Unknown place"
        admin1 = item.get("admin1")
        country = item.get("country") or item.get("country_code") or ""
        label_parts = [name]
        if admin1 and admin1 != name:
            label_parts.append(admin1)
        if country and country not in label_parts:
            label_parts.append(country)
        results.append(
            {
                "id": item.get("id"),
                "label": ", ".join(label_parts),
                "name": name,
                "admin1": admin1,
                "country": country,
                "country_code": item.get("country_code"),
                "latitude": round(float(item["latitude"]), 5),
                "longitude": round(float(item["longitude"]), 5),
                "timezone": item.get("timezone"),
                "population": item.get("population"),
                "context": None,
            }
        )
    return results


def search_places(query: str, limit: int = 6) -> list[dict[str, Any]]:
    query = (query or "").strip()
    if len(query) < 2:
        return []

    direct = _direct_coordinates(query)
    if direct:
        return [direct]

    limit = max(1, min(int(limit), 10))
    cache_key = "geocode:v3:us:" + hashlib.sha1(
        f"{query.lower()}:{limit}".encode("utf-8")
    ).hexdigest()
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    errors: list[Exception] = []
    results: list[dict[str, Any]] = []

    try:
        results = [item for item in _search_photon(query, limit) if _is_us_result(item)]
    except (requests.RequestException, ValueError, KeyError) as exc:
        errors.append(exc)

    if not results:
        try:
            results = [item for item in _search_open_meteo(query, limit) if _is_us_result(item)]
        except (requests.RequestException, ValueError, KeyError) as exc:
            errors.append(exc)

    results = results[:limit]

    if not results and len(errors) >= 2:
        raise GeocodingError("The location search service is unavailable.") from errors[-1]

    cache.set(cache_key, results, 60 * 60 * 12)
    return results


def resolve_place(value: Any, fallback_label: str = "Location") -> dict[str, Any]:
    """Accept a geocoded dict, a coordinate string, or a free-text query."""
    if isinstance(value, dict) and value.get("latitude") is not None and value.get("longitude") is not None:
        try:
            lat = float(value["latitude"])
            lon = float(value["longitude"])
        except (TypeError, ValueError) as exc:
            raise GeocodingError("Invalid coordinates in the request.") from exc
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise GeocodingError("Coordinates are outside valid ranges.")
        return {
            "label": str(value.get("label") or fallback_label),
            "latitude": round(lat, 5),
            "longitude": round(lon, 5),
        }

    if isinstance(value, str):
        query = value.strip()
        if not query:
            raise GeocodingError(f"{fallback_label} is required.")
        direct = _direct_coordinates(query)
        if direct:
            return {
                "label": direct["label"],
                "latitude": direct["latitude"],
                "longitude": direct["longitude"],
            }
        matches = search_places(query, limit=1)
        if not matches:
            raise GeocodingError(f"No location found for “{query}” ({fallback_label.lower()}).")
        match = matches[0]
        return {
            "label": match["label"],
            "latitude": match["latitude"],
            "longitude": match["longitude"],
        }

    raise GeocodingError(f"{fallback_label} is required.")
