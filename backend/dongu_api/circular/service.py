"""Endpoint orchestration for Phase 05 (logistics plan, impact and economics of given allocations)."""

from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel

from . import economics as eco
from . import impact as imp
from .logistics import ModeAssessment, ShipmentPlan, best_mode, shipment
from .optimizer import EPS, build_context, evaluate_allocations
from .params import CAPACITY_MODE_LABEL, Q, combine, q
from .schemas import EconomicsRequest, ImpactRequest, LogisticsRequest


class LinkLogisticsOut(BaseModel):
    candidateId: str
    facilityName: str
    kind: str
    routeId: str
    status: str
    statusLabel: str
    sameSite: bool
    greatCircleKm: Optional[float]
    tonnes: Optional[Q]
    modes: list[ModeAssessment]
    shipments: list[ShipmentPlan]
    recommendedMode: Optional[str]
    feasible: bool
    issues: list[str]
    dataClass: str


class LogisticsResponse(BaseModel):
    criterion: str
    capacityMode: str
    capacityModeLabel: str
    factorSet: str
    scenarioId: Optional[str]
    supply: Q
    links: list[LinkLogisticsOut]
    totals: dict[str, Q]
    method: list[str]
    limitations: list[str]
    disclaimer: str


LOGISTICS_METHOD = [
    "Mesafe katmanları: kullanıcı karayolu mesafesi → OSRM karayolu rotası → kuş uçuşu × sapma katsayısı (TAHMİN, varsayım) → simüle alıcı mesafesi (simülasyon) → bilinmiyor.",
    "Ton başına maliyet = mesafe × TL/t·km; ton başına emisyon = mesafe × kg CO₂e/t·km; sefer sayısı = ⌈tonaj / araç kapasitesi⌉.",
    "Önerilen mod, katsayısı bilinen modlar arasında seçilen ölçüte (maliyet veya CO₂e) göre en iyisidir; katsayısı bilinmeyen mod 'ucuz' sayılmaz.",
    "Filo kapasitesi (aylık azami sefer × araç kapasitesi) biliniyorsa aşılması uygunsuzluk olarak raporlanır ve optimizasyonda kısıt olarak kullanılır.",
]


def logistics_plan(req: LogisticsRequest, **kw: Any) -> LogisticsResponse:
    ctx = build_context(req, **kw)
    given = {a.candidateId: a for a in (req.allocations or [])}
    known = {ln.candidateId for ln in ctx.links} | {e["candidateId"] for e in ctx.excluded}
    for cid in given:
        if cid not in known:
            raise KeyError(cid)
    out: list[LinkLogisticsOut] = []
    all_ships: list[ShipmentPlan] = []
    incomplete = False
    for ln in ctx.links:
        if given and ln.candidateId not in given:
            continue
        issues: list[str] = []
        if ln.status == "insufficient_data":
            issues.append("Kritik veriler eksik (yetersiz bilgi): lojistik hesaplanır ancak tahsis önerilmez.")
        a = given.get(ln.candidateId)
        if a is not None:
            tonnes: Optional[float] = a.tonnes
            tq: Optional[Q] = q(a.tonnes, "t/ay", "USER_PROVIDED", "Kullanıcının girdiği tonaj")
        elif ctx.supply.known:
            cap = ln.capacity.value if ln.capacity.known else None
            tonnes = min(ctx.supply.value, cap) if cap is not None else ctx.supply.value  # type: ignore[type-var]
            tq = q(tonnes, "t/ay", combine(ctx.supply.dataClass, ln.capacity.dataClass) if cap is not None else ctx.supply.dataClass,
                   "Arzın tamamı" + (" (kapasiteyle sınırlı)" if cap is not None and cap < (ctx.supply.value or 0) else ""))
        else:
            tonnes, tq = None, None
            issues.append("Arz miktarı bilinmiyor: sefer, t·km, maliyet ve emisyon hesaplanmadı.")
        applicable = [m for m in ln.logistics.modes if m.applicable]
        if a is not None and a.mode:
            chosen = next((m for m in applicable if m.mode == a.mode), None)
            if chosen is None:
                raise ValueError(f"'{ln.candidateId}' için '{a.mode}' taşıma modu kullanılamaz.")
        else:
            chosen = best_mode(ln.logistics, req.criterion)
        if chosen is None:
            issues.append("Hiçbir taşıma modu için " + ("maliyet" if req.criterion == "cost" else "emisyon") + " hesaplanamadı: " +
                          "; ".join(f"{m.label}: {m.distanceNote}" for m in applicable))
        ships = [shipment(ln.candidateId, m, tonnes) for m in applicable] if tonnes is not None else []
        for m in applicable:
            if tonnes is not None and m.payload.known and m.maxTripsPerMonth.known:
                limit = m.payload.value * m.maxTripsPerMonth.value  # type: ignore[operator]
                if tonnes > limit + EPS:
                    issues.append(f"{m.label}: {tonnes:g} t/ay, filo kapasitesini ({limit:g} t/ay) aşıyor.")
        rec = next((s for s in ships if chosen and s.mode == chosen.mode), None)
        if rec:
            all_ships.append(rec)
        else:
            incomplete = True
        out.append(LinkLogisticsOut(candidateId=ln.candidateId, facilityName=ln.facilityName, kind=ln.kind, routeId=ln.routeId, status=ln.status,
                                    statusLabel=ln.statusLabel, sameSite=ln.logistics.sameSite, greatCircleKm=ln.logistics.greatCircleKm, tonnes=tq,
                                    modes=ln.logistics.modes, shipments=ships, recommendedMode=chosen.mode if chosen else None,
                                    feasible=chosen is not None and not any("aşıyor" in i for i in issues if chosen and chosen.label in i),
                                    issues=issues, dataClass=rec.dataClass if rec else "UNKNOWN"))
    totals = {
        "cost": _sum([s.cost for s in all_ships], "TL/ay", incomplete),
        "co2e": _sum([s.co2e for s in all_ships], "t CO₂e/ay", incomplete),
        "tonneKm": _sum([s.tonneKm for s in all_ships], "t·km/ay", incomplete),
    }
    lim = ["Toplamlar, her bağlantı için önerilen moddaki tek başına değerlendirmenin toplamıdır; arz bağlantılar arasında bölüştürülmediği sürece "
           "bir tahsis planı değildir (tahsis için /loops/optimize kullanın)."] if not given else []
    if req.allowRail:
        lim.append("Demiryolu sonuçları simülasyondur: tesislerin demiryolu bağlantısı doğrulanmadı.")
    return LogisticsResponse(criterion=req.criterion, capacityMode=req.capacityMode, capacityModeLabel=CAPACITY_MODE_LABEL[req.capacityMode],
                             factorSet=ctx.params.factor_set, scenarioId=ctx.params.scenario_id, supply=ctx.supply, links=out, totals=totals,
                             method=LOGISTICS_METHOD, limitations=lim,
                             disclaimer="Lojistik sonuçları planlama tahminidir; gerçek nakliye teklifi, rota veya araç planı değildir.")


