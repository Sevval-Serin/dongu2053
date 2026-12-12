"""Labelled quantities and parameter resolution (Phase 05 data catalog).

Resolution order for every parameter: USER_PROVIDED (this request) → VERIFIED (knowledge/circular/catalog.json, only
values with a source) → scenario value (knowledge/circular/scenarios/<id>.json, labelled SIMULATED or ASSUMED, used only
when the request asks for the scenario factor set) → UNKNOWN. An UNKNOWN value is never treated as zero.
"""

from __future__ import annotations

import hashlib
import json
import math
from functools import lru_cache
from typing import Any, Callable, Literal, Optional

from pydantic import BaseModel, Field

from ..kb import knowledge_dir

DataClass = Literal["VERIFIED", "CALCULATED", "USER_PROVIDED", "ASSUMED", "SIMULATED", "UNKNOWN"]
DATA_CLASSES: tuple[str, ...] = ("VERIFIED", "CALCULATED", "USER_PROVIDED", "ASSUMED", "SIMULATED", "UNKNOWN")
CLASS_RANK = {"VERIFIED": 5, "CALCULATED": 4, "USER_PROVIDED": 3, "ASSUMED": 2, "SIMULATED": 1, "UNKNOWN": 0}
CLASS_LABEL = {
    "VERIFIED": "Doğrulanmış",
    "CALCULATED": "Hesaplanan",
    "USER_PROVIDED": "Kullanıcı girdisi",
    "ASSUMED": "Varsayım",
    "SIMULATED": "Simülasyon",
    "UNKNOWN": "Bilinmiyor",
}

# Phase 02–04 provenance categories → Phase 05 data classes.
PROVENANCE_TO_CLASS = {
    "VERIFIED_FACILITY": "VERIFIED",
    "LITERATURE_REFERENCE": "VERIFIED",
    "EXPERIMENTAL_SAMPLE": "VERIFIED",
    "USER_PROVIDED": "USER_PROVIDED",
    "AI_EXTRACTED": "ASSUMED",
    "CALCULATED": "CALCULATED",
    "SIMULATED": "SIMULATED",
    "ASSUMED": "ASSUMED",
    "UNKNOWN": "UNKNOWN",
}

CapacityMode = Literal["strict_verified", "user_override", "scenario_simulation"]
FactorSet = Literal["verified", "scenario"]
Mode = Literal["road_hgv", "onsite", "rail"]
MODES: tuple[str, ...] = ("road_hgv", "onsite", "rail")

CAPACITY_MODE_LABEL = {
    "strict_verified": "Yalnızca doğrulanmış kapasite",
    "user_override": "Kullanıcının girdiği kapasite",
    "scenario_simulation": "Simülasyon senaryosu kapasitesi",
}


class Q(BaseModel):
    """A labelled quantity. value None ⇔ dataClass UNKNOWN."""

    value: Optional[float]
    unit: str
    dataClass: DataClass
    sourceIds: list[str] = Field(default_factory=list)
    note: Optional[str] = None

    @property
    def known(self) -> bool:
        return self.value is not None


def q(value: Optional[float], unit: str, cls: str, note: Optional[str] = None, sources: Optional[list[str]] = None) -> Q:
    if value is None or (isinstance(value, float) and not math.isfinite(value)):
        return Q(value=None, unit=unit, dataClass="UNKNOWN", note=note, sourceIds=sources or [])
    return Q(value=float(value), unit=unit, dataClass=cls, note=note, sourceIds=sources or [])  # type: ignore[arg-type]


def unknown(unit: str, note: Optional[str] = None) -> Q:
    return Q(value=None, unit=unit, dataClass="UNKNOWN", note=note)


def combine(*classes: str) -> str:
    """Class of a value derived from inputs: the weakest input; all-verified inputs give CALCULATED."""
    if not classes:
        return "CALCULATED"
    worst = min(classes, key=lambda c: CLASS_RANK[c])
    return "CALCULATED" if worst == "VERIFIED" else worst


def calc(fn: Callable[..., float], unit: str, *inputs: Q, note: Optional[str] = None) -> Q:
    """Derived quantity: UNKNOWN if any input is unknown (never zero-filled)."""
    if any(not i.known for i in inputs):
        missing = [i.note or i.unit for i in inputs if not i.known]
        return unknown(unit, note=(note + " — " if note else "") + "eksik girdi: " + "; ".join(missing))
    value = fn(*[i.value for i in inputs])
    srcs = sorted({s for i in inputs for s in i.sourceIds})
    return Q(value=float(value), unit=unit, dataClass=combine(*[i.dataClass for i in inputs]), sourceIds=srcs, note=note)  # type: ignore[arg-type]


