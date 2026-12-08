"""Small, dependency-free geospatial helpers used by the planner."""

from __future__ import annotations

import bisect
import math
from typing import Iterable, Sequence

EARTH_RADIUS_MILES = 3958.7613
Point = tuple[float, float]  # (lat, lon)


def haversine_miles(a: Point, b: Point) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    h = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    return 2 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(h)))


def bearing_degrees(a: Point, b: Point) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    dlon = lon2 - lon1
    x = math.sin(dlon) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlon)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def destination_point(origin: Point, bearing_deg: float, distance_miles: float) -> Point:
    lat1, lon1 = map(math.radians, origin)
    bearing = math.radians(bearing_deg)
    angular = distance_miles / EARTH_RADIUS_MILES

    lat2 = math.asin(
        math.sin(lat1) * math.cos(angular)
        + math.cos(lat1) * math.sin(angular) * math.cos(bearing)
    )
    lon2 = lon1 + math.atan2(
        math.sin(bearing) * math.sin(angular) * math.cos(lat1),
        math.cos(angular) - math.sin(lat1) * math.sin(lat2),
    )
    return (math.degrees(lat2), (math.degrees(lon2) + 540) % 360 - 180)


def cumulative_distances(points: Sequence[Point]) -> list[float]:
    cumulative = [0.0]
    for previous, current in zip(points, points[1:]):
        cumulative.append(cumulative[-1] + haversine_miles(previous, current))
    return cumulative


def point_at_distance(points: Sequence[Point], cumulative: Sequence[float], distance: float) -> Point:
    if not points:
        raise ValueError("Route geometry is empty")
    if distance <= 0:
        return points[0]
    if distance >= cumulative[-1]:
        return points[-1]

    idx = bisect.bisect_right(cumulative, distance) - 1
    idx = max(0, min(idx, len(points) - 2))
    start_d = cumulative[idx]
    leg = cumulative[idx + 1] - start_d
    if leg <= 1e-9:
        return points[idx]
    fraction = (distance - start_d) / leg
    lat1, lon1 = points[idx]
    lat2, lon2 = points[idx + 1]
    return (lat1 + (lat2 - lat1) * fraction, lon1 + (lon2 - lon1) * fraction)


def route_length(points: Sequence[Point]) -> float:
    return cumulative_distances(points)[-1] if len(points) > 1 else 0.0


def sample_checkpoint_distances(total_miles: float, interval_miles: int) -> list[float]:
    if total_miles <= 0:
        return [0.0]
    interval = max(1, int(interval_miles))
    distances: list[float] = []
    cursor = 0.0
    while cursor < total_miles - 0.05:
        distances.append(round(cursor, 3))
        cursor += interval
    if not distances or abs(distances[-1] - total_miles) > 0.05:
        distances.append(round(total_miles, 3))
    return distances


def checkpoint_weights(distances: Sequence[float], total_miles: float) -> list[float]:
    """Approximate the miles represented by each checkpoint.

    Every sample covers half the distance to its neighbours. The weights sum to
    the route length, which keeps severe/high mile totals honest.
    """
    count = len(distances)
    if count == 0:
        return []
    if count == 1:
        return [max(total_miles, 0.0)]
    weights = []
    for index, distance in enumerate(distances):
        if index == 0:
            weights.append((distances[1] - distance) / 2)
        elif index == count - 1:
            weights.append((distance - distances[-2]) / 2)
        else:
            weights.append((distances[index + 1] - distances[index - 1]) / 2)
    return weights


def _rdp(points: Sequence[Point], tolerance: float) -> list[Point]:
    """Iterative Ramer–Douglas–Peucker simplification (lat/lon plane)."""
    if len(points) <= 2:
        return list(points)
    mid_lat = sum(point[0] for point in points) / len(points)
    lon_scale = max(0.05, math.cos(math.radians(mid_lat)))
    xy = [(lon * lon_scale, lat) for lat, lon in points]

    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    tolerance_sq = tolerance * tolerance

    while stack:
        start, end = stack.pop()
        if end <= start + 1:
            continue
        ax, ay = xy[start]
        bx, by = xy[end]
        dx, dy = bx - ax, by - ay
        segment_len_sq = dx * dx + dy * dy
        farthest = -1.0
        farthest_index = None
        for index in range(start + 1, end):
            px, py = xy[index]
            if segment_len_sq <= 1e-15:
                dist_sq = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / segment_len_sq
                t = max(0.0, min(1.0, t))
                proj_x, proj_y = ax + t * dx, ay + t * dy
                dist_sq = (px - proj_x) ** 2 + (py - proj_y) ** 2
            if dist_sq > farthest:
                farthest = dist_sq
                farthest_index = index
        if farthest > tolerance_sq and farthest_index is not None:
            keep[farthest_index] = True
            stack.append((start, farthest_index))
            stack.append((farthest_index, end))

    simplified = [point for point, kept in zip(points, keep) if kept]
    return simplified if len(simplified) >= 2 else [points[0], points[-1]]


def simplify_geometry(
    points: Sequence[Point], tolerance: float = 0.0012, max_points: int = 2200
) -> list[Point]:
    """Reduce map geometry without changing the route shape materially."""
    if len(points) <= 2:
        return list(points)
    simplified = _rdp(points, tolerance)
    if len(simplified) <= max_points:
        return simplified

    # Extremely long routes: fall back to even spacing so the payload stays small.
    stride = math.ceil(len(simplified) / max_points)
    sampled = [simplified[index] for index in range(0, len(simplified), stride)]
    if sampled[-1] != simplified[-1]:
        sampled.append(simplified[-1])
    return sampled


def corridor_points(
    points: Sequence[Point],
    total_miles: float,
    cumulative: Sequence[float] | None = None,
    lateral_miles: float = 20.0,
) -> list[Point]:
    """Build a heatmap grid that follows the route corridor.

    Three lanes (left shoulder / centerline / right shoulder) keep the number of
    weather calls low while producing a continuous corridor heatmap.
    """
    if cumulative is None:
        cumulative = cumulative_distances(points)
    if len(points) < 2 or total_miles <= 0:
        return list(points)

    station_spacing = max(12.0, total_miles / 45.0)
    station_count = max(3, min(46, int(math.ceil(total_miles / station_spacing)) + 1))
    cells: list[Point] = []
    seen: set[tuple[float, float]] = set()

    for index in range(station_count):
        distance = total_miles * index / (station_count - 1)
        center = point_at_distance(points, cumulative, distance)
        before = point_at_distance(points, cumulative, max(0.0, distance - 3))
        after = point_at_distance(points, cumulative, min(total_miles, distance + 3))
        bearing = bearing_degrees(before, after)
        for offset in (0.0, -lateral_miles, lateral_miles):
            point = center if offset == 0 else destination_point(center, bearing + (90 if offset > 0 else -90), abs(offset))
            key = (round(point[0], 3), round(point[1], 3))
            if key in seen:
                continue
            seen.add(key)
            cells.append((key[0], key[1]))
    return cells


def bbox(points: Iterable[Point]) -> list[list[float]]:
    points = list(points)
    if not points:
        return []
    lats = [point[0] for point in points]
    lons = [point[1] for point in points]
    return [[min(lats), min(lons)], [max(lats), max(lons)]]
