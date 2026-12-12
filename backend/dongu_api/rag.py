"""Scientific retrieval over knowledge/corpus/chunks.jsonl + the transformation knowledge graph.

Method (hackathon scale, ~430 chunks, no external vector DB):
  1. BM25 keyword retrieval (always available, deterministic, offline).
  2. Optional semantic retrieval: if knowledge/corpus/embeddings.json exists (scripts/build_embeddings.py, Gemini
     embeddings) and the AI provider is configured, the query is embedded and cosine similarity is fused with BM25 by
     reciprocal-rank fusion (RRF). The response always states which method actually ran.
  3. Metadata filter on material (and optionally process / source kind).
  4. Graph context: transformation relations of the material with their requirements, risks and sources.
Retrieved literature is *context* only. It is never used to fill a user's missing measurements.
"""

from __future__ import annotations

import json
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Optional

from .kb import knowledge_dir, load

STOP = set(
    "a an the of and or in on at to for with by from as is are was were be been this that these those it its into than "
    "then can may also which such not no but have has had their there using used use our we et al fig figure table "
    "ve ile bir bu da de için olarak olan veya gibi daha en çok".split()
)

TR_EN = {
    "cüruf": "slag", "cürufu": "slag", "yüksek fırın": "blast furnace", "granüle": "granulated", "granülasyon": "granulation",
    "öğütme": "grinding", "öğütülmüş": "ground", "çimento": "cement", "beton": "concrete", "çelikhane": "steel steelmaking",
    "çelik": "steel", "konverter": "converter bof", "tufal": "mill scale", "serbest kireç": "free lime", "serbest cao": "free cao lime",
    "genleşme": "expansion volume stability", "hacim": "volume", "sızma": "leaching", "sızıntı": "leachate", "agrega": "aggregate",
    "yol": "road pavement", "yaşlandırma": "aging weathering", "manyetik": "magnetic", "metal": "metal metallic",
    "sinter": "sinter", "sinterleme": "sintering", "briket": "briquette", "yağ": "oil", "nem": "moisture", "camsı": "glass glassy",
    "aktivite": "activity", "bazlık": "basicity", "kükürt": "sulfur sulfide", "tane boyutu": "particle size", "incelik": "fineness blaine",
    "demir": "iron fe", "geri kazanım": "recovery recycling",
}

PARAM_QUERY = {
    "freeCaO": "free lime free CaO content hydration volume expansion steel slag",
    "freeMgO": "free MgO periclase hydration expansion steel slag",
    "expansion": "expansion test volume stability swelling steel slag aggregate",
    "leachingTest": "leaching leachate pH heavy metals environmental assessment slag",
    "metallicFe": "metallic iron content magnetic separation recovery steel slag",
    "productionRoute": "steel slag basic oxygen furnace electric arc furnace origin composition",
    "particleSize": "particle size distribution grading",
    "glassContent": "glass content vitreous phase granulated blast furnace slag reactivity",
    "basicity": "basicity CaO MgO SiO2 ratio hydraulic activity slag",
    "granulated": "granulation water quenching granulated blast furnace slag cement",
    "coolingMethod": "air-cooled blast furnace slag aggregate cooling method",
    "CaO": "CaO content chemical composition slag", "SiO2": "SiO2 content chemical composition slag",
    "MgO": "MgO content slag cement", "sulfide": "sulfide sulfur content slag",
    "activityIndex28d": "activity index 28 days slag cement strength", "fineness": "fineness Blaine specific surface ground slag",
    "moisture": "moisture content drying", "totalFe": "total iron content mill scale iron oxide",
    "oil": "oil content mill scale de-oiling sintering", "contaminantsReport": "contaminants heavy metals oil mill scale",
}

MATERIAL_QUERY = {
    "bfs": "blast furnace slag granulated ground cement aggregate",
    "sms": "steel slag basic oxygen furnace aggregate free lime expansion metal recovery",
    "mill-scale": "mill scale iron oxide sinter briquette reduction oil moisture",
}


def tokenize(text: str) -> list[str]:
    text = unicodedata.normalize("NFKC", text)
    raw = re.findall(r"[A-Za-zÇĞİÖŞÜçğıöşü]+\d*[A-Za-z]*\d*|\d+(?:[.,]\d+)?", text)
    out = []
    for t in raw:
        tl = t.lower()
        if tl in STOP or len(tl) < 2 and not tl.isdigit():
            continue
        out.append(tl)
    return out


