"""Phase 05 — Circular Resource Optimization & Impact Intelligence.

Engine-logic tests use the synthetic dataset fixtures/circular-synthetic.json (injected; never merged with the real
inventory) and USER_PROVIDED parameters so that expected values can be computed by hand. Tests marked "real data"
check the behaviour on the real knowledge base, where capacities, prices and emission factors are unknown.
"""

import copy
import json
import math
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from dongu_api import app as app_module  # noqa: E402
from dongu_api.circular import comparison, economics, impact, loop_discovery, optimizer, params, service  # noqa: E402
from dongu_api.circular.loop_discovery import FEdge, canonical, classify, find_cycles  # noqa: E402
from dongu_api.circular.schemas import (  # noqa: E402
    EconomicsRequest,
    ImpactRequest,
    LogisticsRequest,
    LoopDiscoverRequest,
    LoopsCompareRequest,
    OptimizeRequest,
)
from dongu_api.kb import load  # noqa: E402

client = TestClient(app_module.app)
SYN = json.loads((Path(__file__).parent / "fixtures" / "circular-synthetic.json").read_text(encoding="utf-8"))
FACS = [SYN["source"], *SYN["facilities"]]
KB = load()
DEMO = KB.demo["passports"]

A, B, C, U = "syn-a:bfs-cement", "syn-b:bfs-cement", "syn-c:bfs-cement", "syn-u:bfs-cement"


def passport(mid="bfs", qty=1000, prov="SIMULATED"):
    p = DEMO[mid]
    out = {"materialId": mid, "label": p["label"], "origin": "demo", "measurements": p["measurements"]}
    if qty is not None:
        out["quantity"] = {"value": qty, "unit": "t/ay", "provenance": prov}
    return out


def syn_params(**route):
    r = {"substitutionRatio": 1, "recoveryYield": 1, "primaryEmissionKgCo2ePerTonne": 800, "processingEnergyKwhPerTonne": 10,
         "primaryPricePerTonne": 500, "processingCostPerTonne": 100, "setupCostPerMonth": 0, "minBatchTonnesPerMonth": 0}
    r.update(route)
    return {"supplyTonnesPerMonth": 1000, "routes": {"bfs-cement": r}, "gridKgCo2ePerKwh": 0.5, "disposalCostPerTonne": 50,
            "transport": {"road_hgv": {"payloadTonnes": 25, "costPerTonneKm": 2, "kgCo2ePerTonneKm": 0.1}},
            "distanceKm": {A: 10, B: 50}}


def syn(cls=OptimizeRequest, parameters=None, mode="strict_verified", **extra):
    body = {"passport": passport(qty=None), "options": {"source": {"facilityId": "syn-src"}, "includeSimulated": False},
            "capacityMode": mode, "parameters": parameters if parameters is not None else syn_params(), **extra}
    return cls.model_validate(body)


def run(req):
    return optimizer.optimize(req, facilities=FACS, buyers=[])


def tonnes(res, cid):
    return next((a.tonnes.value for a in res.allocations if a.candidateId == cid), 0.0)


def real(cls=OptimizeRequest, mid="bfs", mode="scenario_simulation", **extra):
    return cls.model_validate({"passport": passport(mid), "capacityMode": mode, **extra})


# ═══════════════════════════ Part 3 — MILP allocation ═══════════════════════════


def test_milp_min_cost_hand_computed():
    r = run(syn(objective="min_cost"))
    assert r.status == "optimal" and r.solver.interface == "scipy.optimize.milp" and r.solver.name == "HiGHS"
    # Net benefit per tonne: A = 500 + 50 − 100 − 10·2 = 430, B = 500 + 50 − 100 − 50·2 = 350 → both filled to capacity.
    assert tonnes(r, A) == pytest.approx(300) and tonnes(r, B) == pytest.approx(500)
    assert r.unallocated.value == pytest.approx(200)
    assert r.indicators["netBenefit"].value == pytest.approx(300 * 430 + 500 * 350)
    # Net CO₂e per tonne: 800 − 10·0.5 − d·0.1 → A 794, B 790 kg.
    assert r.indicators["netCo2e"].value == pytest.approx((300 * 794 + 500 * 790) / 1000)
    assert r.indicators["primarySaved"].value == pytest.approx(800)


