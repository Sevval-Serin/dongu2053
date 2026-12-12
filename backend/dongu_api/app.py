"""DÖNGÜ2053 Industrial Intelligence API — FastAPI application.

Read-only knowledge base endpoints + the rule-based compatibility check. No AI runs in Phase 02; the Phase 03
integration points answer 501 so that clients can already code against them.
"""

from __future__ import annotations

import csv
import io
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse

from . import __version__
from .engine import DISCLAIMER, evaluate_route
from .kb import load
from .models import (
    CompatibilityRequest,
    CompatibilityResponse,
    MaterialMeasurement,
    ProvenanceCategory,
)

API = "/api/v1"

app = FastAPI(
    title="DÖNGÜ2053 Endüstriyel Zekâ API",
    version=__version__,
    description=(
        "Yüksek fırın cürufu, çelikhane cürufu ve tufal için kaynaklı bilgi tabanı, dönüşüm bilgi grafı ve kural tabanlı "
        "teknik uygunluk kontrolü. Tüm değerler köken (provenance) kategorisi taşır. Sonuçlar teknik sertifikasyon değildir."
    ),
    docs_url=f"{API}/docs",
    redoc_url=None,
    openapi_url=f"{API}/openapi.json",
)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


def _error(status: int, code: str, message: str, details: object = None) -> JSONResponse:
    body: dict = {"error": {"code": code, "message": message}}
    if details is not None:
        body["error"]["details"] = details
    return JSONResponse(status_code=status, content=body)


@app.exception_handler(HTTPException)
async def _http_error(_: Request, exc: HTTPException) -> JSONResponse:
    code = {404: "not_found", 400: "bad_request", 501: "not_implemented"}.get(exc.status_code, "error")
    return _error(exc.status_code, code, str(exc.detail))


@app.exception_handler(RequestValidationError)
async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    details = [{"loc": list(e.get("loc", [])), "msg": e.get("msg")} for e in exc.errors()]
    return _error(422, "validation_error", "İstek doğrulanamadı.", details)


def _not_found(what: str, ident: object) -> HTTPException:
    return HTTPException(status_code=404, detail=f"{what} bulunamadı: {ident}")


MaterialParam = Optional[Literal["bfs", "sms", "mill-scale"]]


# ── Health ────────────────────────────────────────────────────────────────────


@app.get(f"{API}/health", tags=["Sistem"])
def health() -> dict:
    kb = load()
    errors = kb.integrity_errors()
    return {
        "status": "ok" if not errors else "degraded",
        "version": __version__,
        "storage": "static-json (salt okunur bilgi tabanı)",
        "ruleset": kb.ruleset_id,
        "ai": "Faz 02'de yapay zekâ entegrasyonu yok",
        "counts": {
            "sources": len(kb.sources),
            "materials": len(kb.materials),
            "samples": len(kb.samples),
            "requirements": len(kb.requirements),
            "transformations": len(kb.edges),
            "facilities": len(kb.facilities),
        },
        "integrityErrors": errors,
    }


# ── Materials & samples ──────────────────────────────────────────────────────


def _sample_counts(kb, material_id: str) -> dict:
    own = [s for s in kb.samples if s.materialId == material_id]
    return {
        "independent": sum(1 for s in own if not s.derivedFromSampleId),
        "derived": sum(1 for s in own if s.derivedFromSampleId),
        "checkedAgainstSource": sum(1 for s in own if s.verification == "CHECKED_AGAINST_SOURCE_TEXT"),
        "kardemir": sum(1 for s in own if s.isKardemir),
    }


@app.get(f"{API}/materials", tags=["Malzemeler"])
def list_materials() -> list[dict]:
    kb = load()
    return [
        {**m.model_dump(), "routes": [r.model_dump() for r in kb.routes if r.materialId == m.id], "sampleCounts": _sample_counts(kb, m.id)}
        for m in kb.materials
    ]


@app.get(f"{API}/materials/{{material_id}}", tags=["Malzemeler"])
def get_material(material_id: str = Path(..., examples=["bfs"])) -> dict:
    kb = load()
    m = kb.material(material_id)
    if m is None:
        raise _not_found("Malzeme", material_id)
    return {
        **m.model_dump(),
        "routes": [r.model_dump() for r in kb.routes if r.materialId == m.id],
        "requirements": [r.model_dump() for r in kb.requirements if r.materialId == m.id],
        "literatureRanges": [r.model_dump() for r in kb.ranges if r.materialId == m.id],
        "samples": [{"id": s.id, "label": s.label, "sourceId": s.sourceId, "verification": s.verification} for s in kb.samples if s.materialId == m.id],
        "sampleCounts": _sample_counts(kb, m.id),
    }


SAMPLE_CSV_COLUMNS = [
    "sample_id", "material_id", "sample_label", "sample_code", "origin_plant", "origin_country", "is_kardemir",
    "derived_from", "key", "value", "qualifier", "unit", "method", "basis", "provenance", "locator",
    "source_id", "source_doi", "source_url", "published", "verification", "expert_reviewed",
]