def sum_q(items: list[Q], unit: str, note: Optional[str] = None) -> Q:
    if not items:
        return q(0.0, unit, "CALCULATED", note)
    return calc(lambda *v: sum(v), unit, *items, note=note)


def weakest(classes: list[str]) -> str:
    return min(classes, key=lambda c: CLASS_RANK[c]) if classes else "UNKNOWN"


# ═══════════════════════════ Catalog & scenarios ═══════════════════════════


@lru_cache(maxsize=1)
def catalog() -> dict[str, Any]:
    return json.loads((knowledge_dir() / "circular" / "catalog.json").read_text(encoding="utf-8"))


SCENARIOS = ("demo-v1",)


@lru_cache(maxsize=4)
def scenario(scenario_id: str) -> dict[str, Any]:
    if scenario_id not in SCENARIOS:
        raise ValueError(f"Bilinmeyen senaryo: {scenario_id}")
    return json.loads((knowledge_dir() / "circular" / "scenarios" / f"{scenario_id}.json").read_text(encoding="utf-8"))


# ═══════════════════════════ User overrides (request) ═══════════════════════════


class RouteOverride(BaseModel):
    substitutionRatio: Optional[float] = Field(default=None, ge=0, le=5, description="t birincil hammadde / t ikincil ürün")
    recoveryYield: Optional[float] = Field(default=None, gt=0, le=1, description="t ikincil ürün / t yan ürün")
    primaryEmissionKgCo2ePerTonne: Optional[float] = Field(default=None, ge=0)
    processingEnergyKwhPerTonne: Optional[float] = Field(default=None, ge=0)
    primaryPricePerTonne: Optional[float] = Field(default=None, ge=0)
    processingCostPerTonne: Optional[float] = Field(default=None, ge=0)
    setupCostPerMonth: Optional[float] = Field(default=None, ge=0)
    minBatchTonnesPerMonth: Optional[float] = Field(default=None, ge=0)
    waterSavingM3PerTonne: Optional[float] = Field(default=None, ge=0)


class TransportOverride(BaseModel):
    payloadTonnes: Optional[float] = Field(default=None, gt=0)
    costPerTonneKm: Optional[float] = Field(default=None, ge=0)
    kgCo2ePerTonneKm: Optional[float] = Field(default=None, ge=0)
    maxTripsPerMonth: Optional[float] = Field(default=None, ge=0)
    internalDistanceKm: Optional[float] = Field(default=None, ge=0)


class CostBearerIn(BaseModel):
    processing: Literal["producer", "buyer"]
    transport: Literal["producer", "buyer"]
    setup: Literal["producer", "buyer"]
    transferPricePerTonne: Optional[float] = Field(default=None, ge=0, description="Alıcının üreticiye ödediği TL/t; boş = tanımsız (dağılım hesaplanmaz).")


class ParameterOverrides(BaseModel):
    """Values entered by the user for this request (labelled USER_PROVIDED)."""

    supplyTonnesPerMonth: Optional[float] = Field(default=None, gt=0, le=10_000_000)
    capacity: dict[str, float] = Field(default_factory=dict, description="candidateId ('tesis:rota') veya tesis id → t/ay")
    distanceKm: dict[str, float] = Field(default_factory=dict, description="candidateId → karayolu mesafesi (km)")
    routes: dict[str, RouteOverride] = Field(default_factory=dict)
    transport: dict[Mode, TransportOverride] = Field(default_factory=dict)
    gridKgCo2ePerKwh: Optional[float] = Field(default=None, ge=0)
    disposalCostPerTonne: Optional[float] = Field(default=None, ge=0)
    detourFactor: Optional[float] = Field(default=None, ge=1, le=3)
    costBearer: Optional[CostBearerIn] = None