def test_mass_balance_holds_for_every_objective():
    for obj in ("min_cost", "max_co2_reduction", "max_raw_material_saving", "balanced"):
        r = run(syn(objective=obj))
        assert r.status == "optimal"
        assert sum(a.tonnes.value for a in r.allocations) + r.unallocated.value == pytest.approx(1000), obj


def test_capacity_constraint_never_exceeded():
    p = syn_params()
    p["supplyTonnesPerMonth"] = 5000
    r = run(syn(objective="max_raw_material_saving", parameters=p))
    for a in r.allocations:
        assert a.tonnes.value <= a.capacity.value + 1e-6
    assert any("Kapasite" in c for c in r.constraintsApplied)


def test_minimum_economic_batch_closes_small_line():
    r = run(syn(objective="min_cost", parameters=syn_params(minBatchTonnesPerMonth=400)))
    # A's capacity (300) is below the minimum batch (400): its line cannot be opened.
    assert tonnes(r, A) == 0 and tonnes(r, B) == pytest.approx(500)
    assert any("Minimum ekonomik parti" in c for c in r.constraintsApplied)


def test_setup_cost_binary_decision():
    # A line earns 129 000 (A) / 175 000 (B) TL per month; a setup cost of 200 000 makes opening either line a loss.
    r = run(syn(objective="min_cost", parameters=syn_params(setupCostPerMonth=200_000)))
    assert r.status == "optimal" and sum(a.tonnes.value for a in r.allocations) == 0 and r.unallocated.value == pytest.approx(1000)
    assert r.solver.binaries >= 2


def test_strict_mode_never_allocates_to_unverified_capacity():
    r = run(syn(objective="max_raw_material_saving"))
    assert tonnes(r, U) == 0
    reason = next(n for n in r.notAdmitted if n["candidateId"] == U)["reasons"][0]
    assert "doğrulanmadı" in reason


def test_real_data_strict_mode_no_allocation():
    r = optimizer.optimize(real(mode="strict_verified", objective="balanced"))
    assert r.status == "no_admissible_links" and r.allocations == [] and r.impact is None
    assert r.unallocated.value == pytest.approx(1000)
    assert any("kapasite" in x.lower() for x in r.requiredData)


def test_user_override_capacity_is_labelled_user_provided():
    p = syn_params()
    p["capacity"] = {U: 150}
    p["distanceKm"][U] = 22
    r = run(syn(objective="min_cost", parameters=p, mode="user_override"))
    a = next(a for a in r.allocations if a.candidateId == U)
    assert a.capacity.dataClass == "USER_PROVIDED" and a.tonnes.value == pytest.approx(150)


def test_scenario_capacity_on_real_facility_is_simulated():
    r = optimizer.optimize(real(objective="min_cost"))
    assert r.status == "optimal" and r.dataClass == "SIMULATED" and r.simulationShare == 1.0
    for a in r.allocations:
        assert a.capacity.dataClass == "SIMULATED" and "gerçek kapasitesi değildir" in a.capacity.note


def test_insufficient_data_candidate_gets_no_allocation():
    # Literature SMS sample without metallic Fe: every metal-recovery candidate is "insufficient data".
    body = {"passport": {"materialId": "sms", "sampleId": "lit-sms-diazpiloneta2022-0-20", "origin": "literature-sample",
                         "quantity": {"value": 500, "unit": "t/ay", "provenance": "USER_PROVIDED"}},
            "capacityMode": "scenario_simulation", "objective": "max_raw_material_saving"}
    r = optimizer.optimize(OptimizeRequest.model_validate(body))
    alloc_ids = {a.candidateId for a in r.allocations if a.tonnes.value}
    for n in r.notAdmitted:
        if n["status"] == "insufficient_data":
            assert n["candidateId"] not in alloc_ids and "Kritik veriler eksik" in n["reasons"][0]
    assert any(n["status"] == "insufficient_data" for n in r.notAdmitted)


