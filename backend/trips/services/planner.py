"""Trip planning orchestration: routes → weather samples → risk → recommendation."""

from __future__ import annotations

import hashlib
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from django.conf import settings

from .geo import (
    bbox,
    checkpoint_weights,
    corridor_points,
    cumulative_distances,
    point_at_distance,
    route_length,
    simplify_geometry,
)
from .geocoding import GeocodingError, resolve_place
from .risk import LEVEL_LABELS, evaluate_weather
from .routing import RoutingError, build_checkpoints, get_route_options
from .weather import (
    WeatherError,
    fetch_hourly,
    hour_index,
    series_value_at_index,
    weather_at,
)

DEFAULT_LOAD_LB = 40000.0
DEFAULT_INTERVAL_MILES = 25
MAX_LOAD_LB = 120000.0
ALLOWED_INTERVALS = (10, 25, 50)
MAX_DEPARTURE_DAYS = 13
MAX_TRIP_DAYS = 15
DEPARTURE_OFFSETS = (0, 2, 4, 6, 8, 10, 12, 16, 20, 24)


class PlanError(Exception):
    """A user-correctable planning error (HTTP 400)."""


def _iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_departure(value: Any, now: datetime) -> datetime:
    if not value:
        return (now + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
    if not isinstance(value, str):
        raise PlanError("Departure must be an ISO-8601 date/time string.")
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        departure = datetime.fromisoformat(text)
    except ValueError as exc:
        raise PlanError("Departure must be a valid date/time.") from exc
    if departure.tzinfo is None:
        departure = departure.replace(tzinfo=timezone.utc)
    return departure.astimezone(timezone.utc)


def _parse_load(value: Any) -> float:
    if value is None or value == "":
        return DEFAULT_LOAD_LB
    try:
        load = float(str(value).replace(",", ""))
    except (TypeError, ValueError) as exc:
        raise PlanError("Load weight must be a number in pounds.") from exc
    if load < 0 or load > MAX_LOAD_LB:
        raise PlanError(f"Load weight must be between 0 and {MAX_LOAD_LB:,.0f} lb.")
    return load


def _parse_interval(value: Any) -> int:
    if value is None or value == "":
        return DEFAULT_INTERVAL_MILES
    try:
        interval = int(value)
    except (TypeError, ValueError) as exc:
        raise PlanError("Sampling interval must be 10, 25 or 50 miles.") from exc
    if interval not in ALLOWED_INTERVALS:
        raise PlanError("Sampling interval must be 10, 25 or 50 miles.")
    return interval


def _risk_from_index(series: dict[str, Any], index: int | None, load_lb: float) -> dict[str, Any]:
    if index is None:
        raise PlanError("A checkpoint falls outside the available forecast window.")

    def value(field: str) -> float | None:
        return series_value_at_index(series, field, index)

    rain = (value("rain_in") or 0) + (value("showers_in") or 0)
    return evaluate_weather(
        wind_mph=value("wind_mph") or 0,
        gust_mph=value("gust_mph"),
        rain_in=rain,
        snow_in=value("snow_in") or 0,
        temp_f=value("temp_f"),
        visibility_mi=value("visibility_mi"),
        precip_probability=value("precip_probability"),
        load_lb=load_lb,
    )


def _metrics_from_levels(levels: list[int], weights: list[float]) -> dict[str, Any]:
    level_miles = [0.0] * 5
    for level, weight in zip(levels, weights):
        level_miles[max(0, min(4, int(level)))] += weight
    total = sum(weights) or 1.0
    avg = sum(level * weight for level, weight in zip(levels, weights)) / total
    return {
        "avg_risk_level": round(avg, 2),
        "avg_risk_label": LEVEL_LABELS[round(avg)] if avg < 4.5 else "No travel",
        "max_risk_level": max(levels) if levels else 0,
        "max_risk_label": LEVEL_LABELS[max(levels)] if levels else "Low",
        "level_miles": {
            "low": round(level_miles[0], 1),
            "moderate": round(level_miles[1], 1),
            "high": round(level_miles[2], 1),
            "severe": round(level_miles[3], 1),
            "no_travel": round(level_miles[4], 1),
        },
        "high_miles": round(level_miles[2], 1),
        "severe_miles": round(level_miles[3] + level_miles[4], 1),
        "no_travel_miles": round(level_miles[4], 1),
        "moderate_miles": round(level_miles[1], 1),
        "low_miles": round(level_miles[0], 1),
    }


def _build_alerts(checkpoints: list[dict[str, Any]], weights: list[float]) -> list[dict[str, Any]]:
    groups: list[list[tuple[dict[str, Any], float]]] = []
    current: list[tuple[dict[str, Any], float]] = []

    for checkpoint, weight in zip(checkpoints, weights):
        if checkpoint["risk"]["level"] >= 2:
            current.append((checkpoint, weight))
        elif current:
            groups.append(current)
            current = []
    if current:
        groups.append(current)

    alerts: list[dict[str, Any]] = []
    for group in groups:
        level = max(item[0]["risk"]["level"] for item in group)
        start = group[0][0]
        end = group[-1][0]
        group_miles = sum(weight for _, weight in group)
        if len(group) == 1:
            group_miles = max(group_miles, 1.0)

        factor_scores: Counter[str] = Counter()
        factor_labels: dict[str, int] = {}
        max_wind = 0.0
        max_rain = 0.0
        max_snow = 0.0
        for checkpoint, weight in group:
            risk = checkpoint["risk"]
            max_wind = max(max_wind, float(risk["wind"]["value"]))
            max_rain = max(max_rain, float(risk["rain"]["value"]))
            max_snow = max(max_snow, float(risk["snow"]["value"]))
            for driver in risk["drivers"]:
                if driver["level"] >= 2:
                    factor_scores[driver["factor"]] += weight * driver["level"]
                    factor_labels[driver["factor"]] = max(
                        factor_labels.get(driver["factor"], 0), driver["level"]
                    )

        label_by_factor = {"wind": "wind", "rain": "rain", "snow": "snow"}
        ordered_factors = [factor for factor, _ in factor_scores.most_common(2)]
        factor_text = " & ".join(label_by_factor.get(factor, factor) for factor in ordered_factors)
        detail_parts = []
        if max_wind >= 25:
            detail_parts.append(f"{max_wind:.0f} mph wind")
        if max_rain >= 0.10:
            detail_parts.append(f"{max_rain:.2f} in/hr rain")
        if max_snow >= 0.5:
            detail_parts.append(f"{max_snow:.2f} in/hr snow")
        detail = ", ".join(detail_parts) if detail_parts else "threshold exceeded"

        alerts.append(
            {
                "level": level,
                "level_label": LEVEL_LABELS[level],
                "title": f"{LEVEL_LABELS[level]} {factor_text or 'weather'}",
                "message": f"{factor_text.capitalize() or 'Weather'} from mile {start['distance_miles']:.0f} to "
                f"{end['distance_miles']:.0f} ({group_miles:.0f} mi). {detail.capitalize()}.",
                "start_mile": start["distance_miles"],
                "end_mile": end["distance_miles"],
                "start_eta": _iso(start["eta"]),
                "end_eta": _iso(end["eta"]),
                "miles": round(group_miles, 1),
                "factors": ordered_factors,
                "driver_levels": factor_labels,
                "detail": detail,
            }
        )

    alerts.sort(key=lambda item: (-item["level"], item["start_mile"]))
    return alerts[:5]


def _summarize(
    checkpoints: list[dict[str, Any]],
    weights: list[float],
    total_miles: float,
) -> dict[str, Any]:
    levels = [checkpoint["risk"]["level"] for checkpoint in checkpoints]
    metrics = _metrics_from_levels(levels, weights)
    for checkpoint, weight in zip(checkpoints, weights):
        checkpoint["segment_miles"] = round(weight, 1)

    driver_miles: Counter[str] = Counter()
    for checkpoint, weight in zip(checkpoints, weights):
        for driver in checkpoint["risk"]["drivers"]:
            if driver["level"] >= 2:
                driver_miles[driver["factor"]] += weight
    primary_concern = driver_miles.most_common(1)[0][0] if driver_miles else None
    concern_labels = {"wind": "Wind", "rain": "Rain", "snow": "Snow"}
    severe_miles = metrics["severe_miles"]
    no_travel = metrics["no_travel_miles"]
    high = metrics["high_miles"]

    if no_travel > 0.4:
        headline = f"{no_travel:.0f} mi of no-travel conditions"
    elif severe_miles > 0.4:
        headline = f"{severe_miles:.0f} mi of severe weather exposure"
    elif high > 0.4:
        headline = f"{high:.0f} mi of high-risk weather"
    elif metrics["moderate_miles"] > 0.4:
        headline = "Only moderate weather exposure"
    else:
        headline = "Clear weather across the corridor"

    return {
        **metrics,
        "total_miles": round(total_miles, 1),
        "checkpoint_count": len(checkpoints),
        "critical_checkpoint_count": sum(1 for level in levels if level >= 2),
        "primary_concern": primary_concern,
        "primary_concern_label": concern_labels.get(primary_concern, None),
        "headline": headline,
        "alerts": _build_alerts(checkpoints, weights),
        "ice_checkpoints": sum(1 for checkpoint in checkpoints if checkpoint["risk"]["ice_risk"]),
    }


def _recommendation(
    routes: list[dict[str, Any]], warnings: list[str]
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    fastest = min(routes, key=lambda item: item["duration_minutes"])
    ranked = sorted(
        routes,
        key=lambda item: (
            item["summary"]["severe_miles"],
            item["summary"]["no_travel_miles"],
            item["summary"]["high_miles"],
            item["summary"]["avg_risk_level"],
            item["duration_minutes"],
        ),
    )
    for index, route in enumerate(ranked, start=1):
        route["rank"] = index
        route["recommended"] = index == 1
        route["is_fastest"] = route["id"] == fastest["id"]
        if route["recommended"]:
            route["tags"] = list(dict.fromkeys([*route["tags"], "Lowest risk"]))

    best = ranked[0]
    runner = ranked[1] if len(ranked) > 1 else None
    reasons: list[str] = []
    tradeoffs: list[str] = []

    if best["summary"]["no_travel_miles"] > 0.4:
        reasons.append(
            f"Fewest severe-risk miles, but {best['summary']['no_travel_miles']:.0f} mi still reach no-travel thresholds."
        )
    elif best["summary"]["severe_miles"] <= 0.4:
        reasons.append("No severe-risk or no-travel miles on this corridor.")
    else:
        reasons.append(f"Lowest severe-weather exposure ({best['summary']['severe_miles']:.0f} severe mi).")

    if runner:
        severe_delta = runner["summary"]["severe_miles"] - best["summary"]["severe_miles"]
        high_delta = runner["summary"]["high_miles"] - best["summary"]["high_miles"]
        avg_delta = runner["summary"]["avg_risk_level"] - best["summary"]["avg_risk_level"]
        if severe_delta > 0.4:
            reasons.append(
                f"{severe_delta:.0f} fewer severe-risk miles than {runner['name']}."
            )
        if high_delta > 0.4:
            reasons.append(f"{high_delta:.0f} fewer high-risk miles than the next-best route.")
        if severe_delta <= 0.4 and high_delta <= 0.4 and avg_delta > 0.03:
            reasons.append(f"Lower average risk ({best['summary']['avg_risk_level']:.2f} vs {runner['summary']['avg_risk_level']:.2f}).")

    if best["summary"]["primary_concern_label"]:
        concern = f"Main exposure: {best['summary']['primary_concern_label'].lower()}."
        reasons.append(concern)

    if best["id"] == fastest["id"]:
        reasons.append("It is also the fastest option.")
    else:
        time_delta = best["duration_minutes"] - fastest["duration_minutes"]
        tradeoffs.append(
            f"{time_delta:.0f} min longer than {fastest['name']}, the fastest option."
        )

    if best["summary"]["no_travel_miles"] > 0.4:
        message = (
            "Every route was ranked by severe weather exposure, but the best route still "
            "includes no-travel conditions. Delaying departure may produce a safer plan."
        )
        if message not in warnings:
            warnings.append(message)

    recommendation = {
        "route_id": best["id"],
        "name": best["name"],
        "headline": f"{best['name']} is the safest weather/time balance.",
        "reasons": reasons[:4],
        "tradeoffs": tradeoffs,
        "fastest_route_id": fastest["id"],
        "fastest_duration_minutes": round(fastest["duration_minutes"], 1),
        "severe_miles_saved_vs_next": round(
            (runner["summary"]["severe_miles"] - best["summary"]["severe_miles"]), 1
        )
        if runner
        else 0,
        "warning": best["summary"]["no_travel_miles"] > 0.4,
    }
    return recommendation, ranked


def _departure_optimizer(
    route: dict[str, Any],
    series_by_checkpoint: list[dict[str, Any]],
    weights: list[float],
    departure: datetime,
    load_lb: float,
) -> dict[str, Any]:
    options: list[dict[str, Any]] = []
    for offset in DEPARTURE_OFFSETS:
        levels: list[int] = []
        available = True
        for checkpoint, series in zip(route["checkpoints"], series_by_checkpoint):
            target = checkpoint["eta"] + timedelta(hours=offset)
            index = hour_index(series, target)
            if index is None:
                available = False
                break
            levels.append(_risk_from_index(series, index, load_lb)["level"])
        if not available:
            continue
        metrics = _metrics_from_levels(levels, weights)
        options.append(
            {
                "offset_hours": offset,
                "departure": _iso(departure + timedelta(hours=offset)),
                "arrival": _iso(departure + timedelta(hours=offset) + timedelta(minutes=route["duration_minutes"])),
                **metrics,
            }
        )

    if not options:
        return {
            "window_hours": 24,
            "best_offset_hours": 0,
            "best_departure": _iso(departure),
            "options": [],
            "headline": "A shifted-departure comparison was not available.",
            "savings": {"severe_miles": 0, "high_miles": 0, "avg_risk_level": 0},
        }

    best = min(
        options,
        key=lambda item: (
            item["severe_miles"],
            item["no_travel_miles"],
            item["high_miles"],
            item["avg_risk_level"],
            item["offset_hours"],
        ),
    )
    current = next((item for item in options if item["offset_hours"] == 0), options[0])
    savings = {
        "severe_miles": round(current["severe_miles"] - best["severe_miles"], 1),
        "high_miles": round(current["high_miles"] - best["high_miles"], 1),
        "avg_risk_level": round(current["avg_risk_level"] - best["avg_risk_level"], 2),
    }
    if best["offset_hours"] == 0:
        headline = "Your planned departure is already the best 24-hour window."
    elif savings["severe_miles"] > 0.4 or savings["high_miles"] > 0.4:
        headline = (
            f"Leaving {best['offset_hours']}h later reduces exposure by "
            f"{max(savings['severe_miles'], 0):.0f} severe mi and "
            f"{max(savings['high_miles'], 0):.0f} high-risk mi."
        )
    else:
        headline = f"Leaving {best['offset_hours']}h later gives a slightly lower average risk."

    return {
        "window_hours": 24,
        "best_offset_hours": best["offset_hours"],
        "best_departure": best["departure"],
        "current": current,
        "best": best,
        "options": options,
        "headline": headline,
        "savings": savings,
    }


def _build_heatmap(
    route: dict[str, Any],
    departure: datetime,
    load_lb: float,
    now: datetime,
    max_forecast_date,
) -> tuple[dict[str, Any], list[str]]:
    warnings: list[str] = []
    geometry = route["_full_geometry"]
    cumulative = cumulative_distances(geometry)
    total_miles = cumulative[-1]
    cells_points = corridor_points(geometry, total_miles, cumulative)

    start = departure.replace(minute=0, second=0, microsecond=0)
    now_hour = now.replace(minute=0, second=0, microsecond=0)
    if start < now_hour:
        start = now_hour
    end = start + timedelta(hours=48)
    start_date = start.date()
    end_date = min(end.date(), max_forecast_date)
    if end_date < start_date:
        raise PlanError("The heatmap forecast window is outside the 16-day forecast horizon.")

    series_list = fetch_hourly(cells_points, start_date, end_date)
    cells: list[dict[str, Any]] = []
    level_columns: list[list[int]] = [[] for _ in range(49)]

    for (lat, lon), series in zip(cells_points, series_list):
        levels: list[int | None] = []
        for hour in range(49):
            target = start + timedelta(hours=hour)
            index = hour_index(series, target)
            if index is None:
                levels.append(None)
                continue
            level = _risk_from_index(series, index, load_lb)["level"]
            levels.append(level)
            level_columns[hour].append(level)
        cells.append(
            {
                "lat": round(lat, 4),
                "lon": round(lon, 4),
                "levels": levels,
            }
        )

    hour_summary = []
    for hour in range(49):
        values = level_columns[hour]
        if values:
            avg = sum(values) / len(values)
            hour_summary.append(
                {
                    "offset": hour,
                    "time": _iso(start + timedelta(hours=hour)),
                    "avg_level": round(avg, 2),
                    "max_level": max(values),
                    "severe_cells": sum(1 for value in values if value >= 3),
                    "no_travel_cells": sum(1 for value in values if value >= 4),
                }
            )
        else:
            hour_summary.append(
                {
                    "offset": hour,
                    "time": _iso(start + timedelta(hours=hour)),
                    "avg_level": 0,
                    "max_level": 0,
                    "severe_cells": 0,
                    "no_travel_cells": 0,
                }
            )

    missing = sum(1 for cell in cells for value in cell["levels"] if value is None)
    if missing:
        warnings.append(
            "Some heatmap cells fall beyond the forecast window near the end of the 48-hour slider."
        )

    return (
        {
            "route_id": route["id"],
            "start_time": _iso(start),
            "hour_count": 49,
            "corridor_width_miles": 40,
            "cells": cells,
            "hour_summary": hour_summary,
            "bounds": bbox([*geometry, *cells_points]),
        },
        warnings,
    )


def build_plan(payload: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    if not isinstance(payload, dict):
        raise PlanError("Request body must be a JSON object.")

    try:
        origin = resolve_place(payload.get("origin"), "Origin")
        destination = resolve_place(payload.get("destination"), "Destination")
    except GeocodingError as exc:
        raise PlanError(str(exc)) from exc

    departure = _parse_departure(payload.get("departure"), now)
    if departure < now - timedelta(minutes=10):
        raise PlanError("Departure must be in the future. Please choose a new departure time.")
    if departure > now + timedelta(days=MAX_DEPARTURE_DAYS):
        raise PlanError(
            f"Departure is beyond the {settings.MAX_FORECAST_DAYS}-day forecast horizon. "
            f"Choose a time within the next {MAX_DEPARTURE_DAYS} days."
        )

    load_lb = _parse_load(payload.get("load_lb"))
    interval = _parse_interval(payload.get("interval_miles"))
    truck_factor = float(settings.TRUCK_SPEED_FACTOR)

    warnings: list[str] = []
    routes, routing_warnings = get_route_options(
        (origin["latitude"], origin["longitude"]),
        (destination["latitude"], destination["longitude"]),
    )
    warnings.extend(routing_warnings)
    if not routes:
        raise PlanError("No road route could be found between those locations.")

    for route in routes:
        route["_full_geometry"] = route["geometry"]
        checkpoints, truck_minutes = build_checkpoints(
            route, departure, interval, truck_factor
        )
        route["checkpoints"] = checkpoints
        route["duration_minutes"] = truck_minutes
        route["geometry"] = simplify_geometry(route["geometry"])

    max_forecast_date = (now + timedelta(days=settings.MAX_FORECAST_DAYS - 1)).date()
    latest_eta = max(checkpoint["eta"] for route in routes for checkpoint in route["checkpoints"])
    if latest_eta > now + timedelta(days=MAX_TRIP_DAYS):
        raise PlanError(
            f"This trip arrives beyond the {settings.MAX_FORECAST_DAYS}-day weather forecast. "
            "Choose a shorter trip or a closer destination."
        )
    if latest_eta.date() > max_forecast_date:
        raise PlanError(
            "This trip extends beyond the available weather forecast. "
            "Choose an earlier departure or a closer destination."
        )

    # Fetch one weather time series per unique checkpoint, then attach risks.
    unique_points: list[tuple[float, float]] = []
    point_index: dict[tuple[float, float], int] = {}
    for route in routes:
        for checkpoint in route["checkpoints"]:
            key = (round(checkpoint["lat"], 4), round(checkpoint["lon"], 4))
            if key not in point_index:
                point_index[key] = len(unique_points)
                unique_points.append(key)

    optimizer_end = latest_eta + timedelta(hours=24)
    checkpoint_end_date = min(max_forecast_date, optimizer_end.date())
    checkpoint_start_date = max(departure.date(), now.date())
    if checkpoint_end_date < checkpoint_start_date:
        raise PlanError("The forecast window for this trip is not available yet.")
    series_for_points = fetch_hourly(unique_points, checkpoint_start_date, checkpoint_end_date)
    series_by_key = dict(zip(point_index.keys(), series_for_points))

    series_by_route: dict[str, list[dict[str, Any]]] = {}
    for route in routes:
        route_series: list[dict[str, Any]] = []
        for checkpoint in route["checkpoints"]:
            key = (round(checkpoint["lat"], 4), round(checkpoint["lon"], 4))
            series = series_by_key[key]
            snapshot = weather_at(series, checkpoint["eta"])
            if snapshot is None:
                raise PlanError(
                    "The weather forecast does not yet cover the full trip. "
                    "Try a departure closer to today."
                )
            risk = evaluate_weather(
                wind_mph=snapshot["wind_mph"],
                gust_mph=snapshot["gust_mph"],
                rain_in=snapshot["rain_in"],
                snow_in=snapshot["snow_in"],
                temp_f=snapshot["temp_f"],
                visibility_mi=snapshot["visibility_mi"],
                precip_probability=snapshot["precip_probability"],
                load_lb=load_lb,
            )
            checkpoint["weather"] = snapshot
            checkpoint["risk"] = risk
            route_series.append(series)
        series_by_route[route["id"]] = route_series

    weights_by_route: dict[str, list[float]] = {}
    for route in routes:
        distances = [checkpoint["distance_miles"] for checkpoint in route["checkpoints"]]
        weights = checkpoint_weights(distances, route["distance_miles"])
        weights_by_route[route["id"]] = weights
        route["summary"] = _summarize(route["checkpoints"], weights, route["distance_miles"])

    recommendation, ranked = _recommendation(routes, warnings)
    best_route = next(route for route in ranked if route["recommended"])

    optimizer = _departure_optimizer(
        best_route,
        series_by_route[best_route["id"]],
        weights_by_route[best_route["id"]],
        departure,
        load_lb,
    )

    heatmap, heatmap_warnings = _build_heatmap(
        best_route, departure, load_lb, now, max_forecast_date
    )
    warnings.extend(heatmap_warnings)

    all_geometries = [point for route in ranked for point in route["_full_geometry"]]
    origin_label = origin["label"]
    destination_label = destination["label"]

    serialized_routes = []
    for route in ranked:
        duration_minutes = route["duration_minutes"]
        serialized_routes.append(
            {
                "id": route["id"],
                "name": route["name"],
                "tags": route["tags"],
                "color": route["color"],
                "road_summary": route["road_summary"],
                "distance_miles": round(route["distance_miles"], 1),
                "duration_minutes": round(duration_minutes, 1),
                "drive_hours": round(duration_minutes / 60.0, 2),
                "arrival": _iso(departure + timedelta(minutes=duration_minutes)),
                "is_fastest": route["is_fastest"],
                "recommended": route["recommended"],
                "rank": route["rank"],
                "geometry": [
                    [round(lat, 5), round(lon, 5)] for lat, lon in route["geometry"]
                ],
                "checkpoints": [
                    {
                        "distance_miles": checkpoint["distance_miles"],
                        "lat": checkpoint["lat"],
                        "lon": checkpoint["lon"],
                        "eta": _iso(checkpoint["eta"]),
                        "segment_miles": checkpoint.get("segment_miles", 0),
                        "weather": checkpoint["weather"],
                        "risk": checkpoint["risk"],
                    }
                    for checkpoint in route["checkpoints"]
                ],
                "summary": route["summary"],
            }
        )

    sample_count = sum(len(route["checkpoints"]) for route in ranked)
    warnings = list(dict.fromkeys(warnings))

    return {
        "meta": {
            "generated_at": _iso(now),
            "departure": _iso(departure),
            "origin": origin,
            "destination": destination,
            "load_lb": load_lb,
            "interval_miles": interval,
            "truck_speed_factor": truck_factor,
            "units": {"distance": "miles", "speed": "mph", "precipitation": "in/hr", "temperature": "°F"},
            "sample_count": sample_count,
            "route_count": len(serialized_routes),
            "forecast_horizon_days": settings.MAX_FORECAST_DAYS,
            "rules_version": "2026.1",
            "origin_label": origin_label,
            "destination_label": destination_label,
            "bounds": bbox(all_geometries),
        },
        "recommended_route_id": best_route["id"],
        "recommendation": recommendation,
        "routes": serialized_routes,
        "departure_optimizer": optimizer,
        "heatmap": heatmap,
        "warnings": warnings,
        "data_sources": [
            {"name": "OSRM", "role": "Truck road routing and alternatives", "url": "https://project-osrm.org"},
            {"name": "Open-Meteo", "role": "Hourly forecast", "url": "https://open-meteo.com"},
            {"name": "Photon", "role": "Address and place geocoding", "url": "https://photon.komoot.io"},
            {"name": "OpenStreetMap / CARTO", "role": "Map tiles", "url": "https://www.openstreetmap.org"},
        ],
    }


def plan_cache_key(payload: dict[str, Any]) -> str | None:
    """Stable cache key for a validated planning request, if possible."""
    try:
        origin = resolve_place(payload.get("origin"), "Origin")
        destination = resolve_place(payload.get("destination"), "Destination")
        departure = _parse_departure(payload.get("departure"), datetime.now(timezone.utc))
        load = _parse_load(payload.get("load_lb"))
        interval = _parse_interval(payload.get("interval_miles"))
    except (PlanError, GeocodingError):
        return None
    raw = (
        f"{origin['latitude']:.4f},{origin['longitude']:.4f}|"
        f"{destination['latitude']:.4f},{destination['longitude']:.4f}|"
        f"{departure.isoformat()}|"
        f"{round(load, -2)}|{interval}"
    )
    return "plan:" + hashlib.sha1(raw.encode("utf-8")).hexdigest()
