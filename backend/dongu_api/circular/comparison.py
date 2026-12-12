"""Phase 05 scenario comparison: the same supply, the same parameter set and the same link set for every objective.

The link set is the intersection of links that are quantifiable for every compared objective, so no alternative wins
because a cost or emission of one of its links is unknown. No single winner is imposed: each alternative is described
by the indicators it leads on and by what it gives up on the others.
"""

from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel

from .optimizer import EPS, NEEDS, Context, OptimizationResult, admissible_vars, build_context, optimize
from .params import CLASS_LABEL
from .schemas import OBJECTIVE_LABEL, LoopsCompareRequest, OptimizeRequest

METRICS = [
    ("netBenefit", "Net ekonomik fayda", "TL/ay", True),
    ("netCo2e", "Net CO₂e azaltımı", "t CO₂e/ay", True),
    ("primarySaved", "Birincil hammadde tasarrufu", "t/ay", True),
    ("allocated", "Değerlendirilen miktar", "t/ay", True),
    ("logisticsCost", "Lojistik maliyeti", "TL/ay", False),
    ("processingCost", "İşleme maliyeti", "TL/ay", False),
]
LETTERS = "ABCD"


class Alternative(BaseModel):
    label: str
    objective: str
    objectiveLabel: str
    status: str
    statusLabel: str
    result: OptimizationResult
    leads: list[str]
    whyItStandsOut: str
    tradeOffs: list[str]


class ComparisonResponse(BaseModel):
    comparisonId: str
    status: str
    sameAssumptions: dict[str, Any]
    alternatives: list[Alternative]
    table: list[dict[str, Any]]
    payoff: Optional[dict[str, Any]]
    recommendation: dict[str, Any]
    excludedFromComparison: list[dict[str, Any]]
    limitations: list[str]
    disclaimer: str


def _fmt(v: Optional[float], unit: str) -> str:
    if v is None:
        return "bilinmiyor"
    d = 0 if unit.startswith("TL") else 1
    return f"{v:,.{d}f}".replace(",", "X").replace(".", ",").replace("X", ".") + f" {unit}"


def _value(r: OptimizationResult, key: str) -> Optional[float]:
    qv = r.indicators.get(key)
    return qv.value if qv is not None else None


def _why(r: OptimizationResult, leads: list[str], ctx: Context) -> str:
    used = [a for a in r.allocations if (a.tonnes.value or 0) > EPS]
    if r.status != "optimal":
        return f"{OBJECTIVE_LABEL[r.objective]}: {r.statusLabel}."
    if not used:
        return (f"{OBJECTIVE_LABEL[r.objective]} hedefinde hiçbir bağlantıya tahsis yapılmadı: tahsis, bu hedef için tahsis etmemekten daha kötü sonuç veriyor "
                "(ör. taşıma ve işleme maliyeti, kaçınılan maliyeti aşıyor).")
    vars_, _ = admissible_vars(ctx, "balanced")
    coef = {(v.link.candidateId, v.mode.mode): v for v in vars_}
    parts = []
    for a in used[:3]:
        mode = a.shipments[0].mode if a.shipments else None
        v = coef.get((a.candidateId, mode)) if mode else None
        detail = ""
        if v is not None:
            detail = (f" (ton başına: net fayda {_fmt(v.cost_net.value, 'TL')}, net CO₂e azaltımı {_fmt(v.co2.value, 'kg')}, "
                      f"hammadde tasarrufu {_fmt(v.material.value, 't')})")
        parts.append(f"{a.facilityName} → {_fmt(a.tonnes.value, 't/ay')}{detail}")
    lead_txt = ("Öne çıktığı göstergeler: " + ", ".join(leads) + ". ") if leads else ""
    return f"{lead_txt}Tahsis: " + "; ".join(parts) + (f"; tahsis edilmeyen {_fmt(r.unallocated.value, 't/ay')}." if (r.unallocated.value or 0) > EPS else ".")


