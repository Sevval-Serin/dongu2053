"""Distance and logistics data model (Phase 04).

Rules:
- Great-circle (Haversine) distance is computed only between coordinates that come from a cited source. It is labelled
  as "kuş uçuşu" and is never presented as a road distance.
- A road distance is used only when a routing service is configured (env ROUTING_OSRM_URL, an OSRM-compatible
  /route/v1/driving endpoint) and actually answers; it is kept in a separate field.
- Rail transport is never suggested: rail connections of the facilities are not verified in this phase.
- Cost and emission parameters are data models for Phase 05 (optimisation); values stay null until verified.
"""

from __future__ import annotations

import json
import math
import os
import urllib.request
from functools import lru_cache
from typing import Any, Optional

from pydantic import BaseModel, Field

EARTH_RADIUS_KM = 6371.0088  # IUGG mean Earth radius


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(a)))


class GeoPoint(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    precision: str = "SITE_POLYGON"
    sourceId: Optional[str] = None
    locator: Optional[str] = None


class CostParameters(BaseModel):
    """Phase 05 input. Null = not verified; the optimiser must not substitute a default."""

    transportPerTonneKm: Optional[float] = None
    transportUnit: str = "TL/t·km"
    pretreatmentPerTonne: Optional[float] = None
    pretreatmentUnit: str = "TL/t"
    status: str = "NOT_VERIFIED"
    note: str = "Doğrulanmış maliyet verisi yok; bu fazda maliyet hesaplanmaz."


class EmissionParameters(BaseModel):
    transportKgCo2ePerTonneKm: Optional[float] = None
    pretreatmentKgCo2ePerTonne: Optional[float] = None
    avoidedKgCo2ePerTonne: Optional[float] = None
    status: str = "NOT_VERIFIED"
    note: str = "Doğrulanmış emisyon katsayısı yok; bu fazda emisyon hesaplanmaz."


class RailStatus(BaseModel):
    status: str = "NOT_VERIFIED"
    note: str = "Tesislerin demiryolu bağlantısı doğrulanmadı; demiryolu taşımacılığı önerilmez."


class LogisticsAssessment(BaseModel):
    distanceKm: Optional[float] = Field(default=None, description="Kuş uçuşu (büyük daire) mesafe; karayolu mesafesi DEĞİLDİR.")
    distanceBasis: Optional[str] = Field(default=None, description="great_circle_site_to_site | same_site | None")
    distanceStatus: str = Field(description="computed | source_location_unknown | target_location_unknown | simulated_no_location")
    roadDistanceKm: Optional[float] = None
    roadDistanceStatus: str = "not_configured"
    roadDistanceSource: Optional[str] = None
    rail: RailStatus = Field(default_factory=RailStatus)
    cost: CostParameters = Field(default_factory=CostParameters)
    emissions: EmissionParameters = Field(default_factory=EmissionParameters)
    sourceLocation: Optional[GeoPoint] = None
    targetLocation: Optional[GeoPoint] = None
    note: str


@lru_cache(maxsize=256)
def _osrm_road_km(base: str, lat1: float, lon1: float, lat2: float, lon2: float) -> Optional[float]:
    url = f"{base.rstrip('/')}/route/v1/driving/{lon1},{lat1};{lon2},{lat2}?overview=false"
    try:
        with urllib.request.urlopen(url, timeout=4) as resp:  # noqa: S310 - operator-configured URL
            body: dict[str, Any] = json.loads(resp.read().decode("utf-8"))
        routes = body.get("routes") or []
        if body.get("code") == "Ok" and routes:
            return round(float(routes[0]["distance"]) / 1000.0, 1)
    except Exception:  # noqa: BLE001 - routing is optional
        return None
    return None


def road_distance(a: GeoPoint, b: GeoPoint) -> tuple[Optional[float], str, Optional[str]]:
    base = os.environ.get("ROUTING_OSRM_URL", "").strip()
    if not base:
        return None, "not_configured", None
    km = _osrm_road_km(base, round(a.lat, 6), round(a.lon, 6), round(b.lat, 6), round(b.lon, 6))
    return (km, "computed", "OSRM") if km is not None else (None, "service_unavailable", None)


def assess(source: Optional[GeoPoint], target: Optional[GeoPoint], *, same_site: bool = False, simulated: bool = False) -> LogisticsAssessment:
    if simulated:
        return LogisticsAssessment(distanceStatus="simulated_no_location", sourceLocation=source,
                                   note="Simüle alıcının konumu yoktur; mesafe hesaplanmadı.")
    if same_site:
        return LogisticsAssessment(distanceKm=0.0, distanceBasis="same_site", distanceStatus="computed", sourceLocation=source, targetLocation=target,
                                   roadDistanceStatus="not_applicable",
                                   note="Kaynak ve aday aynı tesis sahasında (tesis içi kullanım adayı). Saha içi taşıma mesafesi bilinmiyor.")
    if source is None:
        return LogisticsAssessment(distanceStatus="source_location_unknown", targetLocation=target,
                                   note="Kaynak konumu bilinmiyor; mesafe hesaplanmadı.")
    if target is None:
        return LogisticsAssessment(distanceStatus="target_location_unknown", sourceLocation=source,
                                   note="Aday tesisin koordinatı kaynakla doğrulanamadı; mesafe hesaplanmadı (yalnızca il biliniyor).")
    km = round(haversine_km(source.lat, source.lon, target.lat, target.lon), 1)
    road, road_status, road_src = road_distance(source, target)
    return LogisticsAssessment(
        distanceKm=km, distanceBasis="great_circle_site_to_site", distanceStatus="computed",
        roadDistanceKm=road, roadDistanceStatus=road_status, roadDistanceSource=road_src,
        sourceLocation=source, targetLocation=target,
        note=f"Kuş uçuşu {km:g} km (doğrulanmış saha koordinatları arasında). Karayolu mesafesi değildir"
             + ("; karayolu mesafesi ayrıca hesaplandı." if road is not None else "; rota servisi yapılandırılmadığı için karayolu mesafesi yok."),
    )
