"""Weather risk classification and load-specific escalation rules.

The thresholds in this module are the single source of truth for the API. The
frontend mirrors the human-readable labels, not the calculations.
"""

from __future__ import annotations

from typing import Any

LOW = 0
MODERATE = 1
HIGH = 2
SEVERE = 3
NO_TRAVEL = 4

LEVEL_KEYS = ("low", "moderate", "high", "severe", "no_travel")
LEVEL_LABELS = ("Low", "Moderate", "High", "Severe", "No travel")

WEIGHT_THRESHOLD_NOTE = 30000  # lb
WEIGHT_THRESHOLD_SEVERE = 40000  # lb


def level_key(level: int | None) -> str | None:
    if level is None:
        return None
    return LEVEL_KEYS[max(LOW, min(NO_TRAVEL, int(level)))]


def level_label(level: int | None) -> str | None:
    if level is None:
        return None
    return LEVEL_LABELS[max(LOW, min(NO_TRAVEL, int(level)))]


def wind_level(mph: float | None) -> int:
    """Classify sustained wind in mph using the supplied trucking rules."""
    value = float(mph or 0)
    if value < 25:
        return LOW
    if value < 35:
        return MODERATE
    if value < 45:
        return HIGH
    if value < 55:
        return SEVERE
    return NO_TRAVEL


def rain_level(inches_per_hour: float | None) -> int:
    """Classify liquid precipitation rate in inches/hour."""
    value = float(inches_per_hour or 0)
    if value < 0.10:
        return LOW
    if value < 0.25:
        return MODERATE
    if value <= 0.50:
        return HIGH
    if value <= 1.00:
        return SEVERE
    return NO_TRAVEL


def snow_level(inches_per_hour: float | None) -> int:
    """Classify snowfall rate in inches/hour."""
    value = float(inches_per_hour or 0)
    if value < 0.5:
        return LOW
    if value < 1.0:
        return MODERATE
    if value < 2.0:
        return HIGH
    if value <= 3.0:
        return SEVERE
    return NO_TRAVEL


def load_adjusted_wind_level(
    mph: float | None, load_lb: float | None
) -> tuple[int, bool, str | None]:
    """Apply the load-specific wind rules.

    Returns (level, was_escalated, explanation).
    """
    base = wind_level(mph)
    wind = float(mph or 0)
    load = float(load_lb or 0)

    if wind >= 55:
        return NO_TRAVEL, base != NO_TRAVEL, "Winds at or above 55 mph prohibit travel for every load."
    if wind >= 45 and load > WEIGHT_THRESHOLD_NOTE:
        return (
            NO_TRAVEL,
            True,
            f"{load:,.0f} lb load + {wind:.0f} mph wind exceeds the 45–54 mph / 30,000 lb limit.",
        )
    if wind >= 35 and load > WEIGHT_THRESHOLD_SEVERE:
        return (
            SEVERE,
            True,
            f"{load:,.0f} lb load escalates 35–44 mph wind from High to Severe.",
        )
    return base, False, None


def _metric(
    factor: str,
    label: str,
    value: float,
    unit: str,
    level: int,
    detail: str,
) -> dict[str, Any]:
    return {
        "factor": factor,
        "label": label,
        "value": round(float(value), 2),
        "unit": unit,
        "level": level,
        "level_label": level_label(level),
        "detail": detail,
    }


def evaluate_weather(
    *,
    wind_mph: float | None,
    gust_mph: float | None = None,
    rain_in: float | None = None,
    snow_in: float | None = None,
    temp_f: float | None = None,
    visibility_mi: float | None = None,
    precip_probability: float | None = None,
    load_lb: float | None = None,
) -> dict[str, Any]:
    """Return the combined risk for one checkpoint.

    Overall risk is the highest of wind (after load escalation), rain and snow.
    Ice and visibility are returned as advisories and do not silently change the
    supplied rules.
    """
    wind = float(wind_mph or 0)
    rain = float(rain_in or 0)
    snow = float(snow_in or 0)

    wind_lvl, escalated, load_note = load_adjusted_wind_level(wind, load_lb)
    rain_lvl = rain_level(rain)
    snow_lvl = snow_level(snow)
    overall = max(wind_lvl, rain_lvl, snow_lvl)

    drivers = [
        _metric(
            "wind",
            "Wind",
            wind,
            "mph",
            wind_lvl,
            "No-travel wind" if wind_lvl == NO_TRAVEL else "Sustained wind",
        ),
        _metric("rain", "Rain", rain, "in/hr", rain_lvl, "Liquid precipitation rate"),
        _metric("snow", "Snow", snow, "in/hr", snow_lvl, "Snowfall rate"),
    ]
    active = [driver for driver in drivers if driver["level"] > LOW]
    active.sort(key=lambda item: (-item["level"], item["factor"] != "wind"))

    notes: list[str] = []
    if load_note:
        notes.append(load_note)
    if gust_mph is not None and float(gust_mph) >= 40:
        notes.append(f"Gusts to {float(gust_mph):.0f} mph.")
    ice_risk = bool(
        temp_f is not None
        and float(temp_f) <= 34
        and (rain >= 0.005 or snow > 0)
    )
    if ice_risk:
        notes.append("Freezing temperatures with precipitation — watch for black ice.")
    if visibility_mi is not None and float(visibility_mi) < 1:
        notes.append(f"Visibility reduced to {float(visibility_mi):.1f} mi.")
    if precip_probability is not None and float(precip_probability) >= 70 and rain + snow < 0.01:
        notes.append(f"{float(precip_probability):.0f}% precipitation probability.")

    return {
        "level": overall,
        "key": level_key(overall),
        "label": level_label(overall),
        "drivers": active,
        "primary_driver": active[0]["factor"] if active else None,
        "wind": drivers[0],
        "rain": drivers[1],
        "snow": drivers[2],
        "load_adjusted": escalated,
        "load_note": load_note,
        "ice_risk": ice_risk,
        "notes": notes,
    }
