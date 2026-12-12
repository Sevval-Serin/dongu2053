"""Read-only knowledge base loaded from the versioned JSON files under `knowledge/`.

The same files are bundled into the frontend as its offline fallback, so there is exactly one source of truth.
Phase 02 needs no database: the knowledge base is read-only and ships with the deployment. Phase 03 writes (user
passports, uploaded lab reports, AI extractions) need a managed PostgreSQL; SQLite is not persistent on Vercel.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

from .models import (
    CityIndustrialProfile,
    DataSource,
    GraphNode,
    IndustrialFacility,
    LiteratureRange,
    MaterialSample,
    MaterialType,
    ProductionProcess,
    TechnicalRequirement,
    TransformationPath,
    TransformationRoute,
)


def knowledge_dir() -> Path:
    env = os.environ.get("DONGU_KNOWLEDGE_DIR")
    if env:
        return Path(env)
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "knowledge"
        if (candidate / "sources.json").is_file():
            return candidate
    raise FileNotFoundError("knowledge/ directory not found")


def _read(name: str) -> Any:
    with open(knowledge_dir() / name, encoding="utf-8") as fh:
        return json.load(fh)


@dataclass
class KnowledgeBase:
    sources: list[DataSource]
    materials: list[MaterialType]
    routes: list[TransformationRoute]
    sector_labels: dict[str, str]
    samples: list[MaterialSample]
    ranges: list[LiteratureRange]
    requirements: list[TechnicalRequirement]
    ruleset_id: str
    buyer_spec_templates: list[dict[str, Any]]
    processes: list[ProductionProcess]
    facilities: list[IndustrialFacility]
    regional_candidates: dict[str, Any]
    cities: list[CityIndustrialProfile]
    pilot_code: int
    pending_user_sectors: dict[str, str]
    graph_meta: dict[str, Any]
    nodes: list[GraphNode]
    edges: list[TransformationPath]
    demo: dict[str, Any]
    raw_graph: dict[str, Any] = field(repr=False, default_factory=dict)

    # ── indexes ──
    def source(self, sid: str) -> DataSource | None:
        return next((s for s in self.sources if s.id == sid), None)

    def material(self, mid: str) -> MaterialType | None:
        return next((m for m in self.materials if m.id == mid), None)

    def route(self, rid: str) -> TransformationRoute | None:
        return next((r for r in self.routes if r.id == rid), None)

    def sample(self, sid: str) -> MaterialSample | None:
        return next((s for s in self.samples if s.id == sid), None)

    def requirement(self, rid: str) -> TechnicalRequirement | None:
        return next((r for r in self.requirements if r.id == rid), None)

    def city(self, code: int) -> CityIndustrialProfile | None:
        return next((c for c in self.cities if c.provinceCode == code), None)

    # ── integrity ──
    def integrity_errors(self) -> list[str]:
        """Referential checks: every cited source, node, requirement and route must exist."""
        errors: list[str] = []
        sids = {s.id for s in self.sources}
        rids = {r.id for r in self.requirements}
        routes = {r.id for r in self.routes}
        nodes = {n.id for n in self.nodes}
        states = {s["id"] for s in self.graph_meta.get("materialStates", [])}
        for s in self.samples:
            if s.sourceId not in sids:
                errors.append(f"sample {s.id}: unknown source {s.sourceId}")
            if s.isKardemir:
                errors.append(f"sample {s.id}: literature samples must not be labelled KARDEMİR")
            if s.derivedFromSampleId and not self.sample(s.derivedFromSampleId):
                errors.append(f"sample {s.id}: unknown parent {s.derivedFromSampleId}")
        for r in self.ranges:
            if r.sourceId not in sids:
                errors.append(f"range {r.id}: unknown source {r.sourceId}")
        for q in self.requirements:
            if q.sourceRef and q.sourceRef.sourceId not in sids:
                errors.append(f"requirement {q.id}: unknown source {q.sourceRef.sourceId}")
            if q.routeId not in routes:
                errors.append(f"requirement {q.id}: unknown route {q.routeId}")
            if q.verification in ("NOT_ACCESSIBLE", "BUYER_SPEC_REQUIRED") and q.value is not None:
                errors.append(f"requirement {q.id}: threshold present although marked {q.verification}")
        for e in self.edges:
            if e.source_node not in nodes or e.target_node not in nodes:
                errors.append(f"edge {e.id}: unknown node")
            for ref in e.sources:
                if ref.sourceId not in sids:
                    errors.append(f"edge {e.id}: unknown source {ref.sourceId}")
            for rq in e.requirementIds:
                if rq not in rids:
                    errors.append(f"edge {e.id}: unknown requirement {rq}")
            for rt in e.routeIds:
                if rt not in routes:
                    errors.append(f"edge {e.id}: unknown route {rt}")
            for st in (e.input, e.output):
                if st not in states:
                    errors.append(f"edge {e.id}: unknown material state {st}")
        for f in self.facilities:
            for qty in f.quantities:
                if qty.sourceId not in sids:
                    errors.append(f"facility {f.id}: quantity {qty.id} unknown source")
        return errors


@lru_cache(maxsize=1)
def load() -> KnowledgeBase:
    mats = _read("materials.json")
    reqs = _read("requirements.json")
    facs = _read("facilities.json")
    cities = _read("cities.json")
    graph = _read("graph.json")
    return KnowledgeBase(
        sources=[DataSource.model_validate(s) for s in _read("sources.json")["sources"]],
        materials=[MaterialType.model_validate(m) for m in mats["materials"]],
        routes=[TransformationRoute.model_validate(r) for r in mats["routes"]],
        sector_labels=mats["sectorLabels"],
        samples=[MaterialSample.model_validate(s) for s in _read("samples.json")["samples"]],
        ranges=[LiteratureRange.model_validate(r) for r in _read("literature-ranges.json")["ranges"]],
        requirements=[TechnicalRequirement.model_validate(r) for r in reqs["requirements"]],
        ruleset_id=reqs["id"],
        buyer_spec_templates=reqs["buyerSpecTemplates"],
        processes=[ProductionProcess.model_validate(p) for p in _read("processes.json")["processes"]],
        facilities=[IndustrialFacility.model_validate(f) for f in facs["facilities"]],
        regional_candidates=facs["regionalCandidates"],
        cities=[CityIndustrialProfile.model_validate(c) for c in cities["profiles"]],
        pilot_code=cities["pilotProvinceCode"],
        pending_user_sectors=cities["pendingUserSectors"],
        graph_meta={k: v for k, v in graph.items() if k not in ("nodes", "edges")},
        nodes=[GraphNode.model_validate(n) for n in graph["nodes"]],
        edges=[TransformationPath.model_validate(e) for e in graph["edges"]],
        demo=_read("demo/demo.json"),
        raw_graph=graph,
    )