def test_unknown_supply_is_undetermined_not_zero():
    p = syn_params()
    p.pop("supplyTonnesPerMonth")
    r = run(syn(objective="min_cost", parameters=p))
    assert r.status == "undetermined" and r.supply.value is None and r.allocations == []
    assert any("Arz" in x for x in r.requiredData)


def test_infeasible_returns_no_fake_result():
    r = run(syn(objective="min_cost", recoveryTarget=1.0, parameters=syn_params()))
    # Total admissible capacity (A 300 + B 500) < 1000 t: the recovery target cannot be met.
    assert r.status == "infeasible" and r.allocations == [] and r.impact is None and r.economics is None
    assert r.solver is not None and r.solver.objectiveValue is None


def test_unknown_factors_never_zero_filled():
    p = syn_params()
    del p["routes"]["bfs-cement"]["primaryEmissionKgCo2ePerTonne"]
    r = run(syn(objective="max_co2_reduction", parameters=p))
    assert r.status == "no_admissible_links"
    assert all("Birincil üretim emisyonu" in n["reasons"][0] for n in r.notAdmitted if n["candidateId"] in (A, B))
    # The same data still supports the material objective, but the CO₂e indicators stay unknown.
    m = run(syn(objective="max_raw_material_saving", parameters=p))
    assert m.status == "optimal" and m.indicators["grossCo2e"].value is None and m.indicators["netCo2e"].value is None


def test_balanced_uses_payoff_normalisation():
    r = optimizer.optimize(real(mid="mill-scale", objective="balanced"))
    assert r.status == "optimal" and r.payoff is not None
    for k in ("B", "E", "M"):
        assert r.payoff[k]["ideal"] >= r.payoff[k]["nadir"]
    assert abs(sum(r.payoff["weights"].values()) - 1) < 1e-9


def test_solver_is_deterministic():
    a, b = run(syn(objective="balanced")), run(syn(objective="balanced"))
    assert [(x.candidateId, x.tonnes.value) for x in a.allocations] == [(x.candidateId, x.tonnes.value) for x in b.allocations]


# ═══════════════════════════ Part 4 — Logistics ═══════════════════════════


def test_logistics_cost_trips_and_tkm():
    req = syn(LogisticsRequest, allocations=[{"candidateId": A, "tonnes": 300}])
    res = service.logistics_plan(req, facilities=FACS, buyers=[])
    link = res.links[0]
    s = next(x for x in link.shipments if x.mode == "road_hgv")
    assert s.trips == 12 and s.tonneKm.value == pytest.approx(3000)
    assert s.cost.value == pytest.approx(6000) and s.co2e.value == pytest.approx(0.3)
    assert link.recommendedMode == "road_hgv"


def test_fleet_capacity_constraint_in_allocation():
    p = syn_params()
    p["transport"]["road_hgv"]["maxTripsPerMonth"] = 10
    r = run(syn(objective="min_cost", parameters=p))
    assert sum(a.tonnes.value for a in r.allocations) == pytest.approx(250)
    assert tonnes(r, A) == pytest.approx(250)  # the more profitable link gets the limited fleet
    assert any("Taşıma kapasitesi" in c for c in r.constraintsApplied)


def test_unknown_distance_is_not_invented():
    req = syn(LogisticsRequest)
    res = service.logistics_plan(req, facilities=FACS, buyers=[])
    c = next(x for x in res.links if x.candidateId == C)
    road = next(m for m in c.modes if m.mode == "road_hgv")
    assert road.distance.value is None and road.distance.dataClass == "UNKNOWN" and road.costPerTonne.value is None
    assert c.recommendedMode is None and not c.feasible
    # …and the link is not used by cost objectives (unknown cost is not "cheap").
    r = run(syn(objective="min_cost"))
    assert tonnes(r, C) == 0 and "mesafe" in next(n for n in r.notAdmitted if n["candidateId"] == C)["reasons"][0].lower()


