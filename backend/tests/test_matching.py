"""Phase 04 — Industrial Match Intelligence.

Scenario tests (numbered as in the Phase 04 brief). Engine-logic tests use the synthetic dataset in
fixtures/match-synthetic.json, injected into `discover()`; it is never merged with knowledge/facilities.json.
Tests marked "real data" check the behaviour on the real, source-backed facility inventory.
"""

import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from dongu_api import app as app_module  # noqa: E402
from dongu_api import matching as mx  # noqa: E402
from dongu_api.ai import AIError, AIProvider  # noqa: E402
from dongu_api.kb import load  # noqa: E402
from dongu_api.logistics import haversine_km  # noqa: E402
from dongu_api.ratelimit import Limiter  # noqa: E402

client = TestClient(app_module.app)
SYN = json.loads((Path(__file__).parent / "fixtures" / "match-synthetic.json").read_text(encoding="utf-8"))
FACS = [SYN["source"], *SYN["facilities"]]
SYN_OPTS = {"source": {"facilityId": "syn-source"}}

BFS_SAMPLE = "lit-bfs-chen2026-s1"
SMS_SAMPLE = "lit-sms-diazpiloneta2022-0-20"
MS_SAMPLE = "lit-ms-ovcacikova2020-sc"


def req(material, *, sample=None, ms=(), quantity=None, options=None, cls=mx.DiscoverRequest, **extra):
    body = {"passport": {"materialId": material, "sampleId": sample, "measurements": list(ms), "quantity": quantity,
                         "origin": "literature-sample" if sample else "manual"},
            "options": options or {}, **extra}
    return cls.model_validate(body)


def syn_discover(material, buyers=(), retriever=None, **kw):
    kw.setdefault("options", SYN_OPTS)
    return mx.discover(req(material, **kw), facilities=FACS, buyers=list(buyers), retriever=retriever)


def by_id(d, facility_id):
    return next(c for c in d.candidates + d.excluded + d.simulated if c.facility["id"] == facility_id)


def fake_retriever(route_id, material_id):
    return "bm25", (("c1", "src-a", "A", 2020, 1, None, None, "bm25"), ("c2", "src-b", "B", 2021, 2, None, None, "bm25"))


# ── 1. BFS → cement candidates (real data) ──────────────────────────────────


def test_01_bfs_cement_candidates_real_data():
    d = mx.discover(req("bfs", sample=BFS_SAMPLE))
    ids = [c.facility["id"] for c in d.candidates]
    assert set(ids) == {"cimko-bartin", "oyak-bolu", "karcimsa"}
    assert all(c.route["id"] == "bfs-cement" for c in d.candidates)
    # The real facilities are never shown as accepting the slag: acceptance is either NOT_VERIFIED or a stated intent.
    assert {c.facility["acceptance"] for c in d.candidates} <= {"NOT_VERIFIED", "STATED_INTENT"}
    assert all(c.status != "eligible" for c in d.candidates)
    # Great-circle distance from KARDEMİR's verified site, labelled as such.
    bartin = by_id(d, "cimko-bartin")
    assert bartin.logistics.distanceBasis == "great_circle_site_to_site"
    assert bartin.logistics.distanceKm == pytest.approx(haversine_km(41.1815689, 32.6353581, 41.64044, 32.3069705), abs=0.1)
    assert "karayolu mesafesi değildir" in bartin.logistics.note.lower()
    assert bartin.logistics.rail.status == "NOT_VERIFIED"
    # Explanation answers the required questions.
    ex = bartin.explanation
    assert ex.whyRecommended and ex.propertiesEvaluated and ex.sourcesUsed
    assert ex.capacityKnown is False and "bilinmiyor" in ex.capacity
    # Every criterion shows its contribution; points never exceed the maximum.
    assert all(c.points is None or c.points <= c.maxPoints + 1e-9 for c in bartin.criteria)


# ── 2. Steel slag: missing volume-expansion test ─────────────────────────────