def expand_query(q: str) -> str:
    ql = q.lower()
    extra = [en for tr, en in TR_EN.items() if tr in ql]
    return q + " " + " ".join(extra)


@dataclass
class Chunk:
    id: str
    sourceId: str
    kind: str
    title: str
    year: Optional[int]
    url: Optional[str]
    page: Optional[int]
    pageEnd: Optional[int]
    section: Optional[str]
    table: Optional[str]
    text: str
    materials: list[str]
    processes: list[str]
    license: str

    def public(self, score: float, why: str) -> dict:
        return {
            "chunkId": self.id, "sourceId": self.sourceId, "kind": self.kind, "title": self.title, "year": self.year,
            "url": self.url, "page": self.page, "pageEnd": self.pageEnd, "section": self.section, "table": self.table,
            "text": self.text, "materials": self.materials, "processes": self.processes, "license": self.license,
            "score": round(score, 4), "matchedBy": why,
        }


SEMANTIC_MIN = 0.62  # cosine; semantic-only hits below this are dropped


def _unit(v) -> list[float]:
    vals = [float(x) for x in v]
    n = math.sqrt(math.fsum(x * x for x in vals)) or 1e-9
    return [x / n for x in vals]


class Corpus:
    K1 = 1.4
    B = 0.75

    def __init__(self, chunks: list[Chunk]):
        self.chunks = chunks
        self.by_id = {c.id: c for c in chunks}
        self.docs = [Counter(tokenize(f"{c.title} {c.section or ''} {c.table or ''} {c.text}")) for c in chunks]
        self.lens = [sum(d.values()) for d in self.docs]
        self.avg = sum(self.lens) / max(1, len(self.lens))
        df: Counter = Counter()
        for d in self.docs:
            df.update(d.keys())
        n = len(chunks)
        self.idf = {t: math.log(1 + (n - f + 0.5) / (f + 0.5)) for t, f in df.items()}
        self.vectors = None
        self.vector_ids: list[str] = []
        self._load_vectors()

    def _load_vectors(self) -> None:
        # Precomputed with scripts/build_embeddings.py and stored as JSON, so the serverless bundle needs no numpy.
        path = knowledge_dir() / "corpus" / "embeddings.json"
        if not path.is_file():
            return
        try:
            meta = json.loads(path.read_text(encoding="utf-8"))
            ids, rows = meta["ids"], meta["vectors"]
            if len(ids) != len(rows):
                return
            self.vectors = [_unit(r) for r in rows]
            self.vector_ids = list(ids)
        except Exception:  # noqa: BLE001 - embeddings are optional
            self.vectors = None
            self.vector_ids = []

    @property
    def documents(self) -> int:
        return len({(c.sourceId, c.url) for c in self.chunks if c.kind == "document"})

    def bm25(self, query: str) -> list[tuple[int, float]]:
        q = tokenize(expand_query(query))
        scores = []
        for i, d in enumerate(self.docs):
            s = 0.0
            for t in q:
                f = d.get(t)
                if not f:
                    continue
                s += self.idf.get(t, 0.0) * f * (self.K1 + 1) / (f + self.K1 * (1 - self.B + self.B * self.lens[i] / self.avg))
            if s > 0:
                scores.append((i, s))
        return sorted(scores, key=lambda x: -x[1])

    def semantic(self, query: str) -> Optional[list[tuple[int, float]]]:
        if self.vectors is None:
            return None
        from .ai import AIError, get_provider

        p = get_provider()
        if p is None:
            return None
        try:
            qv = p.embed([expand_query(query)], kind="query")[0]
        except AIError:
            return None
        v = _unit(qv)
        idx = {cid: i for i, cid in enumerate(self.vector_ids)}
        out = []
        for ci, c in enumerate(self.chunks):
            j = idx.get(c.id)
            if j is not None and len(self.vectors[j]) == len(v):
                out.append((ci, math.fsum(a * b for a, b in zip(self.vectors[j], v))))
        return sorted(out, key=lambda x: -x[1])

    def search(self, query: str, *, material: Optional[str] = None, process: Optional[str] = None, kinds: Optional[list[str]] = None,
               k: int = 8, min_score: float = 1.0, semantic: bool = True) -> dict:
        """semantic=False forces the deterministic BM25 path (no provider call), e.g. for the match engine's ranking."""
        def allowed(i: int) -> bool:
            c = self.chunks[i]
            return (material is None or material in c.materials) and (process is None or process in c.processes) and (kinds is None or c.kind in kinds)

        lex = [(i, s) for i, s in self.bm25(query) if allowed(i)]
        sem = self.semantic(query) if semantic else None
        method = "bm25"
        if sem is not None:
            sem = [(i, s) for i, s in sem if allowed(i)]
            method = "hybrid-rrf(bm25+gemini-embedding)"
            rrf: dict[int, float] = {}
            for rank, (i, _) in enumerate(lex[:50]):
                rrf[i] = rrf.get(i, 0) + 1 / (60 + rank)
            for rank, (i, _) in enumerate(sem[:50]):
                rrf[i] = rrf.get(i, 0) + 1 / (60 + rank)
            lex_s = dict(lex)
            ranked = sorted(rrf.items(), key=lambda x: -x[1])
            sem_s = dict(sem)
            # A chunk qualifies if it passes the lexical threshold, or (semantic-only) its cosine similarity is high.
            hits = [(i, s, "bm25+semantic" if i in lex_s else "semantic") for i, s in ranked
                    if (lex_s.get(i, 0.0) >= min_score) or (i not in lex_s and sem_s.get(i, 0.0) >= SEMANTIC_MIN)]
        else:
            hits = [(i, s, "bm25") for i, s in lex if s >= min_score]
        # Diversity: at most 3 chunks per source.
        per: Counter = Counter()
        out = []
        for i, s, why in hits:
            c = self.chunks[i]
            if per[c.sourceId] >= 3:
                continue
            per[c.sourceId] += 1
            out.append(c.public(s, why))
            if len(out) >= k:
                break
        return {"query": query, "method": method, "filters": {"material": material, "process": process, "kinds": kinds}, "results": out}


