"""Route discovery via the public OSRM demo service.

The app does not try to replace a routing engine. It requests up to three road
alternatives from OSRM and, when the public server only returns one or two,
creates additional legal road routes through via points offset from the primary
corridor. Results are de-duplicated by shape.
"""

from __future__ import annotations

import re
import time
from collections import Counter
from typing import Any, Iterable

import requests
from django.conf import settings

from .geo import (
    Point,
    bearing_degrees,
    destination_point,
    point_at_distance,
    route_length,
    sample_checkpoint_distances,
    cumulative_distances,
)

ROUTE_COLORS = ("#2563EB", "#0D9488", "#7C3AED")
MAX_ROUTES = 3


class RoutingError(Exception):
    pass


def _normalize_road(value: str | None) -> str | None:
    if not value:
        return None
    # OSRM occasionally includes non-ASCII lane labels in refs.
    value = value.encode("ascii", "ignore").decode()
    value = re.sub(r"\s+", " ", value.strip())
    if not value:
        return None
    match = re.match(
        r"^(I|US|SR|SH|FM|CR)\s*-?\s*(\d+[A-Za-z]?)(?:\s|$)",
        value,
        re.IGNORECASE,
    )
    if match:
        prefix = match.group(1).upper()
        prefix = {"SH": "SR"}.get(prefix, prefix)
        return f"{prefix}-{match.group(2).upper()}"
    if len(value) > 38:
        value = value[:36].rstrip() + "…"
    return value


def _road_summary(legs: Iterable[dict[str, Any]]) -> tuple[list[str], str]:
    weights: Counter[str] = Counter()
    for leg in legs or []:
        for step in leg.get("steps") or []:
            distance = float(step.get("distance") or 0)
            if distance < 500:
                continue
            value = step.get("ref") or step.get("name")
            if not value:
                continue
            for part in str(value).split(";"):
                road = _normalize_road(part)
                if road and road.lower() not in {"ramp", "service road", "ferry"}:
                    weights[road] += distance
    roads = [road for road, _ in weights.most_common(8)][:3]
    return roads, " · ".join(roads) if roads else "Highway route"


def _fetch_osrm(waypoints: list[Point], alternatives: int | None = None) -> list[dict[str, Any]]:
    coordinates = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in waypoints)
    url = f"{settings.OSRM_BASE_URL.rstrip('/')}/route/v1/driving/{coordinates}"
    params = {
        "overview": "full",
        "geometries": "geojson",
        "steps": "true",
        "alternatives": str(alternatives) if alternatives else "false",
    }

    last_error: Exception | None = None
    for attempt in range(2):
        try:
            response = requests.get(
                url,
                params=params,
                timeout=30,
                headers={"User-Agent": "StormRoute/1.0 (truck weather routing demo)"},
            )
            if response.status_code == 429:
                raise RoutingError("The public routing service is rate-limiting requests. Try again in a moment.")
            response.raise_for_status()
            payload = response.json()
            if payload.get("code") != "Ok":
                raise RoutingError(
                    f"Routing service could not build a road route ({payload.get('code', 'unknown error')})."
                )
            return payload.get("routes") or []
        except requests.RequestException as exc:
            last_error = exc
            if attempt == 0:
                time.sleep(0.6)
        except ValueError as exc:
            last_error = exc
            break

    raise RoutingError("The routing service is unavailable right now. Please try again.") from last_error


def _normalize_route(raw: dict[str, Any], origin: Point, destination: Point, index: int) -> dict[str, Any]:
    coordinates = (raw.get("geometry") or {}).get("coordinates") or []
    points: list[Point] = [
        (float(lat), float(lon)) for lon, lat in coordinates if lat is not None and lon is not None
    ]
    if len(points) < 2:
        raise RoutingError("The routing service returned an empty route geometry.")

    # Ensure the requested endpoints are present (OSRM snaps to the nearest road).
    if points[0] != origin:
        points.insert(0, origin)
    if points[-1] != destination:
        points.append(destination)

    distance_miles = route_length(points)
    duration_seconds = float(raw.get("duration") or 0)
    if distance_miles <= 0 or duration_seconds <= 0:
        raise RoutingError("The routing service returned an invalid route.")

    roads, road_summary = _road_summary(raw.get("legs") or [])
    return {
        "id": f"route-{index + 1}",
        "color": ROUTE_COLORS[index % len(ROUTE_COLORS)],
        "geometry": points,
        "distance_miles": round(distance_miles, 1),
        "osrm_duration_seconds": duration_seconds,
        "roads": roads,
        "road_summary": road_summary,
    }


def _signature(route: dict[str, Any]) -> tuple[tuple[float, float], ...]:
    points = route["geometry"]
    cumulative = cumulative_distances(points)
    total = cumulative[-1]
    samples = []
    for fraction in (0.04, 0.18, 0.36, 0.55, 0.74, 0.92):
        point = point_at_distance(points, cumulative, total * fraction)
        samples.append((round(point[0], 3), round(point[1], 3)))
    return tuple(samples)


def _is_distinct(candidate: dict[str, Any], accepted: list[dict[str, Any]]) -> bool:
    signature = _signature(candidate)
    for route in accepted:
        existing = _signature(route)
        matches = sum(1 for a, b in zip(signature, existing) if a == b)
        if matches >= 5 and abs(candidate["distance_miles"] - route["distance_miles"]) < max(
            5.0, route["distance_miles"] * 0.01
        ):
            return False
        if signature == existing:
            return False
    return True


