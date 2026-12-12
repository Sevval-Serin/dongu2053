"""Phase 05 resource allocation optimiser (MILP, scipy.optimize.milp → HiGHS).

Sets: links r (Phase 04 candidates of the passport's material whose status is eligible/conditional and whose capacity is
known under the chosen capacity mode), transport modes m applicable to r; k = (r, m).

Variables:  x_k ≥ 0  tonnes per month sent to buyer r by mode m
            y_r ∈ {0, 1}  line r active
            u ≥ 0   by-product not allocated (stays with the producer: stock / disposal)

Constraints:
  mass balance            Σ_k x_k + u = S
  capacity / min batch    q_min_r · y_r ≤ Σ_m x_{r,m} ≤ C_eff_r · y_r
  fleet (if known)        Σ_{k ∈ mode m} x_k ≤ payload_m · maxTrips_m
  recovery target (opt.)  Σ_k x_k ≥ ρ · S

Linear metrics (monthly):
  B  net economic benefit = Σ_k (p_r η_r σ_r + c_disp − c_proc,r − c_tr,k) x_k − Σ_r F_r y_r
  E  net CO₂e reduction   = Σ_k (η_r σ_r EF_r − e_r g − EF_tr,k d_k) x_k
  M  raw material saving  = Σ_k η_r σ_r x_k

Objectives: min_cost = max B; max_co2_reduction = max E; max_raw_material_saving = max M;
balanced = max Σ_i w_i (f_i − N_i)/(I_i − N_i) with ideal I_i and nadir N_i from the payoff table of the three
single-objective solutions (same link set).

A link enters a model only if every coefficient its objective needs is known; unknown values are never set to zero.
Nothing is allocated to candidates with insufficient data, excluded candidates, or real facilities without a usable
capacity. If the solver does not return an optimal solution, no allocation is reported.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional

from pydantic import BaseModel

from .. import matching as mx
from ..kb import KnowledgeBase, load
from . import economics as eco
from . import impact as imp
from .logistics import LinkLogistics, ModeAssessment, ShipmentPlan, assess_link, best_mode, shipment
from .params import CAPACITY_MODE_LABEL, CLASS_RANK, PROVENANCE_TO_CLASS, Q, ParameterSet, combine, q, unknown, weakest
from .schemas import OBJECTIVE_LABEL, CircularRequest, OptimizeRequest

EPS = 1e-6
NEEDS = {
    "max_raw_material_saving": ("material",),
    "max_co2_reduction": ("material", "co2"),
    "min_cost": ("material", "cost"),
    "balanced": ("material", "co2", "cost"),
}
STATUS_LABEL = {
    "optimal": "Optimum çözüm bulundu",
    "no_admissible_links": "Tahsis yapılabilecek bağlantı yok",
    "undetermined": "Belirlenemedi — gerekli veri eksik",
    "infeasible": "Kısıtlar birlikte sağlanamıyor (çözüm yok)",
    "time_limit": "Çözücü süre sınırında optimuma ulaşamadı",
    "solver_error": "Çözücü hatası",
}
DISCLAIMER = (
    "Optimizasyon sonucu bir karar destek senaryosudur; gerçekleşmiş veya sözleşmeye bağlanmış bir malzeme transferi değildir. "
    "Teknik uygunluk Faz 02 kural motorundan, aday durumu Faz 04 eşleştirme motorundan gelir ve optimizasyon tarafından değiştirilmez. "
    "Simülasyon veya varsayım içeren her sonuç öyle etiketlenir."
)


# ═══════════════════════════ Context ═══════════════════════════


@dataclass
class Link:
    cand: dict[str, Any]
    candidateId: str
    facilityId: str
    facilityName: str
    operator: Optional[str]
    kind: str
    routeId: str
    routeName: str
    materialId: str
    status: str
    statusLabel: str
    capacity: Q
    capacityReason: Optional[str]
    logistics: LinkLogistics
    reasons: list[str] = field(default_factory=list)

    @property
    def base_admissible(self) -> bool:
        return not self.reasons


@dataclass
class Context:
    req: CircularRequest
    kb: KnowledgeBase
    discover: mx.DiscoverResponse
    params: ParameterSet
    supply: Q
    links: list[Link]
    excluded: list[dict[str, Any]]


def _supply(req: CircularRequest, d: mx.DiscoverResponse) -> Q:
    if req.parameters.supplyTonnesPerMonth is not None:
        return q(req.parameters.supplyTonnesPerMonth, "t/ay", "USER_PROVIDED", "Kullanıcının girdiği arz miktarı")
    qty = d.passport.get("quantity")
    if qty and qty.get("value"):
        v = float(qty["value"]) / 12.0 if qty.get("unit") in ("t/yıl", "t/yil") else float(qty["value"])
        prov = qty.get("provenance") or "USER_PROVIDED"
        cls = PROVENANCE_TO_CLASS.get(str(getattr(prov, "value", prov)), "UNKNOWN")
        return q(v, "t/ay", cls, "Pasaporttaki arz miktarı")
    return unknown("t/ay", "Arz miktarı (pasaport veya kullanıcı girdisi)")


def build_context(req: CircularRequest, *, kb: Optional[KnowledgeBase] = None, facilities=None, buyers=None, retriever=None) -> Context:
    kb = kb or load()
    for key in list(req.parameters.capacity) + list(req.parameters.distanceKm):
        if ":" not in key and not any(f.id == key for f in kb.facilities):
            raise ValueError(f"Bilinmeyen aday veya tesis: {key}")
    for rid in req.parameters.routes:
        if kb.route(rid) is None:
            raise ValueError(f"Bilinmeyen rota: {rid}")
    # Simulated buyers are always evaluated so that the response can say why they are (not) used in this capacity mode.
    d = mx.discover(mx.DiscoverRequest(passport=req.passport, options=req.options), kb=kb, facilities=facilities, buyers=buyers, retriever=retriever)
    params = ParameterSet(req.parameters, req.factor_set(), req.capacityMode, req.scenarioId)
    links: list[Link] = []
    for c in d.candidates + d.simulated:
        cd = c.model_dump()
        cap, cap_reason = params.capacity(c.candidateId, c.facility["id"], c.kind, c.facility.get("capacity"))
        lg = assess_link(cd, params, allow_rail=req.allowRail)
        ln = Link(cand=cd, candidateId=c.candidateId, facilityId=c.facility["id"], facilityName=c.facility["name"], operator=c.facility.get("operator"),
                  kind=c.kind, routeId=c.route["id"], routeName=c.route["name"], materialId=d.material["id"], status=c.status, statusLabel=c.statusLabel,
                  capacity=cap, capacityReason=cap_reason, logistics=lg)
        if c.status == "insufficient_data":
            crit = [m.label for m in c.missingInformation if m.critical]
            ln.reasons.append("Kritik veriler eksik (Faz 04: yetersiz bilgi)" + (f": {', '.join(crit[:4])}" if crit else "") + " — tahsis yapılmaz.")
        if cap_reason:
            ln.reasons.append(cap_reason)
        elif cap.known and cap.value <= 0:  # type: ignore[operator]
            ln.reasons.append("Kapasite sıfır.")
        links.append(ln)
    for k in list(req.parameters.capacity) + list(req.parameters.distanceKm):
        if ":" in k and not any(ln.candidateId == k for ln in links) and not any(c.candidateId == k for c in d.excluded):
            raise ValueError(f"Bilinmeyen aday: {k}")
    for k in req.candidateIds or []:
        if not any(ln.candidateId == k for ln in links) and not any(c.candidateId == k for c in d.excluded):
            raise ValueError(f"Bilinmeyen aday: {k}")
    excluded = [{"candidateId": c.candidateId, "facilityName": c.facility["name"], "kind": c.kind, "routeId": c.route["id"], "status": c.status,
                 "reasons": ["Faz 04 eşleştirmesinde elendi: " + "; ".join(h.detail for h in c.hardConstraints if h.blocking and h.status == "fail")]}
                for c in d.excluded]
    return Context(req=req, kb=kb, discover=d, params=params, supply=_supply(req, d), links=links, excluded=excluded)


# ═══════════════════════════ Coefficients ═══════════════════════════


@dataclass
class Var:
    link: Link
    mode: ModeAssessment
    material: Q
    co2: Q
    cost_net: Q  # net benefit per tonne (B coefficient)
    classes: list[str]


def _coefficients(ctx: Context, ln: Link, m: ModeAssessment) -> Var:
    p = ctx.params
    ip = imp.per_tonne(ln.routeId, p, m.kgCo2ePerTonne)
    ep = eco.per_tonne(ln.routeId, ln.materialId, p, m.costPerTonne)
    benefit = Q(value=None, unit="TL/t", dataClass="UNKNOWN")
    if ep["netCostPerTonne"].known and ep["disposalCostPerTonne"].known:
        benefit = q(ep["disposalCostPerTonne"].value - ep["netCostPerTonne"].value, "TL/t",  # type: ignore[operator]
                    combine(ep["netCostPerTonne"].dataClass, ep["disposalCostPerTonne"].dataClass))
    return Var(link=ln, mode=m, material=ip["primarySavedPerTonne"], co2=ip["netKgPerTonne"], cost_net=benefit,
               classes=[x.dataClass for x in (ip["primarySavedPerTonne"], ip["netKgPerTonne"], benefit) if x.known])


def _missing_for(v: Var, needs: tuple[str, ...], ctx: Context) -> list[str]:
    out = []
    r = v.link.routeId
    p = ctx.params
    if "material" in needs and not v.material.known:
        out += [p.route(r, f).note or f for f in ("recoveryYield", "substitutionRatio") if not p.route(r, f).known]
    if "co2" in needs and not v.co2.known:
        out += [p.route(r, f).note or f for f in ("primaryEmissionKgCo2ePerTonne", "processingEnergyKwhPerTonne") if not p.route(r, f).known]
        if not p.grid().known:
            out.append(p.grid().note or "grid")
        if not v.mode.kgCo2ePerTonne.known:
            out.append(("Taşıma mesafesi: " + v.mode.distanceNote) if not v.mode.distance.known else (v.mode.kgCo2ePerTonneKm.note or "taşıma emisyonu"))
    if "cost" in needs:
        if not v.cost_net.known:
            out += [p.route(r, f).note or f for f in ("primaryPricePerTonne", "processingCostPerTonne") if not p.route(r, f).known]
            if not p.disposal(v.link.materialId).known:
                out.append(p.disposal(v.link.materialId).note or "bertaraf")
            if not v.mode.costPerTonne.known:
                out.append(("Taşıma mesafesi: " + v.mode.distanceNote) if not v.mode.distance.known else (v.mode.costPerTonneKm.note or "taşıma maliyeti"))
        if not p.route(r, "setupCostPerMonth").known:
            out.append(p.route(r, "setupCostPerMonth").note or "kurulum")
    return list(dict.fromkeys(out))


def admissible_vars(ctx: Context, objective: str) -> tuple[list[Var], dict[str, list[str]]]:
    """Variables usable for an objective, and the reasons each non-usable link is left out."""
    needs = NEEDS[objective]
    out: list[Var] = []
    reasons: dict[str, list[str]] = {}
    for ln in ctx.links:
        if not ln.base_admissible:
            reasons[ln.candidateId] = list(ln.reasons)
            continue
        modes = [m for m in ln.logistics.modes if m.applicable]
        if not modes:
            reasons[ln.candidateId] = ["Uygulanabilir taşıma modu yok."]
            continue
        cand_vars = [_coefficients(ctx, ln, m) for m in modes]
        if needs == ("material",):
            # Material saving does not depend on the mode: one variable, on the cheapest known mode (else the first one).
            known_cost = [v for v in cand_vars if v.mode.costPerTonne.known]
            cand_vars = [min(known_cost, key=lambda v: (v.mode.costPerTonne.value, v.mode.mode))] if known_cost else cand_vars[:1]
        ok = [v for v in cand_vars if not _missing_for(v, needs, ctx)]
        if ok:
            out.extend(ok)
        else:
            reasons[ln.candidateId] = ["Hesap için gerekli değer bilinmiyor: " + "; ".join(_missing_for(cand_vars[0], needs, ctx)[:5])]
    return out, reasons


# ═══════════════════════════ Model ═══════════════════════════


class SolverInfo(BaseModel):
    name: str = "HiGHS"
    interface: str = "scipy.optimize.milp"
    scipyVersion: Optional[str] = None
    model: str
    variables: int
    binaries: int
    constraints: int
    status: str
    message: str
    runtimeMs: float
    objectiveValue: Optional[float] = None


@dataclass
class Solution:
    status: str
    message: str
    x: list[float]
    y: list[float]
    u: float
    metrics: dict[str, Optional[float]]
    info: SolverInfo
    constraints: list[str]


def _metric_vectors(vars_: list[Var], ctx: Context) -> dict[str, tuple[list[Optional[float]], list[Optional[float]]]]:
    """Per metric: (coefficients on x_k, coefficients on y_r)."""
    links = list(dict.fromkeys(v.link.candidateId for v in vars_))
    setup = {ln: ctx.params.route(next(v.link.routeId for v in vars_ if v.link.candidateId == ln), "setupCostPerMonth") for ln in links}
    return {
        "B": ([v.cost_net.value for v in vars_], [(-setup[ln].value if setup[ln].known else None) for ln in links]),  # type: ignore[operator]
        "E": ([v.co2.value for v in vars_], [0.0 for _ in links]),
        "M": ([v.material.value for v in vars_], [0.0 for _ in links]),
    }


def solve(vars_: list[Var], ctx: Context, objective_vec: tuple[list[float], list[float]], *, supply: float, recovery: Optional[float], time_limit: float) -> Solution:
    import numpy as np
    import scipy
    from scipy.optimize import Bounds, LinearConstraint, milp

    p = ctx.params
    links = list(dict.fromkeys(v.link.candidateId for v in vars_))
    li = {cid: i for i, cid in enumerate(links)}
    lmap = {v.link.candidateId: v.link for v in vars_}
    nk, nr = len(vars_), len(links)
    n = nk + nr + 1  # x..., y..., u
    cx, cy = objective_vec
    c = np.zeros(n)
    c[:nk] = cx
    c[nk:nk + nr] = cy
    rows, lb, ub, names = [], [], [], []

    def row() -> Any:
        return np.zeros(n)

    a = row()
    a[:nk] = 1.0
    a[n - 1] = 1.0
    rows.append(a), lb.append(supply), ub.append(supply), names.append(f"Kütle korunumu: Σx + u = S ({supply:g} t/ay)")
    for cid in links:
        ln = lmap[cid]
        j = nk + li[cid]
        cap = ln.capacity.value or 0.0
        a = row()
        for k, v in enumerate(vars_):
            if v.link.candidateId == cid:
                a[k] = 1.0
        a_cap = a.copy()
        a_cap[j] = -cap
        rows.append(a_cap), lb.append(-np.inf), ub.append(0.0), names.append(f"Kapasite: {ln.facilityName} ≤ {cap:g} t/ay · y ({ln.capacity.dataClass})")
        qmin = p.route(ln.routeId, "minBatchTonnesPerMonth")
        if qmin.known and qmin.value > 0:  # type: ignore[operator]
            a_min = a.copy()
            a_min[j] = -float(qmin.value)  # type: ignore[arg-type]
            rows.append(a_min), lb.append(0.0), ub.append(np.inf), names.append(f"Minimum ekonomik parti: {ln.facilityName} ≥ {qmin.value:g} t/ay · y ({qmin.dataClass})")
    for mode in ("road_hgv", "onsite", "rail"):
        ks = [k for k, v in enumerate(vars_) if v.mode.mode == mode]
        if not ks:
            continue
        payload, trips = p.transport(mode, "payloadTonnes"), p.transport(mode, "maxTripsPerMonth")
        if payload.known and trips.known:
            a = row()
            a[ks] = 1.0
            limit = float(payload.value) * float(trips.value)  # type: ignore[arg-type]
            rows.append(a), lb.append(0.0), ub.append(limit), names.append(f"Taşıma kapasitesi ({p.mode_label(mode)}): ≤ {payload.value:g} t × {trips.value:g} sefer = {limit:g} t/ay ({combine(payload.dataClass, trips.dataClass)})")
    if recovery is not None and recovery > 0:
        a = row()
        a[:nk] = 1.0
        rows.append(a), lb.append(recovery * supply), ub.append(np.inf), names.append(f"Geri kazanım hedefi: Σx ≥ {recovery:.0%} × S")
    A = np.vstack(rows)
    integrality = np.zeros(n)
    integrality[nk:nk + nr] = 1
    lo = np.zeros(n)
    hi = np.full(n, np.inf)
    hi[nk:nk + nr] = 1.0
    hi[n - 1] = supply
    t0 = time.perf_counter()
    res = milp(c, constraints=[LinearConstraint(A, np.array(lb), np.array(ub))], integrality=integrality, bounds=Bounds(lo, hi),
               options={"time_limit": time_limit, "disp": False, "presolve": True, "mip_rel_gap": 1e-9})
    ms = (time.perf_counter() - t0) * 1000
    status = {0: "optimal", 1: "time_limit", 2: "infeasible", 3: "solver_error", 4: "solver_error"}.get(int(res.status), "solver_error")
    info = SolverInfo(scipyVersion=scipy.__version__, model="MILP", variables=n, binaries=nr, constraints=len(rows), status=status,
                      message=str(res.message), runtimeMs=round(ms, 2), objectiveValue=float(res.fun) if res.x is not None and status == "optimal" else None)
    if status != "optimal" or res.x is None:
        return Solution(status=status, message=str(res.message), x=[], y=[], u=supply, metrics={}, info=info, constraints=names)
    x = [max(0.0, float(v)) if v > EPS else 0.0 for v in res.x[:nk]]
    y = [round(float(v)) for v in res.x[nk:nk + nr]]
    u = max(0.0, float(res.x[n - 1]))
    mv = _metric_vectors(vars_, ctx)
    metrics: dict[str, Optional[float]] = {}
    for key, (vx, vy) in mv.items():
        if any(val is None for val in vx) or any(val is None for val in vy):
            metrics[key] = None
        else:
            active = [1.0 if sum(x[k] for k, v in enumerate(vars_) if v.link.candidateId == cid) > EPS else 0.0 for cid in links]
            metrics[key] = sum(a_ * b for a_, b in zip(vx, x)) + sum(a_ * b for a_, b in zip(vy, active))  # type: ignore[operator]
    return Solution(status=status, message=str(res.message), x=x, y=y, u=u, metrics=metrics, info=info, constraints=names)


def objective_vector(objective: str, vars_: list[Var], ctx: Context, weights: Optional[dict[str, float]] = None,
                     payoff: Optional[dict[str, dict[str, float]]] = None) -> tuple[list[float], list[float]]:
    mv = _metric_vectors(vars_, ctx)
    if objective == "min_cost":
        bx, by = mv["B"]
        return [-v for v in bx], [-v for v in by]  # type: ignore[operator]
    if objective == "max_co2_reduction":
        ex, ey = mv["E"]
        return [-v for v in ex], [0.0 for _ in ey]  # type: ignore[operator]
    if objective == "max_raw_material_saving":
        mx_, my = mv["M"]
        return [-v for v in mx_], [0.0 for _ in my]  # type: ignore[operator]
    assert weights is not None and payoff is not None
    cx = [0.0] * len(vars_)
    cy = [0.0] * len(mv["B"][1])
    for key, w in (("B", weights["cost"]), ("E", weights["co2"]), ("M", weights["material"])):
        rng = payoff[key]["ideal"] - payoff[key]["nadir"]
        if w <= 0 or rng <= 1e-9:
            continue
        vx, vy = mv[key]
        cx = [a - w * b / rng for a, b in zip(cx, vx)]  # type: ignore[operator]
        cy = [a - w * b / rng for a, b in zip(cy, vy)]  # type: ignore[operator]
    return cx, cy


# ═══════════════════════════ Result ═══════════════════════════


class AllocationOut(BaseModel):
    candidateId: str
    facilityId: str
    facilityName: str
    operator: Optional[str]
    kind: str
    routeId: str
    routeName: str
    status: str
    statusLabel: str
    tonnes: Q
    shareOfSupply: Optional[float]
    active: bool
    capacity: Q
    capacityUse: Optional[float]
    shipments: list[ShipmentPlan]
    location: Optional[dict[str, Any]]
    provinceName: Optional[str]
    flags: list[str]
    dataClass: str


class OptimizationResult(BaseModel):
    optimizationId: str
    generatedAt: str
    objective: str
    objectiveLabel: str
    status: str
    statusLabel: str
    capacityMode: str
    capacityModeLabel: str
    factorSet: str
    scenarioId: Optional[str]
    parameterFingerprint: str
    material: dict[str, Any]
    source: dict[str, Any]
    supply: Q
    allocations: list[AllocationOut]
    unallocated: Q
    notAdmitted: list[dict[str, Any]]
    solver: Optional[SolverInfo]
    constraintsApplied: list[str]
    impact: Optional[imp.ImpactResult]
    economics: Optional[eco.EconomicResult]
    indicators: dict[str, Q]
    payoff: Optional[dict[str, Any]] = None
    dataClass: str
    simulationShare: Optional[float]
    technicalSummary: dict[str, int]
    requiredData: list[str]
    limitations: list[str]
    disclaimer: str


def allocation_items(ctx: Context, pairs: list[tuple[Link, ModeAssessment, float]], active: dict[str, bool]) -> tuple[list[imp.AllocationItem], dict[str, list[ShipmentPlan]]]:
    """Group (link, mode, tonnes) into allocation items for the impact/economics engines."""
    by_link: dict[str, list[tuple[ModeAssessment, float]]] = {}
    lmap: dict[str, Link] = {}
    for ln, m, t in pairs:
        by_link.setdefault(ln.candidateId, []).append((m, t))
        lmap[ln.candidateId] = ln
    items: list[imp.AllocationItem] = []
    ships: dict[str, list[ShipmentPlan]] = {}
    for cid, lst in by_link.items():
        ln = lmap[cid]
        sp = [shipment(cid, m, t) for m, t in lst if t > EPS]
        ships[cid] = sp
        tonnes = sum(t for _, t in lst)
        cls = combine(ctx.supply.dataClass, ln.capacity.dataClass if ln.capacity.known else "UNKNOWN", *(["SIMULATED"] if ln.kind == "simulated_buyer" else []))
        tc = _sum_or_unknown([s.cost for s in sp], "TL/ay", "Taşıma maliyeti")
        te = _sum_or_unknown([s.co2e for s in sp], "t CO₂e/ay", "Taşıma emisyonu")
        items.append(imp.AllocationItem(candidateId=cid, facilityId=ln.facilityId, facilityName=ln.facilityName, operator=ln.operator, kind=ln.kind,
                                        routeId=ln.routeId, routeName=ln.routeName, materialId=ln.materialId, tonnes=q(tonnes, "t/ay", cls, "Tahsis"),
                                        active=active.get(cid, tonnes > EPS), sameSite=ln.logistics.sameSite, transportCost=tc, transportCo2e=te,
                                        mode=sp[0].mode if sp else None))
    return items, ships


def _sum_or_unknown(xs: list[Q], unit: str, note: str) -> Q:
    if not xs:
        return q(0.0, unit, "CALCULATED", note)
    if any(not x.known for x in xs):
        return unknown(unit, note + ": " + "; ".join(x.note or "" for x in xs if not x.known))
    return q(sum(x.value for x in xs), unit, combine(*[x.dataClass for x in xs]), note)  # type: ignore[misc]


def indicators(ctx: Context, items: list[imp.AllocationItem], ships: dict[str, list[ShipmentPlan]], ir: imp.ImpactResult, er: eco.EconomicResult) -> dict[str, Q]:
    tr_cost = _sum_or_unknown([s.cost for lst in ships.values() for s in lst], "TL/ay", "Lojistik maliyeti")
    return {
        "allocated": ir.totals["recovered"],
        "primarySaved": ir.totals["primarySaved"],
        "grossCo2e": ir.totals["grossCo2e"],
        "netCo2e": ir.totals["netCo2e"],
        "processingCo2e": ir.totals["processingCo2e"],
        "transportCo2e": ir.totals["transportCo2e"],
        "logisticsCost": tr_cost,
        "processingCost": er.totals["processingCost"],
        "setupCost": er.totals["setupCost"],
        "netBenefit": er.totals["netBenefit"],
        "water": ir.totals["water"],
    }


def _limitations(ctx: Context) -> list[str]:
    out = [
        "Gerçek tesislerin alım kapasitesi, alım şartnamesi ve ticari ilişkisi doğrulanmadı.",
        "Mesafeler: OSRM yapılandırılmadıysa karayolu mesafesi yalnızca kullanıcı girdisi veya açıkça etiketlenmiş tahmin (kuş uçuşu × sapma katsayısı) ile elde edilir.",
        "Model tek kaynaklı ve aylık ortalamadır; stok, mevsimsellik ve sözleşme süreleri modellenmedi.",
    ]
    if ctx.params.uses_scenario_factors:
        out.append(f"Katsayılar {ctx.params.scenario_id} simülasyon senaryosundandır: gerçek piyasa fiyatı veya doğrulanmış emisyon katsayısı değildir.")
    if ctx.req.allowRail:
        out.append("Demiryolu seçeneği bir simülasyon senaryosudur; tesislerin demiryolu bağlantısı doğrulanmadı.")
    return out


def _technical(allocs: list[AllocationOut]) -> dict[str, int]:
    out: dict[str, int] = {}
    for a in allocs:
        if (a.tonnes.value or 0) > EPS:
            out[a.status] = out.get(a.status, 0) + 1
    return out


def _base_result(ctx: Context, objective: str, status: str, **kw: Any) -> OptimizationResult:
    d = ctx.discover
    supply = ctx.supply
    return OptimizationResult(
        optimizationId=f"o-{uuid.uuid4().hex[:10]}", generatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        objective=objective, objectiveLabel=OBJECTIVE_LABEL[objective], status=status, statusLabel=STATUS_LABEL[status],
        capacityMode=ctx.req.capacityMode, capacityModeLabel=CAPACITY_MODE_LABEL[ctx.req.capacityMode], factorSet=ctx.params.factor_set,
        scenarioId=ctx.params.scenario_id, parameterFingerprint=ctx.params.fingerprint(), material=d.material, source=d.source, supply=supply,
        allocations=kw.pop("allocations", []), unallocated=kw.pop("unallocated", supply), notAdmitted=kw.pop("notAdmitted", []),
        solver=kw.pop("solver", None), constraintsApplied=kw.pop("constraintsApplied", []), impact=kw.pop("impact", None), economics=kw.pop("economics", None),
        indicators=kw.pop("indicators", {}), payoff=kw.pop("payoff", None), dataClass=kw.pop("dataClass", "UNKNOWN"), simulationShare=kw.pop("simulationShare", None),
        technicalSummary=kw.pop("technicalSummary", {}), requiredData=kw.pop("requiredData", []), limitations=_limitations(ctx) + kw.pop("extraLimitations", []),
        disclaimer=DISCLAIMER,
    )


def _not_admitted(ctx: Context, reasons: dict[str, list[str]]) -> list[dict[str, Any]]:
    lmap = {ln.candidateId: ln for ln in ctx.links}
    out = [{"candidateId": cid, "facilityName": lmap[cid].facilityName, "kind": lmap[cid].kind, "routeId": lmap[cid].routeId, "status": lmap[cid].status,
            "reasons": rs} for cid, rs in reasons.items()]
    return out + ctx.excluded


def _required(reasons: dict[str, list[str]], supply: Q) -> list[str]:
    req = [] if supply.known else ["Arz miktarı (t/ay): pasaportta yok — kullanıcı girdisi gerekli."]
    for rs in reasons.values():
        for r in rs:
            if r not in req:
                req.append(r)
    return req[:20]


def _payoff(ctx: Context, vars_: list[Var], supply: float, recovery: Optional[float], tl: float) -> tuple[Optional[dict[str, Any]], Optional[Solution]]:
    sols = {}
    for obj in ("min_cost", "max_co2_reduction", "max_raw_material_saving"):
        s = solve(vars_, ctx, objective_vector(obj, vars_, ctx), supply=supply, recovery=recovery, time_limit=tl)
        if s.status != "optimal":
            return None, s
        sols[obj] = s
    key_of = {"min_cost": "B", "max_co2_reduction": "E", "max_raw_material_saving": "M"}
    table: dict[str, Any] = {"rows": {}, "B": {}, "E": {}, "M": {}}
    for obj, s in sols.items():
        table["rows"][obj] = s.metrics
    for obj, k in key_of.items():
        vals = [s.metrics[k] for s in sols.values()]
        # Nadir: the worst value in the payoff table or the "no allocation" reference (0), whichever is lower. Without the
        # reference, identical single-objective optima would give a zero range and an empty (all-unallocated) solution.
        table[k] = {"ideal": sols[obj].metrics[k], "nadir": min(vals + [0.0])}  # type: ignore[type-var,operator]
    table["note"] = ("Payoff tablosu: her satır tek hedefli optimumda üç göstergenin aldığı değerdir. Dengeli çözüm, her göstergeyi "
                     "(değer − en kötü) / (en iyi − en kötü) ile 0–1 aralığına normalize edip ağırlıklı toplamı en büyütür. En kötü değer, "
                     "payoff tablosundaki en düşük değer ile 'hiç tahsis yapmama' referansının (0) küçüğüdür.")
    return table, None


def optimize(req: OptimizeRequest, *, ctx: Optional[Context] = None, link_filter: Optional[set[str]] = None, **kw: Any) -> OptimizationResult:
    ctx = ctx or build_context(req, **kw)
    objective = req.objective
    if not ctx.supply.known:
        return _base_result(ctx, objective, "undetermined", requiredData=_required({}, ctx.supply),
                            notAdmitted=_not_admitted(ctx, {ln.candidateId: ln.reasons for ln in ctx.links if ln.reasons}))
    vars_, reasons = admissible_vars(ctx, objective)
    if ctx.req.candidateIds:
        chosen = set(ctx.req.candidateIds)
        for v in vars_:
            if v.link.candidateId not in chosen:
                reasons.setdefault(v.link.candidateId, ["Seçilen döngünün dışında (kullanıcı tahsisi seçilen adaylarla sınırladı)."])
        vars_ = [v for v in vars_ if v.link.candidateId in chosen]
    if link_filter is not None:
        for v in vars_:
            if v.link.candidateId not in link_filter:
                reasons.setdefault(v.link.candidateId, ["Karşılaştırmada ortak veri varsayımlarını sağlamıyor (diğer hedeflerin gerektirdiği bir değer bilinmiyor)."])
        vars_ = [v for v in vars_ if v.link.candidateId in link_filter]
    supply = float(ctx.supply.value)  # type: ignore[arg-type]
    if not vars_:
        return _base_result(ctx, objective, "no_admissible_links", notAdmitted=_not_admitted(ctx, reasons), requiredData=_required(reasons, ctx.supply),
                            dataClass=ctx.supply.dataClass, unallocated=q(supply, "t/ay", ctx.supply.dataClass, "Tahsis edilmeyen"))
    payoff = None
    if objective == "balanced":
        payoff, failed = _payoff(ctx, vars_, supply, req.recoveryTarget, req.timeLimitSeconds)
        if failed is not None:
            return _base_result(ctx, objective, failed.status, solver=failed.info, constraintsApplied=failed.constraints,
                                notAdmitted=_not_admitted(ctx, reasons), requiredData=_required(reasons, ctx.supply))
        vec = objective_vector("balanced", vars_, ctx, req.balancedWeights.normalized(), payoff)
        payoff["weights"] = req.balancedWeights.normalized()
    else:
        vec = objective_vector(objective, vars_, ctx)
    sol = solve(vars_, ctx, vec, supply=supply, recovery=req.recoveryTarget, time_limit=req.timeLimitSeconds)
    if sol.status != "optimal":
        return _base_result(ctx, objective, sol.status, solver=sol.info, constraintsApplied=sol.constraints, notAdmitted=_not_admitted(ctx, reasons),
                            requiredData=_required(reasons, ctx.supply),
                            extraLimitations=["Çözücü optimum bir çözüm döndürmediği için tahsis gösterilmez (sahte veya kısmi sonuç üretilmez)."])
    return build_result(ctx, objective, vars_, sol, reasons, payoff)


def build_result(ctx: Context, objective: str, vars_: list[Var], sol: Solution, reasons: dict[str, list[str]], payoff: Optional[dict[str, Any]]) -> OptimizationResult:
    links = list(dict.fromkeys(v.link.candidateId for v in vars_))
    active = {cid: sum(sol.x[k] for k, v in enumerate(vars_) if v.link.candidateId == cid) > EPS for cid in links}
    pairs = [(v.link, v.mode, sol.x[k]) for k, v in enumerate(vars_)]
    items, ships = allocation_items(ctx, pairs, active)
    supply = float(ctx.supply.value)  # type: ignore[arg-type]
    ir = imp.calculate(items, ctx.params)
    er = eco.calculate(items, ctx.params, ctx.discover.source)
    allocs: list[AllocationOut] = []
    lmap = {v.link.candidateId: v.link for v in vars_}
    var_classes = {cid: [c for v in vars_ if v.link.candidateId == cid for c in v.classes] for cid in links}
    for it in items:
        ln = lmap[it.candidateId]
        t = it.tonnes.value or 0.0
        cls = weakest([it.tonnes.dataClass] + var_classes[it.candidateId] + [s.dataClass for s in ships[it.candidateId] if s.dataClass != "UNKNOWN"])
        allocs.append(AllocationOut(
            candidateId=it.candidateId, facilityId=ln.facilityId, facilityName=ln.facilityName, operator=ln.operator, kind=ln.kind, routeId=ln.routeId,
            routeName=ln.routeName, status=ln.status, statusLabel=ln.statusLabel, tonnes=q(round(t, 3), "t/ay", it.tonnes.dataClass, "Tahsis"),
            shareOfSupply=round(t / supply, 4) if supply > 0 else None, active=active[it.candidateId], capacity=ln.capacity,
            capacityUse=round(t / ln.capacity.value, 4) if ln.capacity.known and ln.capacity.value else None,  # type: ignore[operator]
            shipments=ships[it.candidateId], location=ln.cand["facility"].get("location"), provinceName=ln.cand["facility"].get("provinceName"),
            flags=ln.cand.get("flags", []), dataClass=cls))
    allocs.sort(key=lambda a: -(a.tonnes.value or 0))
    used = [a for a in allocs if (a.tonnes.value or 0) > EPS]
    total = sum(a.tonnes.value or 0 for a in used)
    sim = sum(a.tonnes.value or 0 for a in used if a.dataClass in ("SIMULATED", "ASSUMED"))
    classes = [a.dataClass for a in used] + [ctx.supply.dataClass]
    ind = indicators(ctx, items, ships, ir, er)
    return _base_result(
        ctx, objective, "optimal", allocations=allocs, unallocated=q(round(sol.u, 3), "t/ay", ctx.supply.dataClass, "Tahsis edilmeyen (stok / bertaraf)"),
        notAdmitted=_not_admitted(ctx, reasons), solver=sol.info, constraintsApplied=sol.constraints, impact=ir, economics=er, indicators=ind, payoff=payoff,
        dataClass=weakest(classes), simulationShare=round(sim / total, 4) if total > EPS else None, technicalSummary=_technical(allocs),
        requiredData=_required(reasons, ctx.supply),
    )


def evaluate_allocations(ctx: Context, allocations: list[Any]) -> tuple[list[imp.AllocationItem], dict[str, list[ShipmentPlan]], list[str]]:
    """User-given allocations (impact / economics endpoints): validated against the technical gate and capacity."""
    lmap = {ln.candidateId: ln for ln in ctx.links}
    excluded = {e["candidateId"] for e in ctx.excluded}
    warnings: list[str] = []
    pairs = []
    seen: set[str] = set()
    for a in allocations:
        if a.candidateId in excluded:
            raise ValueError(f"'{a.candidateId}' Faz 04 eşleştirmesinde elendi; bu adaya tahsis değerlendirilemez.")
        ln = lmap.get(a.candidateId)
        if ln is None:
            raise KeyError(a.candidateId)
        if a.candidateId in seen:
            raise ValueError(f"'{a.candidateId}' birden fazla kez verildi; her ton yalnızca bir kez tahsis edilir.")
        seen.add(a.candidateId)
        if ln.status == "insufficient_data":
            raise ValueError(f"'{ln.facilityName}' için kritik veriler eksik (yetersiz bilgi); tahsis değerlendirilemez.")
        modes = [m for m in ln.logistics.modes if m.applicable]
        m = next((x for x in modes if x.mode == a.mode), None) if a.mode else (best_mode(ln.logistics) or (modes[0] if modes else None))
        if m is None:
            raise ValueError(f"'{a.candidateId}' için '{a.mode or 'uygun'}' taşıma modu kullanılamaz.")
        if ln.capacity.known and a.tonnes > (ln.capacity.value or 0) + EPS:
            warnings.append(f"{ln.facilityName}: girilen {a.tonnes:g} t/ay, {ln.capacity.value:g} t/ay kapasiteyi ({ln.capacity.dataClass}) aşıyor.")
        if not ln.capacity.known:
            warnings.append(f"{ln.facilityName}: kapasite bu modda bilinmiyor ({ln.capacityReason or 'veri yok'}); tahsis yalnızca 'ne olur' hesabıdır.")
        pairs.append((ln, m, float(a.tonnes)))
    total = sum(t for _, _, t in pairs)
    if ctx.supply.known and total > (ctx.supply.value or 0) + EPS:
        raise ValueError(f"Toplam tahsis ({total:g} t/ay) arz miktarını ({ctx.supply.value:g} t/ay) aşıyor; kütle korunumu ihlali.")
    items, ships = allocation_items(ctx, pairs, {ln.candidateId: t > EPS for ln, _, t in pairs})
    return items, ships, warnings