@lru_cache(maxsize=1)
def corpus() -> Corpus:
    path = knowledge_dir() / "corpus" / "chunks.jsonl"
    chunks: list[Chunk] = []
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                chunks.append(Chunk(**json.loads(line)))
    return Corpus(chunks)


def graph_context(material: str) -> list[dict]:
    """Transformation relations of the material (knowledge graph) with requirement labels and source titles."""
    kb = load()
    nodes = {n.id: n for n in kb.nodes}
    out = []
    for e in kb.edges:
        if material not in e.materials:
            continue
        out.append({
            "relationId": e.id,
            "from": nodes[e.source_node].label if e.source_node in nodes else e.source_node,
            "to": nodes[e.target_node].label if e.target_node in nodes else e.target_node,
            "carrier": e.carrier,
            "process": e.process,
            "routeIds": e.routeIds,
            "pretreatment": e.pretreatment,
            "requirements": [kb.requirement(r).label for r in e.requirementIds if kb.requirement(r)],
            "risks": e.risks,
            "legal": e.legal,
            "evidence": e.evidence,
            "atFacility": e.atFacility,
            "yield": e.yield_.model_dump() if getattr(e, "yield_", None) else None,
            "inScene": getattr(e, "scene", True) is not False,
            "sources": [{"sourceId": s.sourceId, "locator": s.locator, "title": (kb.source(s.sourceId).title if kb.source(s.sourceId) else s.sourceId)} for s in e.sources],
            "caveat": "Aday dönüşüm: verim, kütle dengesi ve tesis kapasitesi bilinmiyor; KARDEMİR'de uygulandığı doğrulanmadı." if e.atFacility != "VERIFIED_EXISTING" else None,
        })
    return out


def queries_for(material: str, missing: list[str]) -> list[str]:
    qs = [MATERIAL_QUERY[material]]
    for p in missing:
        if p in PARAM_QUERY:
            qs.append(f"{PARAM_QUERY[p]} {MATERIAL_QUERY[material].split()[0]} {MATERIAL_QUERY[material].split()[1]}")
    return qs


def evidence_pack(material: str, missing: list[str], k_total: int = 14) -> dict:
    """Retrieval for an analysed passport: material overview + one query per missing parameter, deduplicated."""
    c = corpus()
    seen: set[str] = set()
    results = []
    methods = set()
    per_query = []
    for q in queries_for(material, missing):
        r = c.search(q, material=material, k=4)
        methods.add(r["method"])
        got = []
        for hit in r["results"]:
            if hit["chunkId"] in seen:
                continue
            seen.add(hit["chunkId"])
            results.append(hit)
            got.append(hit["chunkId"])
        per_query.append({"query": q, "chunkIds": got})
        if len(results) >= k_total:
            break
    return {"method": " | ".join(sorted(methods)) or "bm25", "results": results[:k_total], "queries": per_query, "graph": graph_context(material)}
