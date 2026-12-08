"""JSON API endpoints for StormRoute."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .services.geocoding import GeocodingError, search_places
from .services.planner import PlanError, build_plan, plan_cache_key
from .services.routing import RoutingError
from .services.weather import WeatherError

logger = logging.getLogger(__name__)


def _error(message: str, status: int, code: str) -> JsonResponse:
    return JsonResponse({"error": message, "code": code}, status=status)


@require_GET
def health(request):
    return JsonResponse(
        {
            "status": "ok",
            "service": "StormRoute API",
            "version": "1.0.0",
            "time": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "forecast_horizon_days": settings.MAX_FORECAST_DAYS,
            "providers": {
                "routing": "OSRM",
                "weather": "Open-Meteo",
                "geocoding": "Photon (OpenStreetMap) with Open-Meteo fallback",
            },
        }
    )


@require_GET
def geocode(request):
    query = request.GET.get("q", "").strip()
    if len(query) < 2:
        return JsonResponse({"results": [], "query": query})
    try:
        limit = int(request.GET.get("limit", 6))
    except (TypeError, ValueError):
        limit = 6
    try:
        results = search_places(query, limit=limit)
    except GeocodingError as exc:
        return _error(str(exc), 502, "geocoding_unavailable")
    return JsonResponse({"results": results, "query": query})


@csrf_exempt
@require_POST
def plan_trip(request):
    try:
        payload = json.loads(request.body or b"{}")
    except (TypeError, ValueError):
        return _error("Request body must be valid JSON.", 400, "invalid_json")
    if not isinstance(payload, dict):
        return _error("Request body must be a JSON object.", 400, "invalid_request")

    cache_key = plan_cache_key(payload)
    if cache_key:
        cached = cache.get(cache_key)
        if cached is not None:
            return JsonResponse(cached)

    try:
        result = build_plan(payload)
    except PlanError as exc:
        return _error(str(exc), 400, "invalid_trip")
    except GeocodingError as exc:
        return _error(str(exc), 400, "geocoding_failed")
    except RoutingError as exc:
        return _error(str(exc), 502, "routing_unavailable")
    except WeatherError as exc:
        return _error(str(exc), 502, "weather_unavailable")
    except Exception:  # pragma: no cover - last-resort guard
        logger.exception("Unexpected planner failure")
        return _error(
            "The planner hit an unexpected error. Please try again.",
            500,
            "planner_error",
        )

    if cache_key:
        cache.set(cache_key, result, 300)
    return JsonResponse(result)
