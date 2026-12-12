"""Phase 05 logistics engine: distance tiers, transport modes, trips, t·km, cost and CO₂e per allocated tonne.

Distance tiers (road), in order:
  1. USER_PROVIDED road distance for the candidate (request),
  2. road distance from the routing service (OSRM, if configured)        → CALCULATED,
  3. great-circle distance between verified site coordinates × detour factor → class of the detour factor (ASSUMED),
     only if a detour factor exists (user, verified catalog or scenario) — the great-circle value itself is never used
     as a road distance,
  4. simulated buyer distance from the scenario                          → SIMULATED,
  otherwise UNKNOWN: transport cost and emissions stay unknown and the link is not used by objectives that need them.
On-site links (source and buyer on the same site) use the on-site mode and its internal distance parameter.
Rail is evaluated only when explicitly requested; rail connections are not verified, so a rail result is SIMULATED.
"""

from __future__ import annotations

import math
from typing import Any, Optional

from pydantic import BaseModel

from .params import Q, ParameterSet, calc, combine, q, unknown


class ModeAssessment(BaseModel):
    mode: str
    label: str
    applicable: bool
    reason: Optional[str] = None
    scenarioOnly: bool = False
    distance: Q
    distanceBasis: str
    distanceNote: str
    payload: Q
    costPerTonneKm: Q
    kgCo2ePerTonneKm: Q
    maxTripsPerMonth: Q
    costPerTonne: Q
    kgCo2ePerTonne: Q


class LinkLogistics(BaseModel):
    candidateId: str
    sameSite: bool
    greatCircleKm: Optional[float]
    roadKm: Optional[float]
    modes: list[ModeAssessment]


class ShipmentPlan(BaseModel):
    """Logistics of an allocated tonnage on one mode."""

    candidateId: str
    mode: str
    modeLabel: str
    tonnes: float
    distance: Q
    distanceBasis: str
    trips: Optional[int]
    tripsNote: str
    tonneKm: Q
    cost: Q
    co2e: Q
    dataClass: str


def _road_distance(cand: dict[str, Any], params: ParameterSet) -> tuple[Q, str, str]:
    cid = cand["candidateId"]
    log = cand["logistics"]
    if cid in params.ov.distanceKm:
        return q(params.ov.distanceKm[cid], "km", "USER_PROVIDED"), "user_road", "Kullanıcının girdiği karayolu mesafesi."
    if log.get("roadDistanceKm") is not None:
        return q(log["roadDistanceKm"], "km", "CALCULATED", "OSRM karayolu rotası"), "road_osrm", "Rota servisinden (OSRM) karayolu mesafesi."
    gc = log.get("distanceKm")
    if gc is not None and log.get("distanceBasis") == "great_circle_site_to_site":
        det = params.detour()
        if det.known:
            d = calc(lambda a, b: a * b, "km", q(gc, "km", "CALCULATED", "Kuş uçuşu"), det, note="Tahmini yol mesafesi")
            return d, "great_circle_x_detour", (f"TAHMİNİ: kuş uçuşu {gc:g} km × sapma katsayısı {det.value:g} ({det.dataClass}). Gerçek karayolu mesafesi değildir.")
        return unknown("km", "Karayolu mesafesi yok"), "unknown", f"Kuş uçuşu {gc:g} km biliniyor ancak karayolu mesafesi veya doğrulanmış sapma katsayısı yok; mesafe uydurulmadı."
    if cand["kind"] == "simulated_buyer":
        sim = params.simulated_buyer_distance(cand["facility"]["id"])
        if sim is not None:
            return q(sim, "km", "SIMULATED", "Simüle alıcı mesafesi"), "simulated_buyer", f"Simüle alıcı için senaryo mesafesi ({sim:g} km) — gerçek değil."
        return unknown("km", "Simüle alıcının konumu yok"), "unknown", "Simüle alıcının konumu yok; mesafe hesaplanmadı."
    return unknown("km", "Tesis konumu doğrulanmadı"), "unknown", "Aday tesisin koordinatı doğrulanmadı; mesafe hesaplanmadı."


def _mode(mode: str, params: ParameterSet, distance: Q, basis: str, note: str, applicable: bool, reason: Optional[str] = None,
          scenario_only: bool = False, force_class: Optional[str] = None) -> ModeAssessment:
    payload = params.transport(mode, "payloadTonnes")
    cost = params.transport(mode, "costPerTonneKm")
    ef = params.transport(mode, "kgCo2ePerTonneKm")
    trips = params.transport(mode, "maxTripsPerMonth")
    cpt = calc(lambda d, c: d * c, "TL/t", distance, cost, note="Ton başına taşıma maliyeti")
    ept = calc(lambda d, e: d * e, "kg CO₂e/t", distance, ef, note="Ton başına taşıma emisyonu")
    if force_class:
        for x in (cpt, ept):
            if x.known:
                x.dataClass = combine(x.dataClass, force_class)  # type: ignore[assignment]
    return ModeAssessment(mode=mode, label=params.mode_label(mode), applicable=applicable, reason=reason, scenarioOnly=scenario_only,
                          distance=distance, distanceBasis=basis, distanceNote=note, payload=payload, costPerTonneKm=cost, kgCo2ePerTonneKm=ef,
                          maxTripsPerMonth=trips, costPerTonne=cpt, kgCo2ePerTonne=ept)