def test_great_circle_with_detour_is_assumed_not_road():
    p = syn_params()
    p.pop("distanceKm")
    p["detourFactor"] = 1.3
    res = service.logistics_plan(syn(LogisticsRequest, parameters=p), facilities=FACS, buyers=[])
    road = next(m for m in next(x for x in res.links if x.candidateId == A).modes if m.mode == "road_hgv")
    assert road.distanceBasis == "great_circle_x_detour" and "TAHMİNİ" in road.distanceNote
    assert road.distance.dataClass == "USER_PROVIDED"  # class of the detour factor; never CALCULATED road distance
    gc = next(x for x in res.links if x.candidateId == A).greatCircleKm
    assert road.distance.value == pytest.approx(gc * 1.3)


def test_unknown_vehicle_capacity_no_trips():
    p = syn_params()
    del p["transport"]["road_hgv"]["payloadTonnes"]
    res = service.logistics_plan(syn(LogisticsRequest, parameters=p, allocations=[{"candidateId": A, "tonnes": 100}]), facilities=FACS, buyers=[])
    s = next(x for x in res.links[0].shipments if x.mode == "road_hgv")
    assert s.trips is None and "bilinmediği" in s.tripsNote


def test_rail_only_as_labelled_simulation():
    res = service.logistics_plan(real(LogisticsRequest), facilities=None)
    for link in res.links:
        rail = next(m for m in link.modes if m.mode == "rail")
        assert not rail.applicable and rail.scenarioOnly
    res2 = service.logistics_plan(real(LogisticsRequest, allowRail=True))
    rails = [m for lk in res2.links for m in lk.modes if m.mode == "rail" and m.applicable]
    assert rails and all(m.distance.dataClass == "SIMULATED" and m.costPerTonne.dataClass == "SIMULATED" for m in rails)


# ═══════════════════════════ Part 5 — Impact & economics ═══════════════════════════


def test_gross_and_net_co2e():
    res = service.impact_calculate(syn(ImpactRequest, allocations=[{"candidateId": A, "tonnes": 300}]), facilities=FACS, buyers=[])
    t = res["impact"]["totals"]
    assert t["grossCo2e"]["value"] == pytest.approx(240)  # 300 · 1 · 1 · 800 / 1000
    assert t["processingCo2e"]["value"] == pytest.approx(1.5)  # 300 · 10 kWh · 0.5 / 1000
    assert t["transportCo2e"]["value"] == pytest.approx(0.3)  # 300 · 10 km · 0.1 / 1000
    assert t["netCo2e"]["value"] == pytest.approx(238.2)
    assert t["water"]["value"] is None and t["water"]["dataClass"] == "UNKNOWN"


def test_raw_material_substitution_with_yield():
    p = syn_params(recoveryYield=0.9, substitutionRatio=0.8)
    res = service.impact_calculate(syn(ImpactRequest, parameters=p, allocations=[{"candidateId": A, "tonnes": 100}]), facilities=FACS, buyers=[])
    assert res["impact"]["totals"]["primarySaved"]["value"] == pytest.approx(72)
    assert res["impact"]["totals"]["secondaryProduct"]["value"] == pytest.approx(90)


def test_economic_benefit_and_company_split_no_double_counting():
    p = syn_params()
    p["costBearer"] = {"processing": "producer", "transport": "buyer", "setup": "buyer", "transferPricePerTonne": 20}
    res = service.economics_calculate(syn(EconomicsRequest, parameters=p, allocations=[{"candidateId": A, "tonnes": 300}]), facilities=FACS, buyers=[])
    e = res["economics"]
    assert e["totals"]["netBenefit"]["value"] == pytest.approx(150_000 + 15_000 - 30_000 - 6_000)
    per = {c["role"]: c["benefit"]["value"] for c in e["perCompany"]}
    assert per["producer"] == pytest.approx(15_000 - 30_000 + 6_000)
    assert per["buyer"] == pytest.approx(150_000 - 6_000 - 6_000)
    assert e["doubleCountingCheck"]["consistent"] and sum(per.values()) == pytest.approx(e["totals"]["netBenefit"]["value"])