ROUTE_FIELDS = {
    "substitutionRatio": "t/t",
    "recoveryYield": "t/t",
    "primaryEmissionKgCo2ePerTonne": "kg CO₂e/t",
    "processingEnergyKwhPerTonne": "kWh/t",
    "primaryPricePerTonne": "TL/t",
    "processingCostPerTonne": "TL/t",
    "setupCostPerMonth": "TL/ay",
    "minBatchTonnesPerMonth": "t/ay",
    "waterSavingM3PerTonne": "m³/t",
}
ROUTE_FIELD_LABEL = {
    "substitutionRatio": "İkame oranı",
    "recoveryYield": "Geri kazanım verimi",
    "primaryEmissionKgCo2ePerTonne": "Birincil üretim emisyonu",
    "processingEnergyKwhPerTonne": "İşleme enerjisi",
    "primaryPricePerTonne": "Birincil hammadde fiyatı",
    "processingCostPerTonne": "İşleme maliyeti",
    "setupCostPerMonth": "Kurulum maliyeti (aylık)",
    "minBatchTonnesPerMonth": "Minimum ekonomik parti",
    "waterSavingM3PerTonne": "Su tasarrufu katsayısı",
}
TRANSPORT_FIELDS = {
    "payloadTonnes": "t/sefer",
    "costPerTonneKm": "TL/t·km",
    "kgCo2ePerTonneKm": "kg CO₂e/t·km",
    "maxTripsPerMonth": "sefer/ay",
    "internalDistanceKm": "km",
}
TRANSPORT_FIELD_LABEL = {
    "payloadTonnes": "Araç kapasitesi",
    "costPerTonneKm": "Taşıma maliyeti",
    "kgCo2ePerTonneKm": "Taşıma emisyon katsayısı",
    "maxTripsPerMonth": "Aylık azami sefer",
    "internalDistanceKm": "Saha içi taşıma mesafesi",
}