def test_02_sms_missing_expansion_is_insufficient_data():
    d = mx.discover(req("sms", sample=SMS_SAMPLE))
    road = [c for c in d.simulated if c.route["id"] == "sms-road-aggregate"]
    assert road and all(c.status == "insufficient_data" for c in road)
    miss = next(m for m in road[0].missingInformation if m.key == "expansion")
    assert miss.critical and miss.kind == "measurement"
    assert any(h.id == "critical-data" and h.status == "unknown" for h in road[0].hardConstraints)
    pw = next(p for p in d.pathways if p.routeId == "sms-road-aggregate")
    assert any("genleşme" in t.lower() for t in pw.missingTests)


# ── 3. Mill scale: unknown and high oil content ─────────────────────────────


def test_03a_mill_scale_unknown_oil():
    d = syn_discover("mill-scale", sample=MS_SAMPLE)
    c = by_id(d, "syn-sinter")
    assert c.status == "insufficient_data"
    assert any(m.key == "oil" and m.critical for m in c.missingInformation)


def test_03b_mill_scale_high_oil_needs_deoiling():
    ms = [{"key": "oil", "value": 3.0, "unit": "%"}, {"key": "contaminantsReport", "value": True}, {"key": "totalFe", "value": 70.0, "unit": "%"}]
    d = syn_discover("mill-scale", ms=ms, options={**SYN_OPTS, "buyerSpec": {"r-ms-oil": 1.0, "r-ms-fe": 65.0}})
    c = by_id(d, "syn-sinter")
    assert c.status == "conditional"  # not excluded: oil can be removed; not eligible either
    oil = next(s for s in c.pretreatment if s.step == "Yağ giderme")
    assert oil.status == "required"
    assert any("Yağ oranı" in x for x in c.explanation.requirementsNotMet)


# ── 4. Technically unsuitable candidate ─────────────────────────────────────


def test_04_non_granulated_bfs_is_excluded_from_cement():
    d = syn_discover("bfs", sample=BFS_SAMPLE, ms=[{"key": "granulated", "value": False}])
    assert not [c for c in d.candidates if c.route["id"] == "bfs-cement"]
    near = by_id(d, "syn-cement-near")
    assert near.status == "excluded" and near.score is None and near.rank is None
    assert any(h.id == "technical-critical" and h.status == "fail" and h.blocking for h in near.hardConstraints)
    # A facility whose receiving process is not verified, or which is closed, is excluded as well.
    assert by_id(d, "syn-no-process").status == "excluded"
    assert by_id(d, "syn-closed").status == "excluded"


# ── 5. Unknown buyer capacity ───────────────────────────────────────────────


def test_05_unknown_capacity_is_not_scored_as_zero():
    d = syn_discover("bfs", sample=BFS_SAMPLE, quantity={"value": 1000, "unit": "t/ay"}, retriever=fake_retriever)
    far = by_id(d, "syn-cement-far")
    cap = next(x for x in far.criteria if x.id == "capacity")
    assert cap.assessed is False and cap.score is None and cap.points is None
    assert "capacity" in far.score.notAssessed
    assert far.score.upperBound == pytest.approx(far.score.score + cap.maxPoints, abs=0.15)
    assert any(m.key == "capacity" for m in far.missingInformation)
    near = by_id(d, "syn-cement-near")
    assert next(x for x in near.criteria if x.id == "capacity").score == 1.0  # 5000 ≥ 1000 t/ay
    link = next(l for l in d.optimizationLinks if l.targetId == "syn-cement-far")
    assert link.maxDemand is None and link.maxSupply == 1000


# ── 6. Missing location ─────────────────────────────────────────────────────


def test_06_missing_target_and_source_location():
    d = syn_discover("bfs", sample=BFS_SAMPLE)
    noloc = by_id(d, "syn-cement-noloc")
    assert noloc.logistics.distanceKm is None and noloc.logistics.distanceStatus == "target_location_unknown"
    assert not next(x for x in noloc.criteria if x.id == "logistics").assessed
    ml = next(m for m in d.mapLinks if m.facilityId == "syn-cement-noloc")
    assert ml.toPoint is None and ml.targetPrecision == "province_only" and ml.schematic
    # Unknown source location → no distances at all, flagged as missing passport data.
    d2 = syn_discover("bfs", sample=BFS_SAMPLE, options={"source": {"facilityId": None}})
    assert all(c.logistics.distanceKm is None for c in d2.candidates)
    assert any(m.key == "sourceLocation" for m in d2.candidates[0].missingInformation)