def test_company_split_requires_cost_bearer():
    res = service.economics_calculate(syn(EconomicsRequest, allocations=[{"candidateId": A, "tonnes": 300}]), facilities=FACS, buyers=[])
    assert res["economics"]["perCompany"] is None and res["economics"]["perCompanyStatus"] == "needs_cost_bearer"


def test_same_company_single_row():
    r = optimizer.optimize(real(mid="mill-scale", objective="min_cost"))
    per = r.economics.perCompany
    assert per is not None and len(per) == 1 and per[0].role == "producer_and_buyer"
    assert r.economics.doubleCountingCheck["consistent"]


def test_unknown_price_is_not_zero():
    p = syn_params()
    del p["routes"]["bfs-cement"]["primaryPricePerTonne"]
    res = service.economics_calculate(syn(EconomicsRequest, parameters=p, allocations=[{"candidateId": A, "tonnes": 300}]), facilities=FACS, buyers=[])
    t = res["economics"]["totals"]
    assert t["avoidedPurchase"]["value"] is None and t["netBenefit"]["value"] is None


def test_allocation_validation():
    with pytest.raises(ValueError, match="kütle korunumu"):
        service.impact_calculate(syn(ImpactRequest, allocations=[{"candidateId": A, "tonnes": 900}, {"candidateId": B, "tonnes": 200}]), facilities=FACS, buyers=[])
    with pytest.raises(ValueError, match="birden fazla"):
        service.impact_calculate(syn(ImpactRequest, allocations=[{"candidateId": A, "tonnes": 1}, {"candidateId": A, "tonnes": 1}]), facilities=FACS, buyers=[])
    with pytest.raises(ValueError, match="elendi"):
        service.impact_calculate(syn(ImpactRequest, allocations=[{"candidateId": "syn-closed:bfs-cement", "tonnes": 1}]), facilities=FACS, buyers=[])


# ═══════════════════════════ Scenario comparison ═══════════════════════════


def test_compare_same_assumptions_and_no_single_winner():
    c = comparison.compare(real(LoopsCompareRequest, mid="mill-scale"))
    assert c.status == "compared" and len(c.alternatives) == 4
    fps = {a.result.parameterFingerprint for a in c.alternatives}
    assert len(fps) == 1 and c.sameAssumptions["parameterFingerprint"] in fps
    assert {a.result.supply.value for a in c.alternatives} == {1000.0}
    assert c.recommendation["single"] is None and c.recommendation["distinctAllocations"] >= 2
    mat = next(a for a in c.alternatives if a.objective == "max_raw_material_saving")
    cost = next(a for a in c.alternatives if a.objective == "min_cost")
    assert mat.result.indicators["primarySaved"].value > cost.result.indicators["primarySaved"].value
    assert cost.result.indicators["netBenefit"].value > mat.result.indicators["netBenefit"].value
    assert "Birincil hammadde tasarrufu" in mat.leads and mat.tradeOffs


def test_compare_uses_common_link_set():
    # C has no distance: it may serve the material objective alone, but not a comparison that includes cost/CO₂e.
    c = comparison.compare(syn(LoopsCompareRequest), facilities=FACS, buyers=[])
    assert C not in c.sameAssumptions["linkSet"] and {A, B} <= set(c.sameAssumptions["linkSet"])
    for a in c.alternatives:
        assert all(x.candidateId != C for x in a.result.allocations)


# ═══════════════════════════ Part 2 — loop discovery ═══════════════════════════


def _e(i, s, d, kind="treatment"):
    return FEdge(id=i, src=s, dst=d, kind=kind, carrier="", process="", input="", output="", materials=["bfs"], routeIds=[], evidence="ESTABLISHED",
                 atFacility="NOT_VERIFIED", sources=[], sceneEdgeId=None)