def _sum(xs: list[Q], unit: str, incomplete: bool = False) -> Q:
    if incomplete:
        return Q(value=None, unit=unit, dataClass="UNKNOWN", note="En az bir bağlantı için sevkiyat hesaplanamadı; toplam verilmedi (sıfır sayılmaz).")
    if not xs:
        return Q(value=None, unit=unit, dataClass="UNKNOWN", note="Değerlendirilecek bağlantı yok.")
    if any(not x.known for x in xs):
        return Q(value=None, unit=unit, dataClass="UNKNOWN", note="En az bir bağlantıda bilinmiyor; toplam verilmedi.")
    return q(sum(x.value for x in xs), unit, combine(*[x.dataClass for x in xs]))  # type: ignore[misc]


def impact_calculate(req: ImpactRequest, **kw: Any) -> dict[str, Any]:
    ctx = build_context(req, **kw)
    items, ships, warnings = evaluate_allocations(ctx, req.allocations)
    res = imp.calculate(items, ctx.params)
    return {"impact": res.model_dump(), "shipments": [s.model_dump() for lst in ships.values() for s in lst], "warnings": warnings,
            "supply": ctx.supply.model_dump(), "unallocated": _unalloc(ctx, items),
            "factorSet": ctx.params.factor_set, "scenarioId": ctx.params.scenario_id, "capacityMode": req.capacityMode}


def economics_calculate(req: EconomicsRequest, **kw: Any) -> dict[str, Any]:
    ctx = build_context(req, **kw)
    items, ships, warnings = evaluate_allocations(ctx, req.allocations)
    res = eco.calculate(items, ctx.params, ctx.discover.source)
    return {"economics": res.model_dump(), "shipments": [s.model_dump() for lst in ships.values() for s in lst], "warnings": warnings,
            "supply": ctx.supply.model_dump(), "unallocated": _unalloc(ctx, items),
            "factorSet": ctx.params.factor_set, "scenarioId": ctx.params.scenario_id, "capacityMode": req.capacityMode}


def _unalloc(ctx: Any, items: list[imp.AllocationItem]) -> Optional[dict[str, Any]]:
    if not ctx.supply.known:
        return None
    total = sum(i.tonnes.value or 0 for i in items)
    return q(max(0.0, ctx.supply.value - total), "t/ay", ctx.supply.dataClass, "Tahsis edilmeyen").model_dump()
