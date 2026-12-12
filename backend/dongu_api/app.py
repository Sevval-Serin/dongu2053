"""DÖNGÜ2053 Industrial Intelligence API — FastAPI application.

Read-only knowledge base endpoints, the rule-based compatibility check and (Phase 03) the Material Passport AI:
document/photo/text extraction with Google Gemini, deterministic validation and source-referenced retrieval (RAG).
(Phase 04) Industrial Match Intelligence: explainable passport → facility matching (/matches/*).
(Phase 05) Circular Resource Optimization & Impact Intelligence: loop discovery, MILP allocation, logistics, impact (/loops/*, /logistics/optimize, /impact/*, /economics/*).
"""

from __future__ import annotations

import csv
import io
import json
import logging
import os
import time
from typing import Literal, Optional

from fastapi import FastAPI, File, Form, HTTPException, Path, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import __version__
from .ai import AIError, get_provider
from .ai import status as ai_status
from .documents import UploadRejected, inspect_pdf, validate_upload, MAX_TEXT_CHARS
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
        "teknik uygunluk kontrolü, Malzeme Pasaportu AI ve açıklanabilir endüstriyel eşleştirme motoru (Faz 04), döngü keşfi, kaynak tahsisi optimizasyonu ve etki hesapları (Faz 05). Tüm değerler köken "
        "(provenance) kategorisi taşır. Sonuçlar teknik sertifikasyon, ticari teklif veya alım taahhüdü değildir."
    ),
    docs_url=f"{API}/docs",
    redoc_url=None,
    openapi_url=f"{API}/openapi.json",
)
DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,https://dongu2053.vercel.app"
CORS_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", DEFAULT_ORIGINS).split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])
log = logging.getLogger("dongu_api")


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
        "ai": ai_status()["mode"],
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


# ── Phase 03: Material Passport AI ───────────────────────────────────────────
# Uploaded files and texts are processed in memory only and never logged; only sizes and timings are.

from . import passport_ai as pai  # noqa: E402
from .rag import corpus, graph_context  # noqa: E402
from .ratelimit import ai_limiter, search_limiter  # noqa: E402

PRIVACY_NOTICE = (
    "Yüklediğiniz belge, fotoğraf veya metin analiz için Google Gemini API'ye (harici yapay zekâ sağlayıcısı) gönderilir. "
    "Dosyalar sunucuda kalıcı olarak saklanmaz, yalnızca bellekte işlenir ve içerikleri günlüğe yazılmaz. "
    "Gizli/ticari belgeleri göndermeden önce bunu değerlendirin."
)


def _client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return (fwd.split(",")[0].strip() if fwd else None) or (request.client.host if request.client else "unknown")


def _require_ai(request: Request, cost: int = 1):
    provider = get_provider()
    if provider is None:
        raise _ApiError(503, "ai_not_configured", ai_status()["message"])
    ok, msg = ai_limiter.check(_client_ip(request), cost)
    if not ok:
        raise _ApiError(429, "rate_limited", msg or "Sınır aşıldı.")
    return provider


class _ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


@app.exception_handler(_ApiError)
async def _api_error(_: Request, exc: _ApiError) -> JSONResponse:
    return _error(exc.status, exc.code, exc.message)


@app.exception_handler(AIError)
async def _ai_error(_: Request, exc: AIError) -> JSONResponse:
    return _error(exc.status, exc.code, exc.message)


@app.get(f"{API}/ai/status", tags=["Yapay zekâ"])
def get_ai_status() -> dict:
    c = corpus()
    st = ai_status()
    return {
        **st,
        "retrieval": {
            "documents": c.documents,
            "chunks": len(c.chunks),
            "documentChunks": sum(1 for x in c.chunks if x.kind == "document"),
            "claimChunks": sum(1 for x in c.chunks if x.kind == "claim"),
            "method": "hybrid-rrf(bm25+gemini-embedding)" if (c.vectors is not None and st["configured"]) else "bm25",
            "embeddingsIndexed": c.vectors is not None,
        },
        "limits": {"ai": ai_limiter.snapshot(), "pdfMaxMB": 10, "pdfMaxPages": 15, "imageMaxMB": 8, "textMaxChars": MAX_TEXT_CHARS},
        "privacyNotice": PRIVACY_NOTICE,
        "demoModeSeparate": "Demo ve literatür numuneleri yapay zekâ kullanmaz; yapay zekâ analizi yalnızca yapılandırılmış sağlayıcıyla çalışır.",
    }