def test_cycle_enumeration_bounds_and_dedupe():
    edges = [_e("ab", "a", "b"), _e("bc", "b", "c"), _e("ca", "c", "a"), _e("ba", "b", "a"), _e("cd", "c", "d"), _e("da", "d", "a"),
             _e("de", "d", "e"), _e("ef", "e", "f"), _e("fg", "f", "g"), _e("gh", "g", "h"), _e("ha", "h", "a")]
    nodes = list("abcdefgh")
    cyc = {canonical([e.id for e in c]) for c in find_cycles(nodes, edges, 2, 6)}
    # a-b-a (2), a-b-c-a (3), a-b-c-d-a (4); a-b-c-d-e-f-g-h-a has length 8 > 6.
    assert cyc == {canonical(["ab", "ba"]), canonical(["ab", "bc", "ca"]), canonical(["ab", "bc", "cd", "da"])}
    assert {canonical([e.id for e in c]) for c in find_cycles(nodes, edges, 3, 6)} == cyc - {canonical(["ab", "ba"])}
    assert len(find_cycles(nodes, edges, 2, 6)) == 3  # each cycle once (canonical start), no rotations


def test_canonical_rotation():
    assert canonical(["c", "a", "b"]) == canonical(["a", "b", "c"]) == ("a", "b", "c")


def test_classification_production_loop_vs_graph_cycle():
    assert classify("cycle", 0, ["eligible"], "ESTABLISHED", False) == "verified_production_loop"
    assert classify("cycle", 2, ["conditional"], "CONDITIONAL", False) == "candidate_loop"
    assert classify("cycle", 0, ["eligible"], "UNVERIFIED", False) == "graph_cycle_unverified"
    assert classify("cycle", 1, ["insufficient_data"], "ESTABLISHED", False) == "graph_cycle_unverified"
    assert classify("cycle", 0, ["eligible"], "ESTABLISHED", True) == "graph_cycle_unverified"
    assert classify("chain", 0, ["eligible"], "ESTABLISHED", False) == "open_chain"


def test_real_data_loops():
    ms = loop_discovery.discover_loops(LoopDiscoverRequest.model_validate({"passport": passport("mill-scale")}))
    cyc = [lp for lp in ms.loops if lp.kind == "cycle"]
    assert len(cyc) == 1 and cyc[0].loopClass == "candidate_loop" and cyc[0].length == 5 and not cyc[0].multiCompany
    assert ms.counts["verified_production_loop"] == 0 and ms.counts["multiCompanyCycles"] == 0 and ms.completionHints
    assert any(lp.kind == "chain" and lp.multiCompany for lp in ms.loops)  # tufal → İsdemir is an inter-company open chain
    sms = loop_discovery.discover_loops(LoopDiscoverRequest.model_validate({"passport": passport("sms")}))
    assert any(p["edgeId"] == "x-sms-pcc" and p["reason"] == "NOT_RECOMMENDED" for p in sms.pruned)
    assert all("x-sms-pcc" not in [s.edgeId for s in lp.steps] for lp in sms.loops)
    bfs = loop_discovery.discover_loops(LoopDiscoverRequest.model_validate({"passport": passport("bfs")}))
    assert all(lp.loopClass == "open_chain" for lp in bfs.loops)
    for lp in bfs.loops + sms.loops + ms.loops:
        assert set(lp.sceneEdgeIds) <= {e.id for e in KB.edges}
        assert len({x.loopId for x in bfs.loops}) == len(bfs.loops)


def test_loop_steps_carry_scene_ends_and_flow_status():
    kb_edges = {e.id: e for e in KB.edges}
    for mid in ("bfs", "sms", "mill-scale"):
        for lp in loop_discovery.discover_loops(LoopDiscoverRequest.model_validate({"passport": passport(mid)})).loops:
            for s in lp.steps:
                if s.sceneEdgeId:  # scene ends come only from the scene edge the step maps to
                    ge = kb_edges[s.sceneEdgeId]
                    assert (s.sceneFromNodeId, s.sceneToNodeId) == (ge.source_node, ge.target_node)
                else:
                    assert s.sceneFromNodeId is None and s.sceneToNodeId is None
                if s.simulated or any(n.id == s.toId and n.category == "SIMULATED" for n in lp.nodes):
                    assert s.flowStatus == "simulated"
                elif s.technicalStatus == "insufficient_data":
                    assert s.flowStatus == "blocked"
                else:
                    assert s.flowStatus == ("active" if s.verified else "candidate")
    sms = loop_discovery.discover_loops(LoopDiscoverRequest.model_validate({"passport": passport("sms")}))
    assert any(s.flowStatus == "simulated" for lp in sms.loops for s in lp.steps)