class ParameterSet:
    """Resolved parameters for one request. Every accessor returns a labelled Q."""

    def __init__(self, overrides: ParameterOverrides, factor_set: str, capacity_mode: str, scenario_id: str = "demo-v1") -> None:
        self.ov = overrides
        self.factor_set = factor_set
        self.capacity_mode = capacity_mode
        self.cat = catalog()
        self.scn: Optional[dict[str, Any]] = scenario(scenario_id) if (factor_set == "scenario" or capacity_mode == "scenario_simulation") else None
        self.scenario_id = scenario_id if self.scn else None
        self.uses_scenario_factors = factor_set == "scenario"

    # ── generic resolution ──
    def _resolve(self, user: Optional[float], verified: Any, scen: Any, unit: str, label: str, scen_class: str = "SIMULATED") -> Q:
        if user is not None:
            return q(user, unit, "USER_PROVIDED", f"{label}: kullanıcı girdisi")
        if isinstance(verified, dict) and verified.get("value") is not None and verified.get("sourceIds"):
            return q(verified["value"], unit, "VERIFIED", f"{label}: {verified.get('locator') or 'kaynaklı değer'}", verified["sourceIds"])
        if self.uses_scenario_factors and scen is not None:
            return q(scen, unit, scen_class, f"{label}: {self.scenario_id} senaryo değeri ({CLASS_LABEL[scen_class].lower()}, gerçek veri değil)")
        return unknown(unit, f"{label}: doğrulanmış değer yok")

    def route(self, route_id: str, field: str) -> Q:
        user = getattr(self.ov.routes.get(route_id), field, None) if route_id in self.ov.routes else None
        verified = (self.cat["routes"].get(route_id) or {}).get(field)
        scen = ((self.scn or {}).get("routes", {}).get(route_id) or {}).get(field)
        return self._resolve(user, verified, scen, ROUTE_FIELDS[field], ROUTE_FIELD_LABEL[field])

    def route_info(self, route_id: str) -> dict[str, Any]:
        r = self.cat["routes"].get(route_id) or {}
        return {"primaryMaterial": r.get("primaryMaterial"), "secondaryProduct": r.get("secondaryProduct")}

    def disposal(self, material_id: str) -> Q:
        verified = (self.cat["materials"].get(material_id) or {}).get("disposalCostPerTonne")
        scen = ((self.scn or {}).get("materials", {}).get(material_id) or {}).get("disposalCostPerTonne")
        return self._resolve(self.ov.disposalCostPerTonne, verified, scen, "TL/t", "Bertaraf maliyeti")

    def grid(self) -> Q:
        return self._resolve(self.ov.gridKgCo2ePerKwh, self.cat["energy"].get("gridKgCo2ePerKwh"), (self.scn or {}).get("energy", {}).get("gridKgCo2ePerKwh"),
                             "kg CO₂e/kWh", "Elektrik emisyon katsayısı")

    def transport(self, mode: str, field: str) -> Q:
        user = getattr(self.ov.transport.get(mode), field, None) if mode in self.ov.transport else None  # type: ignore[arg-type]
        verified = (self.cat["transport"].get(mode) or {}).get(field)
        scen = ((self.scn or {}).get("transport", {}).get(mode) or {}).get(field)
        return self._resolve(user, verified, scen, TRANSPORT_FIELDS[field], f"{TRANSPORT_FIELD_LABEL[field]} ({self.cat['transport'][mode]['label']})")

    def mode_label(self, mode: str) -> str:
        return self.cat["transport"][mode]["label"]

    def detour(self, rail: bool = False) -> Q:
        key = "railDetourFactor" if rail else "detourFactor"
        sc = (self.scn or {}).get("distance", {})
        return self._resolve(None if rail else self.ov.detourFactor, self.cat["distance"].get(key), sc.get(key), "×",
                             "Demiryolu sapma katsayısı" if rail else "Karayolu sapma katsayısı", scen_class=sc.get(key + "Class", "ASSUMED"))

    def simulated_buyer_distance(self, buyer_id: str) -> Optional[float]:
        if not self.uses_scenario_factors:
            return None
        return ((self.scn or {}).get("simulatedBuyerDistanceKm") or {}).get(buyer_id)

    def simulated_buyer_same_site(self, buyer_id: str) -> bool:
        return buyer_id in ((self.scn or {}).get("simulatedBuyerSameSite") or [])

    # ── capacity (depends on capacity mode) ──
    def capacity(self, candidate_id: str, facility_id: str, kind: str, facility_capacity: Optional[dict[str, Any]]) -> tuple[Q, Optional[str]]:
        """Returns (capacity in t/ay, reason it is not usable)."""
        user = self.ov.capacity.get(candidate_id, self.ov.capacity.get(facility_id))
        cap = facility_capacity or {}
        verified_val = cap.get("value") if kind == "facility" and (cap.get("provenance") or {}).get("category") == "VERIFIED_FACILITY" else None
        verified = q(_t_month(verified_val, cap.get("unit", "t/ay")), "t/ay", "VERIFIED", "Kaynakla doğrulanmış kapasite", (cap.get("provenance") or {}).get("sourceIds")) if verified_val is not None else None
        mode = self.capacity_mode
        if mode == "strict_verified":
            if kind == "simulated_buyer":
                return unknown("t/ay", "Simüle alıcı: doğrulanmış kapasite modunda kullanılmaz"), "Simüle alıcı — yalnızca doğrulanmış kapasite modunda tahsis yapılmaz."
            if verified is None:
                return unknown("t/ay", "Tesisin alım kapasitesi kaynakla doğrulanmadı"), "Gerçek alım kapasitesi doğrulanmadı (kaynakta yok); gerçek tahsis yapılmaz."
            return verified, None
        if user is not None:
            return q(user, "t/ay", "USER_PROVIDED", "Kullanıcının girdiği kapasite"), None
        if verified is not None:
            return verified, None
        if mode == "scenario_simulation":
            scen = ((self.scn or {}).get("capacity", {}).get("byCandidate") or {}).get(candidate_id)
            if scen is not None:
                return q(scen, "t/ay", "SIMULATED", f"{self.scenario_id} senaryosunda varsayılan kapasite — tesisin gerçek kapasitesi değildir"), None
            if kind == "simulated_buyer" and cap.get("value") is not None:
                return q(_t_month(cap["value"], cap.get("unit", "t/ay")), "t/ay", "SIMULATED", "Simüle alıcının simüle talebi"), None
            return unknown("t/ay", "Senaryoda bu aday için kapasite tanımlanmadı"), "Senaryoda kapasite tanımlanmadı."
        return unknown("t/ay", "Kullanıcı bu aday için kapasite girmedi"), "Kapasite girilmedi (kullanıcı kapasitesi modu)."

    def cost_bearer(self) -> tuple[Optional[dict[str, Any]], str]:
        if self.ov.costBearer is not None:
            return self.ov.costBearer.model_dump(), "USER_PROVIDED"
        if self.uses_scenario_factors and self.scn and self.scn.get("costBearer"):
            cb = self.scn["costBearer"]
            return {k: cb[k] for k in ("processing", "transport", "setup", "transferPricePerTonne")}, cb.get("class", "ASSUMED")
        return None, "UNKNOWN"

    def fingerprint(self) -> str:
        payload = json.dumps({"ov": self.ov.model_dump(mode="json"), "f": self.factor_set, "c": self.capacity_mode, "s": self.scenario_id,
                              "cat": self.cat.get("id")}, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _t_month(value: Optional[float], unit: str) -> Optional[float]:
    if value is None:
        return None
    return float(value) / 12.0 if unit in ("t/yıl", "t/yil") else float(value)
