import csv
import io
import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from dongu_api.app import app  # noqa: E402
from dongu_api.kb import load  # noqa: E402

client = TestClient(app)
VECTORS = json.loads((ROOT / "knowledge" / "test-vectors" / "compatibility.json").read_text(encoding="utf-8"))["cases"]


# ── Knowledge-base integrity ────────────────────────────────────────────────


def test_knowledge_base_integrity():
    assert load().integrity_errors() == []


def test_no_literature_sample_is_labelled_kardemir():
    assert all(not s.isKardemir for s in load().samples)


def test_every_sample_has_source_and_locators():
    kb = load()
    for s in kb.samples:
        src = kb.source(s.sourceId)
        assert src is not None and src.url, s.id
        assert src.accessStatus in ("READ", "PARTIAL"), f"{s.id} cites a source that was not read"
        for m in s.measurements:
            assert m.locator, f"{s.id}.{m.key} has no table/page locator"


def test_unaccessible_standards_carry_no_thresholds():
    kb = load()
    for r in kb.requirements:
        if r.kind in ("THRESHOLD", "GUIDANCE") and r.sourceRef and kb.source(r.sourceRef.sourceId).kind == "standard":
            assert r.value is None, f"{r.id} has a threshold although the standard text was not accessed"


def test_calculated_measurements_record_their_inputs():
    for s in load().samples:
        for m in s.measurements:
            if m.provenance and m.provenance.value == "CALCULATED":
                assert m.derivedFrom, f"{s.id}.{m.key}"


# ── Endpoints ───────────────────────────────────────────────────────────────


def test_health():
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["counts"]["materials"] == 3


def test_materials_list_and_detail():
    r = client.get("/api/v1/materials")
    assert r.status_code == 200
    ids = {m["id"] for m in r.json()}
    assert ids == {"bfs", "sms", "mill-scale"}
    d = client.get("/api/v1/materials/mill-scale").json()
    assert d["sampleCounts"]["independent"] == 3
    assert d["sampleCounts"]["kardemir"] == 0
    assert client.get("/api/v1/materials/xyz").status_code == 404
    assert client.get("/api/v1/materials/xyz").json()["error"]["code"] == "not_found"


def test_samples_filter_and_csv():
    r = client.get("/api/v1/samples", params={"materialId": "sms", "includeDerived": False})
    assert r.json()["count"] == 2
    c = client.get("/api/v1/samples", params={"materialId": "bfs", "format": "csv"})
    assert c.status_code == 200 and c.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(c.text)))
    assert rows and all(row["source_url"] for row in rows)
    assert {row["is_kardemir"] for row in rows} == {"False"}
    assert client.get("/api/v1/samples", params={"materialId": "nope"}).status_code == 422


def test_facilities_processes_sources_city():
    f = client.get("/api/v1/facilities", params={"provinceCode": 78}).json()
    assert [x["id"] for x in f["facilities"]] == ["kardemir", "karcimsa"]
    assert f["regionalCandidates"]["status"] == "PARTIALLY_RESEARCHED"
    # Phase 04: a facility with an unverified site keeps location null instead of a guessed coordinate.
    karcimsa = next(x for x in f["facilities"] if x["id"] == "karcimsa")
    assert karcimsa["location"] is None and karcimsa["capacity"] is None
    assert len(client.get("/api/v1/processes").json()) >= 10
    srcs = client.get("/api/v1/sources", params={"accessStatus": "NOT_ACCESSIBLE"}).json()
    assert any(s["id"] == "ts-en-15167-1" for s in srcs)
    city = client.get("/api/v1/cities/78").json()
    assert city["mode"] == "pilot" and city["facilities"][0]["id"] == "kardemir"
    assert client.get("/api/v1/cities/6").json()["profile"] is None
    assert client.get("/api/v1/cities/99").status_code == 422


def test_transformations_and_graph():
    t = client.get("/api/v1/transformations", params={"materialId": "mill-scale"}).json()
    assert {e["id"] for e in t} == {"b-roll-prep", "r-prep-sinter"}
    nr = client.get("/api/v1/transformations", params={"evidence": "NOT_RECOMMENDED"}).json()
    assert [e["id"] for e in nr] == ["x-sms-pcc"]
    g = client.get("/api/v1/knowledge-graph").json()
    assert len(g["nodes"]) == 13 and any(e["from"] == "kd-bf" for e in g["edges"])
    tr = client.get("/api/v1/knowledge-graph", params={"format": "triples"}).json()
    assert any(x["p"] == "dönüşür" for x in tr["triples"])


def test_requirements_filter():
    r = client.get("/api/v1/requirements", params={"routeId": "ms-sinter", "verification": "BUYER_SPEC_REQUIRED"}).json()
    assert {x["id"] for x in r["requirements"]} == {"r-ms-fe", "r-ms-oil", "r-ms-moist", "r-ms-size"}


def test_extract_requires_consent():
    r = client.post("/api/v1/passports/extract", data={"text": "CaO 40"})
    assert r.status_code == 400 and r.json()["error"]["code"] == "consent_required"


def test_compatibility_validation_errors():
    assert client.post("/api/v1/compatibility/check", json={"materialId": "bfs", "routeId": "ms-sinter"}).status_code == 400
    assert client.post("/api/v1/compatibility/check", json={"materialId": "lava"}).status_code == 422
    assert client.post("/api/v1/compatibility/check", json={"materialId": "bfs", "buyerSpec": {"r-bfs-c-glass": 60}}).status_code == 400
    assert client.post("/api/v1/compatibility/check", json={"materialId": "bfs", "sampleId": "lit-ms-alghtani2022"}).status_code == 400


def test_compatibility_all_routes_and_reasoning():
    r = client.post("/api/v1/compatibility/check", json={"materialId": "sms", "sampleId": "lit-sms-diazpiloneta2022-0-20"}).json()
    assert {x["routeId"] for x in r["results"]} == {"sms-metal-recovery", "sms-road-aggregate"}
    assert "sertifikasyon" in r["disclaimer"]
    for res in r["results"]:
        for c in res["criteria"]:
            assert c["reasoning"] and c["ruleSource"]["verification"]
        assert "diaz-piloneta-2022" in res["provenance"]["sourceIds"]


# ── Shared vectors (same file is used by the TypeScript engine tests) ───────


@pytest.mark.parametrize("case", VECTORS, ids=[c["name"] for c in VECTORS])
def test_shared_vectors(case):
    body = {k: case[k] for k in ("materialId", "routeId", "measurements", "ruleset", "buyerSpec")}
    if case.get("sampleId"):
        body["sampleId"] = case["sampleId"]
    r = client.post("/api/v1/compatibility/check", json=body)
    assert r.status_code == 200, r.text
    res = r.json()["results"][0]
    exp = case["expect"]
    assert res["verdict"] == exp["verdict"], res["summary"]
    statuses = {c["requirementId"]: c["status"] for c in res["criteria"]}
    for rid, st in exp.get("statuses", {}).items():
        assert statuses[rid] == st, f"{rid}: {statuses[rid]} != {st}"
    if "requiredPretreatment" in exp:
        assert res["requiredPretreatment"] == exp["requiredPretreatment"]
    if "provenanceCategory" in exp:
        assert res["provenance"]["category"] == exp["provenanceCategory"]