@app.get(f"{API}/samples", tags=["Malzemeler"], response_model=None)
def list_samples(
    materialId: MaterialParam = None,
    sourceId: Optional[str] = None,
    includeDerived: bool = True,
    format: Literal["json", "csv"] = "json",
):
    kb = load()
    rows = [
        s for s in kb.samples
        if (materialId is None or s.materialId == materialId)
        and (sourceId is None or s.sourceId == sourceId)
        and (includeDerived or not s.derivedFromSampleId)
    ]
    if format == "json":
        return {"count": len(rows), "samples": [s.model_dump() for s in rows], "note": "Gerçek literatür numuneleri; hiçbiri KARDEMİR numunesi değildir. Demo veri /api/v1/demo altındadır."}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(SAMPLE_CSV_COLUMNS)
    for s in rows:
        src = kb.source(s.sourceId)
        for m in s.measurements:
            w.writerow([
                s.id, s.materialId, s.label, s.sampleCode or "", s.origin.plant or "", s.origin.country or "", s.isKardemir,
                s.derivedFromSampleId or "", m.key, m.value, m.qualifier or "", m.unit, m.method or "", m.basis,
                (m.provenance or s.provenance).value, m.locator or "", s.sourceId, getattr(src, "doi", "") or "",
                getattr(src, "url", "") or "", getattr(src, "published", "") or "", s.verification, s.expertReviewed,
            ])
    return PlainTextResponse(buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="dongu2053-samples.csv"'})


@app.get(f"{API}/samples/{{sample_id}}", tags=["Malzemeler"])
def get_sample(sample_id: str) -> dict:
    s = load().sample(sample_id)
    if s is None:
        raise _not_found("Numune", sample_id)
    return s.model_dump()


@app.get(f"{API}/literature-ranges", tags=["Malzemeler"])
def list_ranges(materialId: MaterialParam = None) -> list[dict]:
    return [r.model_dump() for r in load().ranges if materialId is None or r.materialId == materialId]


# ── Industry ─────────────────────────────────────────────────────────────────


@app.get(f"{API}/facilities", tags=["Endüstri"])
def list_facilities(provinceCode: Optional[int] = Query(default=None, ge=1, le=81)) -> dict:
    kb = load()
    return {
        "facilities": [f.model_dump() for f in kb.facilities if provinceCode is None or f.provinceCode == provinceCode],
        "regionalCandidates": kb.regional_candidates,
    }


@app.get(f"{API}/processes", tags=["Endüstri"])
def list_processes() -> list[dict]:
    return [p.model_dump() for p in load().processes]


@app.get(f"{API}/cities/{{code}}", tags=["Endüstri"])
def get_city(code: int = Path(..., ge=1, le=81)) -> dict:
    kb = load()
    profile = kb.city(code)
    if profile is None:
        return {"provinceCode": code, "mode": "discovery", "profile": None, "note": "Bu il için kaynakla doğrulanmış endüstriyel profil henüz yok.", "pendingUserSectors": kb.pending_user_sectors}
    return {
        "provinceCode": code,
        "mode": profile.mode,
        "profile": profile.model_dump(),
        "facilities": [f.model_dump() for f in kb.facilities if f.id in profile.facilityIds],
        "pendingUserSectors": kb.pending_user_sectors,
    }


# ── Knowledge ────────────────────────────────────────────────────────────────


def _edge_dump(e) -> dict:
    return e.model_dump(by_alias=True)


@app.get(f"{API}/transformations", tags=["Bilgi grafı"])
def list_transformations(
    materialId: MaterialParam = None,
    routeId: Optional[str] = None,
    evidence: Optional[Literal["ESTABLISHED", "CONDITIONAL", "NOT_RECOMMENDED", "UNVERIFIED"]] = None,
) -> list[dict]:
    return [
        _edge_dump(e) for e in load().edges
        if (materialId is None or materialId in e.materials)
        and (routeId is None or routeId in e.routeIds)
        and (evidence is None or e.evidence == evidence)
    ]


@app.get(f"{API}/requirements", tags=["Bilgi grafı"])
def list_requirements(
    materialId: MaterialParam = None,
    routeId: Optional[str] = None,
    verification: Optional[str] = None,
) -> dict:
    kb = load()
    reqs = [
        r.model_dump() for r in kb.requirements
        if (materialId is None or r.materialId == materialId)
        and (routeId is None or r.routeId == routeId)
        and (verification is None or r.verification == verification)
    ]
    return {"rulesetId": kb.ruleset_id, "requirements": reqs, "buyerSpecTemplates": kb.buyer_spec_templates}


@app.get(f"{API}/knowledge-graph", tags=["Bilgi grafı"])
def knowledge_graph(materialId: MaterialParam = None, format: Literal["json", "triples"] = "json") -> dict:
    kb = load()
    edges = [e for e in kb.edges if materialId is None or materialId in e.materials or (not e.materials and materialId is None)]
    node_ids = {e.source_node for e in edges} | {e.target_node for e in edges}
    if materialId is None:
        node_ids = {n.id for n in kb.nodes}
    nodes = [n for n in kb.nodes if n.id in node_ids]
    if format == "triples":
        # Subject–predicate–object triples with provenance, ready for a RAG index (Phase 03).
        labels = {s["id"]: s["label"] for s in kb.graph_meta["materialStates"]}
        triples = []
        for n in nodes:
            for out in n.outputs:
                triples.append({"s": n.label, "p": "üretir", "o": out, "evidence": n.evidence, "sources": n.provenance.sourceIds})
        for e in edges:
            proc = next((n.label for n in kb.nodes if n.id == e.target_node), e.process)
            triples.append({"s": labels.get(e.input, e.input), "p": "dönüşür", "o": labels.get(e.output, e.output), "via": proc,
                            "evidence": e.evidence, "atFacility": e.atFacility, "requirements": e.requirementIds,
                            "sources": [r.sourceId for r in e.sources]})
        return {"graphId": kb.graph_meta["id"], "triples": triples}
    return {
        "graphId": kb.graph_meta["id"],
        "description": kb.graph_meta["description"],
        "zones": kb.graph_meta["zones"],
        "materialStates": kb.graph_meta["materialStates"],
        "nodes": [n.model_dump() for n in nodes],
        "edges": [_edge_dump(e) for e in edges],
    }


@app.get(f"{API}/sources", tags=["Kaynaklar"])
def list_sources(kind: Optional[str] = None, accessStatus: Optional[str] = None) -> list[dict]:
    return [s.model_dump() for s in load().sources if (kind is None or s.kind == kind) and (accessStatus is None or s.accessStatus == accessStatus)]


@app.get(f"{API}/demo", tags=["Demo"])
def demo_dataset() -> dict:
    """Clearly labelled simulated dataset (passports, buyers, economics, demo thresholds). Never merged with real data."""
    return load().demo


# ── Compatibility ────────────────────────────────────────────────────────────


@app.post(f"{API}/compatibility/check", tags=["Uygunluk"], response_model=CompatibilityResponse)
def compatibility_check(req: CompatibilityRequest) -> CompatibilityResponse:
    kb = load()
    material = kb.material(req.materialId)
    if material is None:
        raise _not_found("Malzeme", req.materialId)
    route_ids = material.routeIds
    if req.routeId is not None:
        if req.routeId not in route_ids:
            raise HTTPException(status_code=400, detail=f"'{req.routeId}' rotası {req.materialId} malzemesine ait değil.")
        route_ids = [req.routeId]

    measurements: list[MaterialMeasurement] = []
    sample_sources: list[str] = []
    if req.sampleId:
        sample = kb.sample(req.sampleId)
        if sample is None:
            raise _not_found("Numune", req.sampleId)
        if sample.materialId != req.materialId:
            raise HTTPException(status_code=400, detail="Numune farklı bir malzemeye ait.")
        measurements = [m.model_copy(update={"provenance": m.provenance or sample.provenance}) for m in sample.measurements]
        sample_sources = [sample.sourceId]
    by_key = {m.key: m for m in measurements}
    for m in req.measurements:  # user values override sample values key by key
        by_key[m.key] = MaterialMeasurement(**m.model_dump())
    for key in req.buyerSpec:
        rule = kb.requirement(key)
        if rule is None or not rule.configurable:
            raise HTTPException(status_code=400, detail=f"'{key}' ayarlanabilir (alıcı spesifikasyonlu) bir kural değil.")

    results = [
        evaluate_route(kb, rid, list(by_key.values()), ruleset=req.ruleset, buyer_spec=req.buyerSpec,
                       default_category=ProvenanceCategory.USER_PROVIDED, sample_source_ids=sample_sources)
        for rid in route_ids
    ]
    return CompatibilityResponse(materialId=req.materialId, sampleId=req.sampleId, results=results, disclaimer=DISCLAIMER)


# ── Phase 03 integration points (not implemented on purpose) ────────────────


PHASE3 = "Faz 03 entegrasyon noktası — bu fazda yapay zekâ çalıştırılmıyor."


@app.post(f"{API}/passports/extract", tags=["Faz 03"], status_code=501)
def extract_passport() -> None:
    """PDF/görsel laboratuvar raporundan OCR + çok kipli yapay zekâ ile yapılandırılmış ölçüm çıkarımı (Faz 03)."""
    raise HTTPException(status_code=501, detail=PHASE3)


@app.post(f"{API}/analysis/rag", tags=["Faz 03"], status_code=501)
def rag_analysis() -> None:
    """Bilgi grafı + kaynak belgeleri üzerinde kaynak referanslı analiz (Faz 03)."""
    raise HTTPException(status_code=501, detail=PHASE3)