def test_06b_real_facility_without_verified_coordinates():
    d = mx.discover(req("bfs", sample=BFS_SAMPLE))
    k = by_id(d, "karcimsa")
    assert k.facility["location"] is None and k.logistics.distanceKm is None


# ── 7. Alternative pre-treatment pathway ────────────────────────────────────


def test_07_alternative_pathways():
    ms = [{"key": "oil", "value": 3.0, "unit": "%"}, {"key": "contaminantsReport", "value": True}, {"key": "totalFe", "value": 70.0, "unit": "%"}]
    d = syn_discover("mill-scale", ms=ms, options={**SYN_OPTS, "buyerSpec": {"r-ms-oil": 1.0, "r-ms-fe": 65.0}})
    pw = next(p for p in d.pathways if p.routeId == "ms-sinter")
    assert any(r["pretreatment"] == "Yağ giderme" for r in pw.resolvableByPretreatment)
    assert pw.graphPattern == "returns-to-production"
    assert "fiziksel olarak doğrulanmış" in pw.patternNote
    # SMS: both pathways are offered; the metal-recovery one returns to production, road aggregate is an open chain.
    d2 = mx.discover(req("sms", sample=SMS_SAMPLE))
    pats = {p.routeId: p.graphPattern for p in d2.pathways}
    assert pats == {"sms-metal-recovery": "returns-to-production", "sms-road-aggregate": "open-chain"}
    # Pre-treatment is never assumed sufficient: unstated steps count as required (conservative).
    road = next(c for c in d2.simulated if c.route["id"] == "sms-road-aggregate")
    assert any(s.status in ("required", "not_stated") for s in road.pretreatment)


# ── 8. No scientific source found ───────────────────────────────────────────


def test_08_no_evidence_found():
    d = syn_discover("bfs", sample=BFS_SAMPLE, retriever=lambda r, m: ("bm25", ()))
    c = by_id(d, "syn-cement-near")
    assert c.evidence == []
    ev = next(x for x in c.criteria if x.id == "evidence")
    assert "bulunamadı" in ev.basis  # graph part only; nothing invented
    # Explain: AI is not even called when nothing was retrieved.
    prov = FakeProvider()
    out = mx.explain(req("bfs", sample=BFS_SAMPLE, options=SYN_OPTS, cls=mx.ExplainRequest, candidateId=c.candidateId),
                     provider=prov, retrieval=lambda r, m: ("bm25", []), facilities=FACS, buyers=[])
    assert out["ai"]["status"] == "insufficient_evidence" and not prov.calls


# ── 9. AI provider unreachable / not configured ─────────────────────────────


class FakeProvider(AIProvider):
    name, model, embed_model = "fake", "fake-model", None

    def __init__(self, output=None, error=None):
        self.output, self.error, self.calls = output, error, []

    def generate_structured(self, *, system, parts, schema, timeout_s=60.0):
        self.calls.append(schema.__name__)
        if self.error:
            raise self.error
        return schema.model_validate(self.output)

    def embed(self, texts, *, kind):
        raise AIError("ai_unavailable", "no embeddings in tests")


CHUNK = {"chunkId": "ch-1", "sourceId": "src-x", "title": "Slag paper", "year": 2020, "page": 3, "url": None,
         "text": "Ground granulated blast furnace slag is widely used as a supplementary cementitious material in concrete. "
                 "Its glass content controls the latent hydraulic reactivity."}


def test_09_ai_unreachable_returns_deterministic_explanation(monkeypatch):
    monkeypatch.setattr(app_module, "ai_limiter", Limiter(100, 100))
    monkeypatch.setattr(app_module, "get_provider", lambda: FakeProvider(error=AIError("ai_unreachable", "Yapay zekâ sağlayıcısına erişilemedi.", 502)))
    monkeypatch.setattr(mx, "explanation_retrieval", lambda r, m: ("bm25", [CHUNK]))
    body = {"passport": {"materialId": "bfs", "sampleId": BFS_SAMPLE}, "candidateId": "cimko-bartin:bfs-cement"}
    r = client.post("/api/v1/matches/explain", json=body)
    assert r.status_code == 200
    j = r.json()
    assert j["ai"]["status"] == "failed" and j["ai"]["narrative"] is None
    assert j["deterministic"]["whyRecommended"] and j["contributions"]
    assert j["candidate"]["status"] in ("conditional", "insufficient_data")