def assess_link(cand: dict[str, Any], params: ParameterSet, *, allow_rail: bool = False) -> LinkLogistics:
    """All transport modes for one Phase 04 candidate (dict form of matching.Candidate)."""
    log = cand["logistics"]
    same_site = "same_site" in cand.get("flags", []) or (cand["kind"] == "simulated_buyer" and params.simulated_buyer_same_site(cand["facility"]["id"]))
    modes: list[ModeAssessment] = []
    if same_site:
        internal = params.transport("onsite", "internalDistanceKm")
        modes.append(_mode("onsite", params, internal, "onsite_internal",
                           "Saha içi taşıma: mesafe " + (f"{internal.value:g} km ({internal.dataClass})." if internal.known else "bilinmiyor."), True))
        none = unknown("km", "Saha içi bağlantıda karayolu kullanılmaz")
        modes.append(_mode("road_hgv", params, none, "not_applicable", "Kaynak ve alıcı aynı sahada.", False, "Aynı saha: karayolu taşıması gerekmez."))
    else:
        d, basis, note = _road_distance(cand, params)
        modes.append(_mode("road_hgv", params, d, basis, note, True))
        modes.append(_mode("onsite", params, unknown("km"), "not_applicable", "Farklı tesisler.", False, "Saha içi taşıma yalnızca aynı sahadaki bağlantılar için."))
    # Rail: never a real option in this phase.
    gc = log.get("distanceKm") if log.get("distanceBasis") == "great_circle_site_to_site" else None
    if not allow_rail:
        modes.append(_mode("rail", params, unknown("km"), "not_requested", "Demiryolu senaryosu istenmedi.", False,
                           "Demiryolu bağlantısı doğrulanmadı; yalnızca açıkça istenen simülasyon senaryosunda değerlendirilir.", scenario_only=True))
    elif same_site or gc is None:
        modes.append(_mode("rail", params, unknown("km"), "unknown", "Demiryolu mesafesi hesaplanamadı.", False,
                           "Aynı saha veya doğrulanmış koordinat yok.", scenario_only=True))
    else:
        det = params.detour(rail=True)
        d = calc(lambda a, b: a * b, "km", q(gc, "km", "CALCULATED"), det, note="Tahmini demiryolu mesafesi")
        if d.known:
            d.dataClass = combine(d.dataClass, "SIMULATED")  # type: ignore[assignment]
        modes.append(_mode("rail", params, d, "great_circle_x_rail_detour",
                           "SİMÜLASYON: tesislerin demiryolu bağlantısı doğrulanmadı; kuş uçuşu × demiryolu sapma katsayısı.", d.known,
                           None if d.known else "Demiryolu sapma katsayısı yok.", scenario_only=True, force_class="SIMULATED"))
    return LinkLogistics(candidateId=cand["candidateId"], sameSite=same_site, greatCircleKm=gc, roadKm=log.get("roadDistanceKm"), modes=modes)


def shipment(cand_id: str, m: ModeAssessment, tonnes: float) -> ShipmentPlan:
    t = q(tonnes, "t/ay", "CALCULATED")
    tkm = calc(lambda a, d: a * d, "t·km/ay", t, m.distance, note="Ton-kilometre")
    cost = calc(lambda a, c: a * c, "TL/ay", t, m.costPerTonne, note="Taşıma maliyeti")
    co2 = calc(lambda a, e: a * e / 1000.0, "t CO₂e/ay", t, m.kgCo2ePerTonne, note="Taşıma emisyonu")
    if m.payload.known and tonnes > 0:
        trips: Optional[int] = math.ceil(tonnes / m.payload.value - 1e-9)  # type: ignore[operator]
        trips_note = f"{tonnes:g} t / {m.payload.value:g} t araç kapasitesi ({m.payload.dataClass}) = {trips} sefer/ay."
    else:
        trips = None if tonnes > 0 else 0
        trips_note = "Araç kapasitesi bilinmediği için sefer sayısı hesaplanmadı." if tonnes > 0 else "Taşıma yok."
    return ShipmentPlan(candidateId=cand_id, mode=m.mode, modeLabel=m.label, tonnes=round(tonnes, 3), distance=m.distance, distanceBasis=m.distanceBasis,
                        trips=trips, tripsNote=trips_note, tonneKm=tkm, cost=cost, co2e=co2,
                        dataClass=combine(*[x.dataClass for x in (m.distance, m.costPerTonne, m.kgCo2ePerTonne) if x.known]) if m.distance.known else "UNKNOWN")


def best_mode(link: LinkLogistics, by: str = "cost") -> Optional[ModeAssessment]:
    """Cheapest (or lowest-CO₂e) applicable mode with a known coefficient; None if none is quantifiable."""
    key = "costPerTonne" if by == "cost" else "kgCo2ePerTonne"
    known = [m for m in link.modes if m.applicable and getattr(m, key).known]
    if not known:
        return None
    return min(known, key=lambda m: (getattr(m, key).value, m.mode))