def test_optimisation_restricted_to_selected_loop():
    full = run(syn(objective="min_cost"))
    assert tonnes(full, A) > 0 and tonnes(full, B) > 0
    r = run(syn(objective="min_cost", candidateIds=[B]))
    assert r.status == "optimal" and tonnes(r, A) == 0 and tonnes(r, B) == pytest.approx(500)
    assert r.unallocated.value == pytest.approx(500)
    assert any(n["candidateId"] == A and "Seçilen döngünün dışında" in n["reasons"][0] for n in r.notAdmitted)
    c = comparison.compare(syn(LoopsCompareRequest, candidateIds=[B]), facilities=FACS, buyers=[])
    assert all(tonnes(a.result, A) == 0 for a in c.alternatives if a.status == "optimal")
    with pytest.raises(ValueError):
        run(syn(objective="min_cost", candidateIds=["nowhere:bfs-cement"]))


def test_logistics_totals_unknown_not_zero_when_supply_unknown():
    body = {"passport": passport(qty=None), "capacityMode": "scenario_simulation"}
    r = client.post("/api/v1/logistics/optimize", json=body).json()
    assert r["supply"]["value"] is None
    for k in ("cost", "co2e", "tonneKm"):
        assert r["totals"][k]["value"] is None and r["totals"][k]["dataClass"] == "UNKNOWN"
    assert all(ln["shipments"] == [] for ln in r["links"])


def test_loop_sources_are_literature_not_measurements():
    ms = loop_discovery.discover_loops(LoopDiscoverRequest.model_validate({"passport": passport("mill-scale")}))
    srcs = {s["sourceId"] for lp in ms.loops for s in lp.sources}
    assert srcs and srcs <= {s.id for s in KB.sources}


# ═══════════════════════════ Data honesty ═══════════════════════════


def test_verified_factor_set_ignores_scenario_values():
    ps = params.ParameterSet(params.ParameterOverrides(), "verified", "user_override")
    assert ps.route("bfs-cement", "primaryEmissionKgCo2ePerTonne").dataClass == "UNKNOWN"
    assert ps.transport("road_hgv", "costPerTonneKm").value is None
    sc = params.ParameterSet(params.ParameterOverrides(), "scenario", "scenario_simulation")
    q = sc.route("bfs-cement", "primaryEmissionKgCo2ePerTonne")
    assert q.dataClass == "SIMULATED" and "gerçek veri değil" in q.note
    assert sc.route("bfs-cement", "waterSavingM3PerTonne").value is None  # no water factor even in the scenario


def test_catalog_has_no_unsourced_values():
    cat = params.catalog()

    def walk(x, path=""):
        if isinstance(x, dict):
            if "value" in x and x.get("value") is not None:
                assert x.get("sourceIds"), path
            for k, v in x.items():
                if k in ("dataClasses", "note", "label", "primaryMaterial", "secondaryProduct", "description", "recoveryYieldNote", "verifiedConnection"):
                    continue
                walk(v, f"{path}.{k}")
        elif isinstance(x, (int, float)) and not isinstance(x, bool):
            raise AssertionError(f"Kaynaksız sayısal değer: {path}={x}")

    walk({k: v for k, v in cat.items() if k not in ("id", "description", "dataDate", "dataClasses")})