def test_09b_ai_not_configured(monkeypatch):
    monkeypatch.setattr(app_module, "get_provider", lambda: None)
    body = {"passport": {"materialId": "bfs", "sampleId": BFS_SAMPLE}, "candidateId": "cimko-bartin:bfs-cement"}
    j = client.post("/api/v1/matches/explain", json=body).json()
    assert j["ai"]["status"] == "not_configured" and j["ai"]["configured"] in (False, True)
    # discover never needs the provider
    assert client.post("/api/v1/matches/discover", json={"passport": body["passport"]}).status_code == 200


def test_09c_ai_claims_must_be_supported_by_quote():
    out_ok = {"summary": "ÇİMKO Bartın koşullu adaydır; cürufu kabul ettiği doğrulanmadı.",
              "claims": [
                  {"statement": "Öğütülmüş granüle cüruf betonda çimento ikamesi olarak kullanılır.", "chunk_ids": ["ch-1"],
                   "supporting_quote": "widely used as a supplementary cementitious material in concrete"},
                  {"statement": "Cam içeriği reaktiviteyi belirler.", "chunk_ids": ["ch-1"], "supporting_quote": "glass content determines strength gain by 40 percent"},
                  {"statement": "Uydurma atıf.", "chunk_ids": ["ch-999"], "supporting_quote": "anything at all goes here"},
                  {"statement": "Cürufun %95'i kullanılır.", "chunk_ids": ["ch-1"], "supporting_quote": "Ground granulated blast furnace slag is widely used"},
              ],
              "alternative_pathways": [], "missing_information": [], "evidence_sufficient": True, "limitations": []}
    prov = FakeProvider(output=out_ok)
    r = mx.explain(req("bfs", sample=BFS_SAMPLE, cls=mx.ExplainRequest, candidateId="cimko-bartin:bfs-cement"),
                   provider=prov, retrieval=lambda r, m: ("bm25", [CHUNK]))
    ai = r["ai"]
    assert ai["status"] == "done" and len(ai["claims"]) == 1
    reasons = " ".join(x["reason"] for x in ai["droppedClaims"])
    assert "alıntı" in reasons and "getirilmedi" in reasons and "sayılar" in reasons
    assert [s["chunkId"] for s in ai["sources"]] == ["ch-1"]
    # A narrative that introduces numbers not produced by the engine is withheld.
    prov2 = FakeProvider(output={**out_ok, "summary": "Tesis ayda 12345 ton alır."})
    r2 = mx.explain(req("bfs", sample=BFS_SAMPLE, cls=mx.ExplainRequest, candidateId="cimko-bartin:bfs-cement"),
                    provider=prov2, retrieval=lambda r, m: ("bm25", [CHUNK]))
    assert r2["ai"]["narrative"] is None
    # The AI never changes the deterministic status.
    assert r2["candidate"]["status"] == r["candidate"]["status"]


# ── 10. Weights change the score ────────────────────────────────────────────


def test_10_weights_update_score():
    base = syn_discover("bfs", sample=BFS_SAMPLE, quantity={"value": 1000, "unit": "t/ay"}, retriever=fake_retriever)
    tech_only = syn_discover("bfs", sample=BFS_SAMPLE, quantity={"value": 1000, "unit": "t/ay"}, retriever=fake_retriever,
                             options={**SYN_OPTS, "weights": {"technical": 1, "evidence": 0, "logistics": 0, "pretreatment": 0, "capacity": 0}})
    a, b = by_id(base, "syn-cement-near"), by_id(tech_only, "syn-cement-near")
    assert a.score.score != b.score.score
    assert next(x for x in b.criteria if x.id == "logistics").weight == 0
    assert tech_only.weights["used"]["technical"] == 1
    # Weights are normalised: doubling all of them changes nothing.
    doubled = syn_discover("bfs", sample=BFS_SAMPLE, quantity={"value": 1000, "unit": "t/ay"}, retriever=fake_retriever,
                           options={**SYN_OPTS, "weights": {"technical": 0.9, "evidence": 0.4, "logistics": 0.3, "pretreatment": 0.2, "capacity": 0.2}})
    assert by_id(doubled, "syn-cement-near").score.score == a.score.score
    with pytest.raises(ValueError):
        mx.MatchWeights(technical=0, evidence=0, logistics=0, pretreatment=0, capacity=0)