def _event(**kw) -> str:
    return json.dumps(kw, ensure_ascii=False, default=str) + "\n"


@app.post(f"{API}/passports/extract", tags=["Yapay zekâ"])
async def passports_extract(
    request: Request,
    file: Optional[UploadFile] = File(default=None, description="PDF (≤10 MB, ≤15 sayfa) veya fotoğraf (PNG/JPEG/WEBP, ≤8 MB)"),
    text: Optional[str] = Form(default=None, description="Doğal dilde teknik veri (≤8000 karakter)"),
    materialHint: Optional[Literal["bfs", "sms", "mill-scale"]] = Form(default=None),
    consent: bool = Form(default=False, description="Kullanıcı, içeriğin harici yapay zekâ sağlayıcısına gönderileceğini onayladı"),
    explain: bool = Form(default=True, description="Tek numune varsa kaynak referanslı açıklamayı da üret"),
):
    """Material Passport AI. Yanıt NDJSON akışıdır: her satır bir olaydır (`stage` → gerçek işlem adımları, sonunda
    `result` veya `error`). Ön koşul hataları (yapılandırma, onay, dosya) akış başlamadan HTTP hata koduyla döner."""
    if not consent:
        raise _ApiError(400, "consent_required", "Analiz için içeriğin harici yapay zekâ sağlayıcısına (Google Gemini) gönderilmesine onay verilmelidir.")
    if (file is None) == (not (text or "").strip()):
        raise _ApiError(400, "bad_input", "Bir dosya veya bir metin gönderin (ikisi birden değil).")
    data = await file.read() if file is not None else None
    if text is not None and len(text) > MAX_TEXT_CHARS:
        raise _ApiError(413, "text_too_long", f"Metin en fazla {MAX_TEXT_CHARS} karakter olabilir.")
    kind: str = "text"
    insp = None
    try:
        if data is not None:
            kind = validate_upload(data, file.content_type if file else None)
            if kind == "pdf":
                insp = inspect_pdf(data)
    except UploadRejected as exc:
        status = 413 if exc.code in ("too_large", "too_many_pages") else 415 if exc.code in ("unsupported_type", "type_mismatch") else 422
        raise _ApiError(status, exc.code, exc.message) from exc
    provider = _require_ai(request, cost=2 if explain else 1)
    log.info("extract kind=%s bytes=%s pages=%s", kind, len(data) if data else len(text or ""), insp.page_count if insp else None)

    def run():
        t0 = time.time()
        try:
            if kind == "image":
                yield _event(type="stage", stage="reading", status="done", detail="Fotoğraf doğrulandı.")
                yield _event(type="stage", stage="extracting", status="running", detail="Görsel özellikler yapay zekâ ile inceleniyor (kimyasal bileşim çıkarılmaz).")
                mime = {"\x89P": "image/png"}.get(data[:2].decode("latin1"), None) or ("image/jpeg" if data[:3] == b"\xff\xd8\xff" else "image/webp")
                ph = pai.analyse_photo(provider, data, mime)
                yield _event(type="stage", stage="extracting", status="done", detail=f"{len(ph.candidates)} aday malzeme kategorisi.")
                p = pai.photo_to_passport(provider, ph)
                yield _event(type="stage", stage="preparing", status="done", detail="Fotoğraf gözlemi hazırlandı; ölçüm içermez.")
                yield _event(type="result", inputKind="image", passports=[p.model_dump()], photo=ph.model_dump(), elapsedMs=int((time.time() - t0) * 1000))
                return
            detail = (f"{insp.page_count} sayfa · metin katmanı: {len(insp.text_pages)} sayfa · taranmış (görüntü olarak gönderilecek): {len(insp.scanned_pages)} sayfa"
                      if insp else f"{len(text or '')} karakter metin")
            yield _event(type="stage", stage="reading", status="done", detail=detail)
            yield _event(type="stage", stage="extracting", status="running", detail="Teknik ölçümler çıkarılıyor.")
            signals = pai.doc_injection_signals(insp, text)
            ex = pai.extract_document(provider, insp=insp, text=text, material_hint=materialHint)
            yield _event(type="stage", stage="extracting", status="done", detail=f"{len(ex.samples)} numune, {sum(len(s.measurements) for s in ex.samples)} ölçüm bulundu.")
            yield _event(type="stage", stage="validating", status="running", detail="Birimler, bazlar ve kaynak alıntıları doğrulanıyor.")
            passports = pai.passports_from_extraction(ex, input_kind=kind, material_hint=materialHint, insp=insp, user_text=text, provider=provider, doc_signals=signals)
            n_ver = sum(1 for p in passports for m in p.measurements if m.extraction_status == "verified_in_source_text")
            yield _event(type="stage", stage="validating", status="done", detail=f"{n_ver} ölçüm kaynak metinde doğrulandı; kural motoru çalıştı.")
            supported = [p for p in passports if p.material_type]
            if explain and len(supported) == 1 and len(passports) == 1:
                yield _event(type="stage", stage="searching", status="running", detail="Bilimsel kaynaklar aranıyor.")
                try:
                    pai.explain(provider, supported[0])
                    yield _event(type="stage", stage="searching", status="done", detail=f"{supported[0].retrieval['chunksRetrieved'] if supported[0].retrieval else 0} kaynak parçası; {len(supported[0].evidence_references)} atıf doğrulandı.")
                except AIError as exc:
                    supported[0].explanation_status = "failed"
                    supported[0].explanation_limitations = [exc.message]
                    yield _event(type="stage", stage="searching", status="failed", detail=exc.message)
            elif len(passports) > 1:
                yield _event(type="stage", stage="searching", status="skipped", detail="Birden fazla numune bulundu: kaynak araması seçtiğiniz numune için yapılacak.")
            yield _event(type="stage", stage="preparing", status="done", detail="Malzeme pasaportu hazırlandı.")
            yield _event(type="result", inputKind=kind, passports=[p.model_dump() for p in passports], documentKind=ex.document_kind, elapsedMs=int((time.time() - t0) * 1000))
        except AIError as exc:
            yield _event(type="error", code=exc.code, message=exc.message)
        except Exception:  # noqa: BLE001
            log.exception("extract failed")
            yield _event(type="error", code="internal", message="Analiz sırasında beklenmeyen bir hata oluştu.")

    return StreamingResponse(run(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


class PassportBody(BaseModel):
    passport: pai.MaterialPassportAI
    ruleset: Literal["reference", "demo"] = "reference"
    buyerSpec: dict[str, float] = Field(default_factory=dict)


@app.post(f"{API}/passports/validate", tags=["Yapay zekâ"], response_model=pai.MaterialPassportAI)
def passports_validate(body: PassportBody) -> pai.MaterialPassportAI:
    """Deterministik doğrulama (yapay zekâ çağrısı yok): kullanıcı düzeltmelerini normalize eder, kuralları uygular,
    kritik eksikleri ve uyarıları yeniden hesaplar."""
    for key in body.buyerSpec:
        rule = load().requirement(key)
        if rule is None or not rule.configurable:
            raise HTTPException(status_code=400, detail=f"'{key}' ayarlanabilir bir kural değil.")
    return pai.validate_passport(body.passport, ruleset=body.ruleset, buyer_spec=body.buyerSpec)


@app.post(f"{API}/passports/explain", tags=["Yapay zekâ"], response_model=pai.MaterialPassportAI)
def passports_explain(request: Request, body: PassportBody) -> pai.MaterialPassportAI:
    """Seçilen numune için kaynak referanslı açıklama (RAG + yapay zekâ). Atıflar getirilen parçalarla karşılaştırılır."""
    provider = _require_ai(request)
    p = pai.validate_passport(body.passport, ruleset=body.ruleset, buyer_spec=body.buyerSpec)
    return pai.explain(provider, p)


class SearchBody(BaseModel):
    query: str = Field(min_length=2, max_length=500)
    materialId: Optional[Literal["bfs", "sms", "mill-scale"]] = None
    process: Optional[str] = None
    kinds: Optional[list[Literal["document", "claim"]]] = None
    k: int = Field(default=8, ge=1, le=20)


@app.post(f"{API}/knowledge/search", tags=["Yapay zekâ"])
def knowledge_search(request: Request, body: SearchBody) -> dict:
    """Bilimsel bilgi tabanında arama (BM25; gömme indeksi varsa hibrit). Malzemeye göre dönüşüm ilişkilerini de döndürür."""
    ok, msg = search_limiter.check(_client_ip(request))
    if not ok:
        raise _ApiError(429, "rate_limited", msg or "Sınır aşıldı.")
    res = corpus().search(body.query, material=body.materialId, process=body.process, kinds=body.kinds, k=body.k)
    res["graph"] = graph_context(body.materialId) if body.materialId else []
    res["note"] = "Sonuçlar açık erişimli bilimsel belgelerden ve kaynak kataloğundaki iddia kayıtlarından gelir; telifli standartlar indekslenmemiştir."
    if not res["results"]:
        res["note"] += " Bu sorgu için yeterli kanıt bulunamadı."
    return res


# ── Phase 04: Industrial Match Intelligence ──────────────────────────────────
# Deterministic two-stage engine (hard constraints → multi-criteria ranking). The AI only explains; it never changes a
# status, a filter or a score. Real facilities and simulated buyers are kept in separate datasets and response lists.

from . import matching as mx  # noqa: E402
from .logistics import assess as _assess_logistics  # noqa: E402


def _match_call(fn, *args, **kw):
    try:
        return fn(*args, **kw)
    except KeyError as exc:
        raise _not_found("Kayıt", str(exc).strip("'\"")) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get(f"{API}/matches/config", tags=["Eşleştirme"])
def matches_config() -> dict:
    """Ağırlıklar, kriter tanımları ve durum katmanları. Ağırlıklar kalibre edilmemiş prototip varsayımlarıdır."""
    cfg = mx.match_config()
    return {**cfg, "statusLabels": mx.STATUS_LABEL, "acceptanceLabels": mx.ACCEPTANCE_LABEL, "disclaimer": mx.DISCLAIMER}


@app.post(f"{API}/matches/discover", tags=["Eşleştirme"], response_model=mx.DiscoverResponse)
def matches_discover(req: mx.DiscoverRequest) -> mx.DiscoverResponse:
    """Malzeme pasaportu için aday tesisleri bulur. Aşama A: zorunlu teknik / yasal / süreç kuralları (eleme).
    Aşama B: çok kriterli skor (eksik kriter puan kazandırmaz, veri kapsamı ayrıca raporlanır). Yapay zekâ çağrısı yapmaz."""
    return _match_call(mx.discover, req)


@app.post(f"{API}/matches/compare", tags=["Eşleştirme"])
def matches_compare(req: mx.CompareRequest) -> dict:
    """2–4 adayı kriter bazında karşılaştırır; yalnızca her iki adayda da değerlendirilebilen kriterler karşılaştırılabilir sayılır."""
    return _match_call(mx.compare, req)


@app.post(f"{API}/matches/explain", tags=["Eşleştirme"])
def matches_explain(request: Request, req: mx.ExplainRequest) -> dict:
    """Bir adayın açıklaması: deterministik gerekçe ve kriter katkıları her zaman; yapay zekâ yapılandırılmışsa getirilen
    kaynaklarla sınırlı, alıntısı doğrulanan bilimsel açıklama. Sağlayıcıya erişilemezse deterministik açıklama döner."""
    provider = get_provider() if req.useAI else None
    if provider is not None:
        ok, msg = ai_limiter.check(_client_ip(request), 1)
        if not ok:
            raise _ApiError(429, "rate_limited", msg or "Sınır aşıldı.")
    return _match_call(mx.explain, req, provider=provider)


def _facility_or_404(facility_id: str):
    kb = load()
    f = next((x for x in kb.facilities if x.id == facility_id), None)
    if f is None:
        sim = next((b for b in mx.simulated_buyers() if b["id"] == facility_id), None)
        if sim is not None:
            return kb, None, sim
        raise _not_found("Tesis", facility_id)
    return kb, f, None


@app.get(f"{API}/facilities/{{facility_id}}", tags=["Endüstri"])
def get_facility(facility_id: str) -> dict:
    """Tesis profili. Tesisin varlığı ile malzemeyi kabul etmesi ayrı alanlardır (`intake[].acceptance`). Bilinmeyen
    kapasite, talep ve şartname null döner. Simüle alıcılar `category: SIMULATED` ile ayrı döner."""
    kb, f, sim = _facility_or_404(facility_id)
    if sim is not None:
        return {**sim, "category": "SIMULATED", "note": "Simüle alıcı — gerçek tesis değildir; knowledge/match/simulated-buyers.json."}
    d = f.model_dump()
    return {**d, "category": "VERIFIED_FACILITY", "dataDate": json.loads((mx.knowledge_dir() / "facilities.json").read_text(encoding="utf-8")).get("dataDate"),
            "sources": [s.model_dump() for s in kb.sources if s.id in set((d.get("provenance") or {}).get("sourceIds", []) + [p for x in d.get("processes", []) for p in x["provenance"]["sourceIds"]])]}


@app.get(f"{API}/facilities/{{facility_id}}/requirements", tags=["Endüstri"])
def get_facility_requirements(facility_id: str) -> dict:
    """Tesisin girdi gereksinimleri. Tesise özgü doğrulanmış şartname yoksa `verifiedInputRequirements: null` döner ve
    eşleştirmede kullanılan GENEL rota kuralları ayrıca listelenir (tesis şartnamesi değildir)."""
    kb, f, sim = _facility_or_404(facility_id)
    rec = sim if sim is not None else f.model_dump()
    route_ids = rec.get("routeIds") or [i["routeId"] for i in rec.get("intake", []) or []]
    return {
        "facilityId": facility_id,
        "category": "SIMULATED" if sim is not None else "VERIFIED_FACILITY",
        "verifiedInputRequirements": rec.get("verifiedInputRequirements"),
        "intake": rec.get("intake", []),
        "genericRouteRules": [
            {"routeId": rid, "route": kb.route(rid).name if kb.route(rid) else rid, "receivingProcess": mx.RECEIVING_PROCESS.get(rid),
             "requirements": [r.model_dump() for r in kb.requirements if r.routeId == rid]}
            for rid in route_ids
        ],
        "note": "Genel rota kuralları bilgi tabanındaki kural setidir; tesisin kendi kabul şartnamesi değildir. Erişilemeyen standart eşikleri uydurulmaz (threshold: null).",
    }


@app.get(f"{API}/logistics/distance", tags=["Eşleştirme"])
def logistics_distance(fromId: str = Query(..., examples=["kardemir"]), toId: str = Query(..., examples=["cimko-bartin"])) -> dict:
    """İki tesis arasındaki kuş uçuşu (Haversine) mesafe; yalnızca kaynakla doğrulanmış koordinatlarla. Karayolu
    mesafesi yalnızca ROUTING_OSRM_URL yapılandırılmışsa ayrı alanda döner. Demiryolu önerilmez (bağlantı doğrulanmadı)."""
    kb = load()
    facs = {x.id: x.model_dump() for x in kb.facilities}
    if fromId not in facs:
        raise _not_found("Tesis", fromId)
    if toId not in facs:
        raise _not_found("Tesis", toId)
    a, b = mx._point(facs[fromId].get("location")), mx._point(facs[toId].get("location"))
    return {"fromId": fromId, "toId": toId, **_assess_logistics(a, b, same_site=fromId == toId).model_dump()}


@app.get(f"{API}/matches/simulated-buyers", tags=["Eşleştirme"])
def simulated_buyers_list() -> dict:
    """Simülasyon alıcı veri seti (gerçek tesis verisinden ayrı)."""
    return json.loads((mx.knowledge_dir() / "match" / "simulated-buyers.json").read_text(encoding="utf-8"))


# ── Phase 05: Circular Resource Optimization & Impact Intelligence ───────────
# Loop discovery on a facility-level graph, MILP resource allocation (scipy.optimize.milp → HiGHS), logistics, and
# environmental / economic impact. Every number carries a data class; unknown values are never zero-filled; Phase 02
# technical decisions and Phase 04 candidate statuses are inputs, never overridden.

from .circular import comparison as _cmp  # noqa: E402
from .circular import loop_discovery as _loops  # noqa: E402
from .circular import optimizer as _opt  # noqa: E402
from .circular import params as _params  # noqa: E402
from .circular import schemas as _cs  # noqa: E402
from .circular import service as _svc  # noqa: E402


def _circular_call(fn, *args, **kw):
    try:
        return _match_call(fn, *args, **kw)
    except ImportError as exc:  # SciPy missing in the runtime
        raise HTTPException(status_code=503, detail=f"Optimizasyon çözücüsü kullanılamıyor: {exc}") from exc


@app.post(f"{API}/loops/discover", tags=["Döngüsel optimizasyon"], response_model=_loops.LoopDiscoverResponse)
def loops_discover(req: _cs.LoopDiscoverRequest) -> _loops.LoopDiscoverResponse:
    """Çok aşamalı döngü ve açık zincir keşfi (3–6 adım). Faz 04 adayları tesis düzeyindeki grafa eklenir; önerilmeyen
    ilişkiler ve elenen adaylar budanır. Graf döngüsü, tesiste doğrulanmadıkça gerçek endüstriyel döngü olarak sunulmaz."""
    return _circular_call(_loops.discover_loops, req)


@app.post(f"{API}/loops/optimize", tags=["Döngüsel optimizasyon"], response_model=_opt.OptimizationResult)
def loops_optimize(req: _cs.OptimizeRequest) -> _opt.OptimizationResult:
    """Kaynak tahsisi (MILP, HiGHS). Hedefler: min_cost, max_co2_reduction, max_raw_material_saving, balanced. Kapasite
    modları: strict_verified (yalnızca doğrulanmış), user_override (kullanıcı), scenario_simulation (etiketli simülasyon).
    Çözücü optimum döndürmezse tahsis gösterilmez; durum alanı nedenini belirtir (HTTP 200)."""
    return _circular_call(_opt.optimize, req)


@app.post(f"{API}/loops/compare", tags=["Döngüsel optimizasyon"], response_model=_cmp.ComparisonResponse)
def loops_compare(req: _cs.LoopsCompareRequest) -> _cmp.ComparisonResponse:
    """Aynı arz, aynı parametre seti ve aynı bağlantı kümesiyle alternatif hedeflerin karşılaştırması. Tek bir kazanan
    dayatılmaz; her alternatifin hangi göstergede öne çıktığı ve neyi feda ettiği açıklanır."""
    return _circular_call(_cmp.compare, req)


@app.post(f"{API}/logistics/optimize", tags=["Döngüsel optimizasyon"], response_model=_svc.LogisticsResponse)
def logistics_optimize(req: _cs.LogisticsRequest) -> _svc.LogisticsResponse:
    """Taşıma modu, mesafe katmanı, sefer sayısı, t·km, maliyet ve CO₂e. Gerçek mesafe yoksa mesafe uydurulmaz; kuş uçuşu
    mesafe yalnızca etiketli sapma katsayısıyla tahmini yol mesafesine çevrilir. Demiryolu yalnızca simülasyon senaryosudur."""
    return _circular_call(_svc.logistics_plan, req)


@app.post(f"{API}/impact/calculate", tags=["Döngüsel optimizasyon"])
def impact_calculate(req: _cs.ImpactRequest) -> dict:
    """Verilen tahsis için çevresel etki: geri kazanılan atık, birincil hammadde tasarrufu, brüt / işleme / taşıma / net CO₂e,
    su tasarrufu (yalnızca katsayı varsa). Bilinmeyen katsayı sıfır sayılmaz."""
    return _circular_call(_svc.impact_calculate, req)


@app.post(f"{API}/economics/calculate", tags=["Döngüsel optimizasyon"])
def economics_calculate(req: _cs.EconomicsRequest) -> dict:
    """Verilen tahsis için ekonomik etki ve işletme bazlı dağılım (transfer ödemesi birbirini götürür; toplam iki kez sayılmaz).
    Gerçek piyasa fiyatı yoksa değerler simülasyon / varsayım olarak etiketlenir."""
    return _circular_call(_svc.economics_calculate, req)


@app.get(f"{API}/loops/parameters", tags=["Döngüsel optimizasyon"])
def loops_parameters() -> dict:
    """Faz 05 veri kataloğu (doğrulanmış değerler; bilinmeyenler null) ve gösterim senaryosu (SIMULATED)."""
    return {"catalog": _params.catalog(), "scenarios": {s: _params.scenario(s) for s in _params.SCENARIOS},
            "capacityModes": _params.CAPACITY_MODE_LABEL, "objectives": _cs.OBJECTIVE_LABEL, "dataClasses": _params.CLASS_LABEL}