def test_derived_class_is_weakest_input():
    assert params.combine("VERIFIED", "VERIFIED") == "CALCULATED"
    assert params.combine("VERIFIED", "SIMULATED", "USER_PROVIDED") == "SIMULATED"
    x = params.calc(lambda a, b: a * b, "t", params.q(2, "t", "USER_PROVIDED"), params.unknown("t"))
    assert x.value is None and x.dataClass == "UNKNOWN"


# ═══════════════════════════ API contract ═══════════════════════════


def test_api_endpoints_ok():
    body = {"passport": passport("mill-scale"), "capacityMode": "scenario_simulation"}
    r = client.post("/api/v1/loops/discover", json={"passport": passport("mill-scale")})
    assert r.status_code == 200 and r.json()["counts"]["candidate_loop"] == 1
    r = client.post("/api/v1/loops/optimize", json={**body, "objective": "min_cost"})
    assert r.status_code == 200 and r.json()["status"] == "optimal"
    r = client.post("/api/v1/loops/compare", json=body)
    assert r.status_code == 200 and len(r.json()["alternatives"]) == 4
    r = client.post("/api/v1/logistics/optimize", json=body)
    assert r.status_code == 200 and r.json()["links"]
    alloc = [{"candidateId": "kardemir:ms-sinter", "tonnes": 400}]
    r = client.post("/api/v1/impact/calculate", json={**body, "allocations": alloc})
    assert r.status_code == 200 and r.json()["impact"]["totals"]["netCo2e"]["dataClass"] == "SIMULATED"
    r = client.post("/api/v1/economics/calculate", json={**body, "allocations": alloc})
    assert r.status_code == 200 and r.json()["economics"]["doubleCountingCheck"]["consistent"]
    r = client.get("/api/v1/loops/parameters")
    assert r.status_code == 200 and "demo-v1" in r.json()["scenarios"]
    assert all(p in client.get("/api/v1/openapi.json").json()["paths"] for p in
               ("/api/v1/loops/discover", "/api/v1/loops/optimize", "/api/v1/loops/compare", "/api/v1/logistics/optimize",
                "/api/v1/impact/calculate", "/api/v1/economics/calculate"))


def test_api_errors():
    body = {"passport": passport("bfs")}
    assert client.post("/api/v1/loops/optimize", json={**body, "objective": "max_profit"}).status_code == 422
    assert client.post("/api/v1/loops/optimize", json={**body, "capacityMode": "guess"}).status_code == 422
    assert client.post("/api/v1/loops/discover", json={**body, "minLength": 5, "maxLength": 3}).status_code == 422
    r = client.post("/api/v1/loops/optimize", json={"passport": {"materialId": "bfs", "sampleId": "nope", "origin": "literature-sample"}})
    assert r.status_code == 404
    r = client.post("/api/v1/loops/optimize", json={**body, "parameters": {"capacity": {"nowhere:bfs-cement": 10}}})
    assert r.status_code == 400
    r = client.post("/api/v1/impact/calculate", json={**body, "allocations": [{"candidateId": "nowhere:bfs-cement", "tonnes": 1}]})
    assert r.status_code == 404
    assert client.post("/api/v1/impact/calculate", json={**body, "allocations": []}).status_code == 422


def test_api_solver_unavailable(monkeypatch):
    def boom(*a, **k):
        raise ImportError("scipy")

    monkeypatch.setattr(app_module._opt, "optimize", boom)
    r = client.post("/api/v1/loops/optimize", json={"passport": passport("bfs")})
    assert r.status_code == 503 and "çözücü" in r.json()["error"]["message"]


def test_phase04_response_unchanged_by_phase05():
    """Regression: Phase 04 discover still returns its contract (Phase 05 only reads it)."""
    r = client.post("/api/v1/matches/discover", json={"passport": passport("bfs")})
    assert r.status_code == 200
    j = r.json()
    for k in ("candidates", "excluded", "simulated", "pathways", "optimizationLinks", "mapLinks", "rankingNotes", "limitations", "disclaimer"):
        assert k in j
    assert {c["facility"]["id"] for c in j["candidates"]} >= {"cimko-bartin", "oyak-bolu"}