# ── 11. Technical filters beat logistics / capacity ─────────────────────────


def test_11_hard_constraints_dominate_scores():
    d = syn_discover("bfs", sample=BFS_SAMPLE, ms=[{"key": "granulated", "value": False}], quantity={"value": 100, "unit": "t/ay"}, retriever=fake_retriever)
    near = by_id(d, "syn-cement-near")  # 0.5 km away, verified acceptance, capacity 50× supply
    assert near.status == "excluded" and near not in d.candidates
    assert not any(l.targetId == "syn-cement-near" for l in d.optimizationLinks)
    # Tier ordering: an insufficient-data candidate never outranks a conditional one, whatever its score.
    d2 = syn_discover("bfs", sample=BFS_SAMPLE, quantity={"value": 100, "unit": "t/ay"}, retriever=fake_retriever)
    tiers = [mx.STATUS_TIER[c.status] for c in d2.candidates]
    assert tiers == sorted(tiers)
    sims = [{"id": "sim-x", "name": "Sim", "routeIds": ["bfs-aggregate"], "capacity": {"value": 10 ** 6, "unit": "t/ay"}, "reliability": {"level": "SIMULATED"}}]
    d3 = syn_discover("bfs", sample=BFS_SAMPLE, buyers=sims, quantity={"value": 100, "unit": "t/ay"}, retriever=fake_retriever)
    # Simulated buyers stay in their own list and never enter the real ranking or the map.
    assert all(c.kind == "facility" for c in d3.candidates)
    assert d3.simulated and d3.simulated[0].facility["category"] == "SIMULATED"
    assert not any(m.facilityId == "sim-x" for m in d3.mapLinks)


# ── 12. Map links follow the real engine output ─────────────────────────────


def test_12_map_links_follow_engine_output():
    ok = client.post("/api/v1/matches/discover", json={"passport": {"materialId": "bfs", "sampleId": BFS_SAMPLE}}).json()
    assert {m["candidateId"] for m in ok["mapLinks"]} == {c["candidateId"] for c in ok["candidates"]}
    assert all(m["schematic"] and "gerçekleşmiş malzeme transferi değildir" in m["label"] for m in ok["mapLinks"])
    assert all(m["fromPoint"] for m in ok["mapLinks"])
    bad = client.post("/api/v1/matches/discover", json={"passport": {"materialId": "bfs", "sampleId": BFS_SAMPLE,
                                                                       "measurements": [{"key": "granulated", "value": False}]}}).json()
    assert bad["mapLinks"] == [] and bad["candidates"] == []
    assert {c["facility"]["id"] for c in bad["excluded"]} >= {"cimko-bartin", "oyak-bolu", "karcimsa"}


# ── API contract ────────────────────────────────────────────────────────────