def compare(req: LoopsCompareRequest, **kw: Any) -> ComparisonResponse:
    import uuid

    ctx = build_context(req, **kw)
    objectives = list(dict.fromkeys(req.objectives))
    needs = set(n for o in objectives for n in NEEDS[o])
    # Common link set: quantifiable for every compared objective.
    probe = "balanced" if needs >= {"material", "co2", "cost"} else ("min_cost" if "cost" in needs and "co2" not in needs else
                                                                    "max_co2_reduction" if "co2" in needs and "cost" not in needs else "max_raw_material_saving")
    sets = []
    reasons_all: dict[str, list[str]] = {}
    for o in objectives:
        vs, rs = admissible_vars(ctx, o)
        sets.append({v.link.candidateId for v in vs})
        for k, v in rs.items():
            reasons_all.setdefault(k, v)
    vs_probe, rs_probe = admissible_vars(ctx, probe)
    common = set.intersection(*sets) & {v.link.candidateId for v in vs_probe} if sets else set()
    for k, v in rs_probe.items():
        reasons_all.setdefault(k, v)
    alts: list[Alternative] = []
    results: list[OptimizationResult] = []
    for i, o in enumerate(objectives):
        oreq = OptimizeRequest(**req.model_dump(exclude={"objectives"}), objective=o)
        r = optimize(oreq, ctx=ctx, link_filter=common)
        results.append(r)
    best: dict[str, list[int]] = {}
    for key, _label, _unit, higher in METRICS:
        vals = [(_value(r, key), i) for i, r in enumerate(results) if r.status == "optimal"]
        vals = [(v, i) for v, i in vals if v is not None]
        if not vals:
            continue
        target = max(v for v, _ in vals) if higher else min(v for v, _ in vals)
        best[key] = [i for v, i in vals if abs(v - target) <= 1e-6 * max(1.0, abs(target))]
    for i, (o, r) in enumerate(zip(objectives, results)):
        leads = [lbl for key, lbl, _u, _h in METRICS if i in best.get(key, []) and len(best.get(key, [])) < len(results)]
        trade = []
        for key, lbl, unit, higher in METRICS[:3]:
            v = _value(r, key)
            if key in best and i not in best[key] and v is not None:
                bv = _value(results[best[key][0]], key)
                if bv is not None:
                    trade.append(f"{lbl}: {_fmt(v, unit)} (en iyi alternatif {LETTERS[best[key][0]]}: {_fmt(bv, unit)})")
        alts.append(Alternative(label=LETTERS[i], objective=o, objectiveLabel=OBJECTIVE_LABEL[o], status=r.status, statusLabel=r.statusLabel, result=r,
                                leads=leads, whyItStandsOut=_why(r, leads, ctx), tradeOffs=trade))
    table = []
    for key, lbl, unit, higher in METRICS:
        table.append({"key": key, "label": lbl, "unit": unit, "higherIsBetter": higher,
                      "values": [{"label": a.label, "value": _value(a.result, key), "dataClass": a.result.indicators[key].dataClass if key in a.result.indicators else "UNKNOWN",
                                  "best": a.label in [LETTERS[j] for j in best.get(key, [])]} for a in alts]})
    table.append({"key": "simulationShare", "label": "Simülasyon / varsayım oranı", "unit": "%", "higherIsBetter": False,
                  "values": [{"label": a.label, "value": None if a.result.simulationShare is None else round(a.result.simulationShare * 100, 1),
                              "dataClass": "CALCULATED", "best": False} for a in alts]})
    table.append({"key": "dataClass", "label": "Veri güvenilirliği (en zayıf sınıf)", "unit": "", "higherIsBetter": True,
                  "values": [{"label": a.label, "value": None, "text": CLASS_LABEL[a.result.dataClass], "dataClass": a.result.dataClass, "best": False} for a in alts]})
    table.append({"key": "technical", "label": "Teknik uygunluk (tahsis edilen bağlantılar)", "unit": "", "higherIsBetter": True,
                  "values": [{"label": a.label, "value": None, "text": ", ".join(f"{n} × {s}" for s, n in a.result.technicalSummary.items()) or "—",
                              "dataClass": "CALCULATED", "best": False} for a in alts]})
    ok = [a for a in alts if a.status == "optimal"]
    status = "compared" if ok else ("undetermined" if results and results[0].status in ("undetermined", "no_admissible_links") else (results[0].status if results else "undetermined"))
    distinct = len({tuple((x.candidateId, round(x.tonnes.value or 0, 2)) for x in a.result.allocations if (x.tonnes.value or 0) > EPS) for a in ok})
    lmap = {ln.candidateId: ln for ln in ctx.links}
    excluded = [{"candidateId": k, "facilityName": lmap[k].facilityName if k in lmap else k, "reasons": v} for k, v in reasons_all.items() if k not in common]
    excluded += [e for e in ctx.excluded]
    payoff = next((a.result.payoff for a in alts if a.result.payoff), None)
    return ComparisonResponse(
        comparisonId=f"c-{uuid.uuid4().hex[:10]}", status=status,
        sameAssumptions={"supply": ctx.supply.model_dump(), "capacityMode": req.capacityMode, "factorSet": ctx.params.factor_set, "scenarioId": ctx.params.scenario_id,
                         "parameterFingerprint": ctx.params.fingerprint(), "linkSet": sorted(common),
                         "note": "Tüm alternatifler aynı arz miktarı, aynı parametre seti ve aynı bağlantı kümesiyle çözüldü."},
        alternatives=alts, table=table, payoff=payoff,
        recommendation={"single": None, "distinctAllocations": distinct,
                        "note": ("Tek bir kazanan dayatılmaz: alternatifler farklı hedeflere göre en iyidir. Önceliğinize (maliyet, iklim etkisi, hammadde) göre seçin; "
                                 "simülasyon oranı yüksek alternatifler gerçek saha sonucu değildir.")
                        if distinct > 1 else "Bu veri setinde tüm hedefler aynı tahsise götürüyor; hedefler arasında bir ödünleşim (trade-off) görünmüyor."},
        excludedFromComparison=excluded,
        limitations=(results[0].limitations if results else []),
        disclaimer=results[0].disclaimer if results else "",
    )
