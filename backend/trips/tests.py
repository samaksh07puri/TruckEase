from __future__ import annotations

from django.test import SimpleTestCase

from .services.geo import (
    checkpoint_weights,
    corridor_points,
    destination_point,
    haversine_miles,
    sample_checkpoint_distances,
)
from .services.planner import _metrics_from_levels, _recommendation
from .services.risk import (
    HIGH,
    LOW,
    MODERATE,
    NO_TRAVEL,
    SEVERE,
    evaluate_weather,
    load_adjusted_wind_level,
    rain_level,
    snow_level,
    wind_level,
)


class RiskThresholdTests(SimpleTestCase):
    def test_wind_bands(self):
        self.assertEqual(wind_level(24.9), LOW)
        self.assertEqual(wind_level(25), MODERATE)
        self.assertEqual(wind_level(34.9), MODERATE)
        self.assertEqual(wind_level(35), HIGH)
        self.assertEqual(wind_level(44.9), HIGH)
        self.assertEqual(wind_level(45), SEVERE)
        self.assertEqual(wind_level(54.9), SEVERE)
        self.assertEqual(wind_level(55), NO_TRAVEL)

    def test_rain_bands(self):
        self.assertEqual(rain_level(0.09), LOW)
        self.assertEqual(rain_level(0.10), MODERATE)
        self.assertEqual(rain_level(0.249), MODERATE)
        self.assertEqual(rain_level(0.25), HIGH)
        self.assertEqual(rain_level(0.50), HIGH)
        self.assertEqual(rain_level(0.501), SEVERE)
        self.assertEqual(rain_level(1.00), SEVERE)
        self.assertEqual(rain_level(1.01), NO_TRAVEL)

    def test_snow_bands(self):
        self.assertEqual(snow_level(0.49), LOW)
        self.assertEqual(snow_level(0.50), MODERATE)
        self.assertEqual(snow_level(0.99), MODERATE)
        self.assertEqual(snow_level(1.00), HIGH)
        self.assertEqual(snow_level(1.99), HIGH)
        self.assertEqual(snow_level(2.00), SEVERE)
        self.assertEqual(snow_level(3.00), SEVERE)
        self.assertEqual(snow_level(3.01), NO_TRAVEL)


class LoadRuleTests(SimpleTestCase):
    def test_high_wind_blocks_every_load(self):
        level, escalated, _ = load_adjusted_wind_level(55, 1)
        self.assertEqual(level, NO_TRAVEL)
        self.assertFalse(escalated)  # already no-travel before the load rule

    def test_45_to_54_blocks_over_30000(self):
        level, escalated, _ = load_adjusted_wind_level(46, 30001)
        self.assertEqual(level, NO_TRAVEL)
        self.assertTrue(escalated)
        level, escalated, _ = load_adjusted_wind_level(46, 30000)
        self.assertEqual(level, SEVERE)
        self.assertFalse(escalated)

    def test_35_to_44_escalates_over_40000(self):
        level, escalated, _ = load_adjusted_wind_level(38, 40001)
        self.assertEqual(level, SEVERE)
        self.assertTrue(escalated)
        level, escalated, _ = load_adjusted_wind_level(38, 40000)
        self.assertEqual(level, HIGH)
        self.assertFalse(escalated)

    def test_overall_risk_is_max_of_metrics(self):
        result = evaluate_weather(
            wind_mph=20,
            rain_in=0.30,
            snow_in=0.1,
            temp_f=30,
            load_lb=65000,
        )
        self.assertEqual(result["level"], HIGH)
        self.assertTrue(result["ice_risk"])
        self.assertEqual(result["primary_driver"], "rain")
        self.assertIn("Freezing temperatures", " ".join(result["notes"]))

    def test_wind_driver_wins_ties(self):
        result = evaluate_weather(wind_mph=40, rain_in=0.30, snow_in=1.2, load_lb=45000)
        self.assertEqual(result["level"], SEVERE)
        self.assertEqual(result["primary_driver"], "wind")
        self.assertTrue(result["load_adjusted"])
        self.assertEqual(result["wind"]["level"], SEVERE)