def test_api_compare_and_facility_endpoints():
    body = {"passport": {"materialId": "bfs", "sampleId": BFS_SAMPLE}, "candidateIds": ["cimko-bartin:bfs-cement", "karcimsa:bfs-cement"]}
    j = client.post("/api/v1/matches/compare", json=body).json()
    assert len(j["criteria"]) == 5
    logistics = next(r for r in j["criteria"] if r["criterion"] == "logistics")
    assert logistics["comparable"] is False and logistics["leader"] is None  # KARÇİMSA has no verified coordinates
    assert j["warnings"]
    assert client.post("/api/v1/matches/compare", json={**body, "candidateIds": ["x:y", "z:w"]}).status_code == 404

    f = client.get("/api/v1/facilities/oyak-bolu").json()
    assert f["category"] == "VERIFIED_FACILITY" and f["capacity"] is None and f["location"]["sourceId"] == "osm-nominatim"
    rq = client.get("/api/v1/facilities/oyak-bolu/requirements").json()
    assert rq["verifiedInputRequirements"] is None and rq["genericRouteRules"][0]["routeId"] == "bfs-cement"
    assert client.get("/api/v1/facilities/sim-aggregate-region").json()["category"] == "SIMULATED"
    assert client.get("/api/v1/facilities/nope").status_code == 404
    dist = client.get("/api/v1/logistics/distance", params={"fromId": "kardemir", "toId": "oyak-bolu"}).json()
    assert dist["distanceBasis"] == "great_circle_site_to_site" and dist["distanceKm"] > 50
    cfg = client.get("/api/v1/matches/config").json()
    assert cfg["weights"]["technical"] == 0.45
    spec = client.get("/api/v1/openapi.json").json()
    for p in ("/api/v1/matches/discover", "/api/v1/matches/compare", "/api/v1/matches/explain", "/api/v1/facilities/{facility_id}",
              "/api/v1/facilities/{facility_id}/requirements"):
        assert p in spec["paths"]


def test_api_rejects_bad_input():
    assert client.post("/api/v1/matches/discover", json={"passport": {"materialId": "fly-ash"}}).status_code == 422
    assert client.post("/api/v1/matches/discover", json={"passport": {"materialId": "bfs", "sampleId": SMS_SAMPLE}}).status_code == 400
    assert client.post("/api/v1/matches/discover", json={"passport": {"materialId": "bfs"}, "options": {"buyerSpec": {"r-bfs-c-gran": 1}}}).status_code == 400


def test_real_and_simulated_datasets_are_separate():
    real_ids = {f.id for f in load().facilities}
    sim_ids = {b["id"] for b in mx.simulated_buyers()}
    assert not real_ids & sim_ids
    assert all(b["reliability"]["level"] == "SIMULATED" for b in mx.simulated_buyers())
    # No real facility carries an invented capacity or a verified acceptance it does not have.
    for f in load().facilities:
        d = f.model_dump()
        assert d.get("capacity") is None
        assert all(i["acceptance"] in ("NOT_VERIFIED", "STATED_INTENT", "VERIFIED") for i in d.get("intake", []))


def test_ai_passport_only_uses_verified_values():
    """An AI-generated passport is accepted; values that still await user review are not used by the engine."""
    from dongu_api import passport_ai as pai

    def meas(pid, value, status):
        return {"parameter_id": pid, "parameter_label": pid, "parameter_as_written": pid, "original_value": str(value), "original_unit": None,
                "normalized_value": value, "normalized_unit": "", "extraction_status": status}

    fields = pai.PassportMeasurement.model_fields
    sample = {k: v for k, v in meas("granulated", True, "verified_in_source_text").items() if k in fields}
    pending = {k: v for k, v in meas("glassContent", 95.0, "value_not_in_excerpt").items() if k in fields}
    base = {"passport_id": "pp-test", "created_at": "2026-12-12T00:00:00+00:00", "input_kind": "text", "material_type": "bfs",
            "measurements": [sample, pending], "processing_status": "needs_user_review", "quantity": 1200, "quantity_unit": "t/yıl"}
    ai = pai.MaterialPassportAI.model_validate(base)
    d = mx.discover(mx.DiscoverRequest.model_validate({"passport": {"materialId": "bfs", "origin": "ai", "aiPassport": ai.model_dump()}}))
    assert "ai_passport" in d.passport["flags"] and "ai_values_pending_review" in d.passport["flags"]
    assert d.passport["measurementsUsed"] == 1 and d.passport["measurementsIgnored"] == ["glassContent"]
    assert d.passport["quantity"]["value"] == 1200 and d.passport["quantity"]["provenance"] == "AI_EXTRACTED"
    assert any("onayı beklediği" in x for x in d.limitations)
    # Material mismatch between the request and the AI passport is rejected.
    with pytest.raises(ValueError):
        mx.discover(mx.DiscoverRequest.model_validate({"passport": {"materialId": "sms", "origin": "ai", "aiPassport": ai.model_dump()}}))
