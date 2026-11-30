from __future__ import annotations

import math


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in meters between two WGS84 points."""
    earth_radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    return earth_radius_m * 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def compute_priority_score(
    severity: int,
    reports_count: int,
    sensitive_site_visible: bool,
    is_overdue: bool,
) -> int:
    """Compute canonical Civic Lens ticket priority score.

    Formula:
        severity * 10 + reports_count * 3 + (15 if sensitive_site_visible else 0) + (20 if is_overdue else 0)
    """
    clamped_severity = max(1, min(5, int(severity)))
    clamped_reports = max(1, int(reports_count))
    sensitive_bonus = 15 if sensitive_site_visible else 0
    overdue_bonus = 20 if is_overdue else 0
    return clamped_severity * 10 + clamped_reports * 3 + sensitive_bonus + overdue_bonus
