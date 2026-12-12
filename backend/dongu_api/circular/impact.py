"""Phase 05 environmental impact engine (pure functions).

Per allocated tonne x of by-product on route r (reference scenario: the buyer uses primary material; secondary scenario:
the by-product is processed, transported and substitutes primary material):
  secondary product          = x · η                       (η: recovery yield)
  primary material saved     = x · η · σ                   (σ: substitution ratio)
  gross CO₂e avoided         = x · η · σ · EF_primary
  processing CO₂e            = x · E_processing · EF_grid  (processing energy per tonne of by-product)
  transport CO₂e             = x · d · EF_transport
  net CO₂e avoided           = gross − processing − transport
  water saving               = x · w  (only if a water factor exists; never zero-filled)
A total is UNKNOWN if any allocated line lacks a component (partial sums are not presented as totals).
Each tonne is allocated to exactly one buyer, so substitution benefits are counted once.
"""

from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel

from .params import Q, ParameterSet, calc, q, sum_q, weakest


class AllocationItem(BaseModel):
    """One allocated flow (input to impact and economics)."""

    candidateId: str
    facilityId: str
    facilityName: str
    operator: Optional[str] = None
    kind: str
    routeId: str
    routeName: str
    materialId: str
    tonnes: Q
    active: bool
    sameSite: bool = False
    transportCost: Q
    transportCo2e: Q
    mode: Optional[str] = None


class ImpactLine(BaseModel):
    candidateId: str
    facilityName: str
    routeId: str
    recovered: Q
    secondaryProduct: Q
    primarySaved: Q
    grossCo2e: Q
    processingCo2e: Q
    transportCo2e: Q
    netCo2e: Q
    water: Q
    primaryMaterial: Optional[str]


class ImpactResult(BaseModel):
    lines: list[ImpactLine]
    totals: dict[str, Q]
    dataClass: str
    estimated: bool
    missing: list[str]
    method: list[str]
    disclaimer: str


METHOD = [
    "Referans senaryo: alıcı birincil hammadde kullanır. İkincil senaryo: yan ürün işlenir, taşınır ve birincil hammaddenin yerine geçer.",
    "Brüt CO₂e azaltımı = tahsis × geri kazanım verimi × ikame oranı × birincil üretim emisyonu.",
    "Net CO₂e azaltımı = brüt − işleme (enerji × şebeke katsayısı) − taşıma (t·km × katsayı). Bir bileşen bilinmiyorsa net değer hesaplanmaz.",
    "Her ton yalnızca bir alıcıya tahsis edilir; ikame faydası bir kez sayılır. Mevcut durumda zaten değerlendirilen miktar düşülmedi (veri yok).",
    "Su tasarrufu yalnızca kaynaklı veya girilmiş bir katsayı varsa hesaplanır; yoksa 'bilinmiyor' gösterilir.",
]

DISCLAIMER = ("Çevresel etki göstergeleri karar destek amaçlı tahminlerdir; yaşam döngüsü analizi (LCA) değildir. Değerlerin sınıfı "
              "(doğrulanmış / hesaplanan / kullanıcı / varsayım / simülasyon / bilinmiyor) her göstergede ayrıca belirtilir.")


def line(item: AllocationItem, params: ParameterSet) -> ImpactLine:
    r = item.routeId
    x = item.tonnes
    eta, sigma = params.route(r, "recoveryYield"), params.route(r, "substitutionRatio")
    ef, energy, grid = params.route(r, "primaryEmissionKgCo2ePerTonne"), params.route(r, "processingEnergyKwhPerTonne"), params.grid()
    water_f = params.route(r, "waterSavingM3PerTonne")
    product = calc(lambda a, b: a * b, "t/ay", x, eta, note="İkincil ürün")
    saved = calc(lambda a, b, c: a * b * c, "t/ay", x, eta, sigma, note="Birincil hammadde tasarrufu")
    gross = calc(lambda a, b, c, e: a * b * c * e / 1000.0, "t CO₂e/ay", x, eta, sigma, ef, note="Brüt CO₂e azaltımı")
    proc = calc(lambda a, e, g: a * e * g / 1000.0, "t CO₂e/ay", x, energy, grid, note="İşleme emisyonu")
    tr = item.transportCo2e
    net = calc(lambda g, p, t: g - p - t, "t CO₂e/ay", gross, proc, tr, note="Net CO₂e azaltımı")
    water = calc(lambda a, w: a * w, "m³/ay", x, water_f, note="Potansiyel su tasarrufu")
    return ImpactLine(candidateId=item.candidateId, facilityName=item.facilityName, routeId=r, recovered=x, secondaryProduct=product,
                      primarySaved=saved, grossCo2e=gross, processingCo2e=proc, transportCo2e=tr, netCo2e=net, water=water,
                      primaryMaterial=params.route_info(r)["primaryMaterial"])


def calculate(items: list[AllocationItem], params: ParameterSet) -> ImpactResult:
    used = [i for i in items if (i.tonnes.value or 0) > 0]
    lines = [line(i, params) for i in used]
    keys = {"recovered": "t/ay", "secondaryProduct": "t/ay", "primarySaved": "t/ay", "grossCo2e": "t CO₂e/ay", "processingCo2e": "t CO₂e/ay",
            "transportCo2e": "t CO₂e/ay", "netCo2e": "t CO₂e/ay", "water": "m³/ay"}
    totals = {k: sum_q([getattr(ln, k) for ln in lines], u) for k, u in keys.items()}
    missing = sorted({f"{ln.facilityName}: {getattr(ln, k).note}" for ln in lines for k in keys if not getattr(ln, k).known and k != "water"})
    if lines and not totals["water"].known:
        missing.append("Su tasarrufu katsayısı yok (bilinmiyor; sıfır kabul edilmedi).")
    classes = [v.dataClass for v in totals.values() if v.known]
    cls = weakest(classes) if classes else "UNKNOWN"
    return ImpactResult(lines=lines, totals=totals, dataClass=cls, estimated=cls in ("ASSUMED", "SIMULATED", "USER_PROVIDED"),
                        missing=missing, method=METHOD, disclaimer=DISCLAIMER)


def per_tonne(route_id: str, params: ParameterSet, transport_kg_per_t: Q) -> dict[str, Q]:
    """Coefficients per tonne of by-product (used by the optimiser)."""
    one = q(1.0, "t", "CALCULATED")
    eta, sigma = params.route(route_id, "recoveryYield"), params.route(route_id, "substitutionRatio")
    ef, energy, grid = params.route(route_id, "primaryEmissionKgCo2ePerTonne"), params.route(route_id, "processingEnergyKwhPerTonne"), params.grid()
    saved = calc(lambda a, b, c: a * b * c, "t/t", one, eta, sigma)
    gross = calc(lambda b, c, e: b * c * e, "kg CO₂e/t", eta, sigma, ef)
    proc = calc(lambda e, g: e * g, "kg CO₂e/t", energy, grid)
    net = calc(lambda g, p, t: g - p - t, "kg CO₂e/t", gross, proc, transport_kg_per_t)
    return {"primarySavedPerTonne": saved, "grossKgPerTonne": gross, "processingKgPerTonne": proc, "netKgPerTonne": net}


def summary(res: ImpactResult) -> dict[str, Any]:
    t = res.totals
    return {k: t[k].value for k in t} | {"dataClass": res.dataClass}