class GeoUtilityTests(SimpleTestCase):
    def test_checkpoint_weights_sum_to_route_length(self):
        distances = sample_checkpoint_distances(100, 25)
        self.assertEqual(distances[0], 0)
        self.assertEqual(distances[-1], 100)
        weights = checkpoint_weights(distances, 100)
        self.assertAlmostEqual(sum(weights), 100, places=6)

    def test_corridor_contains_centerline(self):
        route = [
            (41.8781, -87.6298),
            (41.5, -90.0),
            (40.5, -95.0),
            (39.7392, -104.9903),
        ]
        cells = corridor_points(route, 1000)
        self.assertGreaterEqual(len(cells), 9)
        self.assertEqual(len(cells), len(set(cells)))

    def test_destination_point_distance(self):
        start = (40.0, -100.0)
        finish = destination_point(start, 90, 25)
        self.assertAlmostEqual(haversine_miles(start, finish), 25, delta=0.2)


class RecommendationTests(SimpleTestCase):
    @staticmethod
    def make_route(
        route_id: str,
        *,
        severe: float,
        high: float,
        avg: float,
        minutes: float,
        no_travel: float = 0,
    ):
        return {
            "id": route_id,
            "name": route_id,
            "tags": [],
            "duration_minutes": minutes,
            "summary": {
                "severe_miles": severe,
                "no_travel_miles": no_travel,
                "high_miles": high,
                "avg_risk_level": avg,
                "primary_concern_label": None,
            },
        }

    def test_fewest_severe_miles_beats_time(self):
        routes = [
            self.make_route("fast", severe=20, high=0, avg=1.0, minutes=700),
            self.make_route("safe", severe=0, high=50, avg=2.0, minutes=900),
        ]
        recommendation, ranked = _recommendation(routes, [])
        self.assertEqual(recommendation["route_id"], "safe")
        self.assertTrue(ranked[0]["recommended"])
        self.assertEqual(ranked[0]["rank"], 1)

    def test_high_miles_tiebreaker(self):
        routes = [
            self.make_route("more-high", severe=5, high=40, avg=1.0, minutes=700),
            self.make_route("less-high", severe=5, high=10, avg=1.4, minutes=800),
        ]
        recommendation, _ = _recommendation(routes, [])
        self.assertEqual(recommendation["route_id"], "less-high")

    def test_no_travel_breaks_severe_tie(self):
        routes = [
            self.make_route("severe", severe=10, high=0, avg=2.0, minutes=700, no_travel=5),
            self.make_route("no-travel-free", severe=10, high=0, avg=2.0, minutes=700),
        ]
        recommendation, _ = _recommendation(routes, [])
        self.assertEqual(recommendation["route_id"], "no-travel-free")

    def test_average_and_time_final_tiebreakers(self):
        routes = [
            self.make_route("fast", severe=0, high=0, avg=1.2, minutes=700),
            self.make_route("lower-avg", severe=0, high=0, avg=1.0, minutes=800),
        ]
        recommendation, _ = _recommendation(routes, [])
        self.assertEqual(recommendation["route_id"], "lower-avg")

        routes = [
            self.make_route("slow", severe=0, high=0, avg=1.0, minutes=900),
            self.make_route("fast", severe=0, high=0, avg=1.0, minutes=700),
        ]
        recommendation, _ = _recommendation(routes, [])
        self.assertEqual(recommendation["route_id"], "fast")

    def test_metrics_weighted_by_segment(self):
        metrics = _metrics_from_levels([0, 2, 4], [25, 25, 50])
        self.assertEqual(metrics["severe_miles"], 50)
        self.assertEqual(metrics["no_travel_miles"], 50)
        self.assertEqual(metrics["high_miles"], 25)
        self.assertAlmostEqual(metrics["avg_risk_level"], 2.5)