def _label_routes(routes: list[dict[str, Any]]) -> None:
    fastest = min(routes, key=lambda item: item["osrm_duration_seconds"])
    fastest_points = fastest["geometry"]
    fastest_lat = sum(point[0] for point in fastest_points) / len(fastest_points)
    used: set[str] = set()

    for route in routes:
        route_points = route["geometry"]
        mean_lat = sum(point[0] for point in route_points) / len(route_points)
        side_delta = mean_lat - fastest_lat
        side = "north" if side_delta > 0.25 else "south" if side_delta < -0.25 else "alternate"

        if route is fastest:
            name = "Fastest route"
            tags = ["Fastest"]
        else:
            top_road = route["roads"][0] if route["roads"] else None
            if top_road and top_road[0] in {"I", "U"}:
                name = f"{top_road} corridor"
            elif side != "alternate":
                name = f"{side.title()} route"
            else:
                name = "Alternate route"
            tags = [side.title()] if side != "alternate" else ["Alternate"]

        if name in used:
            fallback = f"{side.title()} route" if side != "alternate" else "Alternate route"
            if fallback in used:
                fallback = f"Alternate route {len(used) + 1}"
            name = fallback
        used.add(name)
        route["name"] = name
        route["tags"] = tags
        route["is_fastest"] = route is fastest

    # Keep tags tidy and deterministic.
    for route in routes:
        route["tags"] = list(dict.fromkeys(route["tags"]))


def get_route_options(origin: Point, destination: Point) -> tuple[list[dict[str, Any]], list[str]]:
    warnings: list[str] = []
    raw_routes = _fetch_osrm([origin, destination], alternatives=MAX_ROUTES)
    routes = [
        _normalize_route(raw, origin, destination, index)
        for index, raw in enumerate(raw_routes[:MAX_ROUTES])
    ]

    accepted: list[dict[str, Any]] = []
    for route in routes:
        if _is_distinct(route, accepted):
            accepted.append(route)
        if len(accepted) >= MAX_ROUTES:
            break

    primary = accepted[0] if accepted else routes[0]
    primary_miles = primary["distance_miles"]
    primary_geometry = primary["geometry"]
    primary_cumulative = cumulative_distances(primary_geometry)

    base_offset = min(75.0, max(4.0, primary_miles * 0.075))
    offset_options = [base_offset, min(110.0, base_offset * 1.8)]
    fractions = (0.5, 0.34, 0.66, 0.2)
    side_options = (-1, 1)

    attempts = 0
    for offset in offset_options:
        for fraction in fractions:
            center = point_at_distance(primary_geometry, primary_cumulative, primary_miles * fraction)
            before = point_at_distance(
                primary_geometry, primary_cumulative, max(0.0, primary_miles * fraction - 3)
            )
            after = point_at_distance(
                primary_geometry,
                primary_cumulative,
                min(primary_miles, primary_miles * fraction + 3),
            )
            bearing = bearing_degrees(before, after)
            for side in side_options:
                if len(accepted) >= MAX_ROUTES or attempts >= 9:
                    break
                attempts += 1
                via = destination_point(center, bearing + 90 * side, offset)
                try:
                    variants = _fetch_osrm([origin, via, destination], alternatives=None)
                except RoutingError:
                    continue
                if not variants:
                    continue
                candidate = _normalize_route(variants[0], origin, destination, len(accepted))
                allowed_miles = (
                    primary_miles * 1.85 + 20
                    if primary_miles < 120
                    else primary_miles * 1.55 + 80
                )
                if candidate["distance_miles"] > allowed_miles:
                    continue
                if candidate["distance_miles"] < primary_miles * 0.9:
                    # A "via" loop that barely differs is unlikely to be meaningful.
                    continue
                if _is_distinct(candidate, accepted):
                    accepted.append(candidate)
            if len(accepted) >= MAX_ROUTES or attempts >= 9:
                break
        if len(accepted) >= MAX_ROUTES or attempts >= 9:
            break

    if len(accepted) < MAX_ROUTES:
        warnings.append(
            f"Only {len(accepted)} distinct road route(s) were available from the routing service for this pair of locations."
        )

    accepted.sort(key=lambda item: item["osrm_duration_seconds"])
    for index, route in enumerate(accepted):
        route["id"] = f"route-{index + 1}"
        route["color"] = ROUTE_COLORS[index % len(ROUTE_COLORS)]
    _label_routes(accepted)
    return accepted, warnings


def build_checkpoints(
    route: dict[str, Any],
    departure,
    interval_miles: int,
    truck_factor: float,
) -> tuple[list[dict[str, Any]], float]:
    """Create checkpoint skeletons with mile markers and truck-adjusted ETAs."""
    from datetime import timedelta

    points = route["geometry"]
    cumulative = cumulative_distances(points)
    total_miles = cumulative[-1]
    truck_minutes = (route["osrm_duration_seconds"] / 60.0) * truck_factor
    distances = sample_checkpoint_distances(total_miles, interval_miles)

    checkpoints: list[dict[str, Any]] = []
    for distance in distances:
        fraction = 0.0 if total_miles <= 0 else distance / total_miles
        point = point_at_distance(points, cumulative, distance)
        eta = departure + timedelta(minutes=truck_minutes * fraction)
        checkpoints.append(
            {
                "distance_miles": round(distance, 1),
                "lat": round(point[0], 6),
                "lon": round(point[1], 6),
                "eta": eta,
                "progress": round(fraction, 5),
            }
        )
    return checkpoints, truck_minutes
