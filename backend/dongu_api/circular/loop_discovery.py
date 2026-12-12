"""Phase 05 multi-step circular loop discovery on a facility-level graph.

Graph construction (for the passport's material):
  • process nodes and relations of knowledge/graph.json (KARDEMİR units are verified; processing steps are representative);
  • every Phase 04 candidate (real facility or simulated buyer) is attached to the TERMINAL relation of its route:
      – a candidate on the source's own site re-uses the existing relation (e.g. recovered metal → KARDEMİR BOF);
      – any other candidate gets its own relation from the same predecessor node to a facility node (fac:<id>) or a
        simulated buyer node (sim:<id>); a relation that would "return" into another company's production is an
        inter-company supply, never a return to the origin;
  • relations marked NOT_RECOMMENDED in the literature and candidates excluded by Phase 04 are pruned (and reported).

Enumeration:
  • elementary cycles with 3 ≤ length ≤ 6 that carry the material (at least one by-product relation):
    Tarjan SCC pruning + depth-bounded DFS from a canonical (lowest-index) start node. Johnson's blocking sets are not
    used because they are not sound together with a length bound; on graphs of this size bounded DFS is exact and fast;
  • open chains: from each by-product relation along material relations until the chain ends at a user.
De-duplication: a cycle is identified by the canonical rotation of its relation ids; a chain by its relation sequence.

Classification:
  verified_production_loop  every relation verified at the facility AND every candidate relation 'eligible'
  candidate_loop            literature-supported cycle, not verified at the facility (or conditional candidates)
  graph_cycle_unverified    contains an unsupported relation or a candidate with insufficient data
  open_chain                the material leaves to another sector / company; the loop does not close
A graph cycle is a mathematical property of the knowledge graph; it is never presented as a physically operating loop
unless it is classified verified_production_loop (none with the current data).
"""

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

from .. import matching as mx
from ..kb import KnowledgeBase, load
from .schemas import LoopDiscoverRequest

EVIDENCE_RANK = {"ESTABLISHED": 3, "CONDITIONAL": 2, "UNVERIFIED": 1, "NOT_RECOMMENDED": 0}
EVIDENCE_LABEL = {"ESTABLISHED": "Literatürde yerleşik", "CONDITIONAL": "Koşullu (gereksinimler sağlanırsa)", "UNVERIFIED": "Kaynakla desteklenmedi",
                  "NOT_RECOMMENDED": "Literatürde önerilmiyor"}
AT_FACILITY_LABEL = {"VERIFIED_EXISTING": "Tesiste mevcut (doğrulandı)", "NOT_VERIFIED": "Tesiste uygulandığı doğrulanmadı", "PROPOSED": "Önerilen ilişki"}
CLASS_LABEL = {
    "verified_production_loop": "Doğrulanmış üretim döngüsü",
    "candidate_loop": "Aday döngü (graf döngüsü, tesiste doğrulanmadı)",
    "graph_cycle_unverified": "Doğrulanmamış graf döngüsü",
    "open_chain": "Açık dönüşüm zinciri",
}
CLASS_NOTE = {
    "verified_production_loop": "Tüm ilişkiler tesiste doğrulanmış ve tüm aday bağlantılar uygun.",
    "candidate_loop": "Bilgi grafında malzeme kendisini üreten sürece geri dönüyor ve ilişkiler literatürle destekleniyor; ancak ilişkinin tesiste uygulandığı doğrulanmadı. Fiziksel olarak işleyen bir döngü değildir.",
    "graph_cycle_unverified": "Graf üzerinde kapanan bir yol; en az bir ilişki kaynakla desteklenmiyor veya aday için kritik veri eksik.",
    "open_chain": "Malzeme başka bir sektöre veya işletmeye gider; döngü kapanmaz.",
}
DISCLAIMER = ("Döngü keşfi bilgi grafı üzerinde yapısal bir analizdir. 'Aday döngü' ve 'graf döngüsü' fiziksel olarak doğrulanmış endüstriyel "
              "döngü anlamına gelmez; gerçekleşmiş bir malzeme transferi göstermez. Teknik uygunluk Faz 02/04 motorlarından alınır.")


@dataclass
class FNode:
    id: str
    label: str
    kind: str
    category: str  # VERIFIED_FACILITY | REPRESENTATIVE | SIMULATED
    facilityId: Optional[str] = None
    operator: Optional[str] = None
    sceneNodeId: Optional[str] = None
    provinceName: Optional[str] = None


@dataclass
class FEdge:
    id: str
    src: str
    dst: str
    kind: str
    carrier: str
    process: str
    input: str
    output: str
    materials: list[str]
    routeIds: list[str]
    evidence: str
    atFacility: str
    sources: list[dict[str, Any]]
    sceneEdgeId: Optional[str]
    candidateId: Optional[str] = None
    candidateStatus: Optional[str] = None
    simulated: bool = False
    risks: list[str] = field(default_factory=list)


def _operator(kb: KnowledgeBase, facility_id: Optional[str]) -> Optional[str]:
    if not facility_id:
        return None
    f = next((x for x in kb.facilities if x.id == facility_id), None)
    return (f.operator or f.name) if f else facility_id


def build_graph(kb: KnowledgeBase, d: mx.DiscoverResponse) -> tuple[dict[str, FNode], list[FEdge], list[dict[str, Any]]]:
    material = d.material["id"]
    source_fac = d.source.get("facilityId")
    nodes: dict[str, FNode] = {}
    for n in kb.nodes:
        cat = "VERIFIED_FACILITY" if n.evidence == "verified" else "REPRESENTATIVE"
        nodes[n.id] = FNode(id=n.id, label=n.label, kind=n.kind, category=cat, facilityId=n.facilityId, operator=_operator(kb, n.facilityId), sceneNodeId=n.id)
    pruned: list[dict[str, Any]] = []
    edges: list[FEdge] = []
    for e in kb.edges:
        if e.kind != "mainline" and material not in e.materials:
            continue
        if e.evidence == "NOT_RECOMMENDED":
            pruned.append({"edgeId": e.id, "reason": "NOT_RECOMMENDED", "detail": f"{e.carrier}: literatürde önerilmiyor — döngü/zincir aramasına alınmadı."})
            continue
        edges.append(FEdge(id=e.id, src=e.source_node, dst=e.target_node, kind=e.kind, carrier=e.carrier, process=e.process, input=e.input, output=e.output,
                           materials=list(e.materials), routeIds=list(e.routeIds), evidence=e.evidence, atFacility=e.atFacility,
                           sources=[s.model_dump() for s in e.sources], sceneEdgeId=e.id if e.scene else None, risks=list(e.risks)))
    by_id = {e.id: e for e in edges}

    all_cands = d.candidates + d.simulated + d.excluded
    expanded_terminal: set[str] = set()
    for c in all_cands:
        rid = c.route["id"]
        chain = [x for x in mx.route_chain(kb, rid) if x.id in by_id]
        if not chain:
            continue
        term = by_id[chain[-1].id]
        fid = c.facility["id"]
        if c.status == "excluded":
            pruned.append({"edgeId": f"{term.id}@{fid}", "reason": "excluded", "detail": f"{c.facility['name']}: Faz 04 eşleştirmesinde elendi."})
            continue
        target_node = nodes.get(term.dst)
        same_site = c.kind == "facility" and fid == source_fac and (target_node is None or target_node.facilityId in (None, fid))
        if same_site and (target_node is None or target_node.facilityId == fid or target_node.category == "REPRESENTATIVE"):
            # The relation already represents this candidate (receiving process on the source's own site).
            if term.candidateId is None:
                term.candidateId, term.candidateStatus = c.candidateId, c.status
                continue
        nid = ("sim:" if c.kind == "simulated_buyer" else "fac:") + fid
        if nid not in nodes:
            nodes[nid] = FNode(id=nid, label=c.facility["name"], kind=c.route["receivingProcess"],
                               category="SIMULATED" if c.kind == "simulated_buyer" else "VERIFIED_FACILITY", facilityId=None if c.kind == "simulated_buyer" else fid,
                               operator=None if c.kind == "simulated_buyer" else (c.facility.get("operator") or c.facility["name"]),
                               sceneNodeId=term.dst if (target_node and target_node.facilityId is None) else None,
                               provinceName=c.facility.get("provinceName") or c.facility.get("region"))
        rep_target = target_node is not None and target_node.facilityId is None
        edges.append(FEdge(id=f"{term.id}@{fid}", src=term.src, dst=nid, kind="supply" if term.kind == "return" else term.kind, carrier=term.carrier,
                           process=term.process, input=term.input, output=term.output, materials=list(term.materials), routeIds=[rid],
                           evidence=term.evidence, atFacility="NOT_VERIFIED", sources=term.sources, sceneEdgeId=term.sceneEdgeId if rep_target else None,
                           candidateId=c.candidateId, candidateStatus=c.status, simulated=c.kind == "simulated_buyer", risks=term.risks))
        if rep_target:
            expanded_terminal.add(term.id)
    # A representative terminal relation replaced by real/simulated candidates is dropped (its node stays as scene context).
    edges = [e for e in edges if not (e.id in expanded_terminal and e.candidateId is None)]
    return nodes, edges, pruned


# ═══════════════════════════ Enumeration ═══════════════════════════


def _tarjan(nodes: list[str], out: dict[str, list[FEdge]]) -> list[set[str]]:
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    stack: list[str] = []
    on: set[str] = set()
    comps: list[set[str]] = []
    counter = [0]

    def strong(v: str) -> None:
        index[v] = low[v] = counter[0]
        counter[0] += 1
        stack.append(v)
        on.add(v)
        for e in out.get(v, []):
            w = e.dst
            if w not in index:
                strong(w)
                low[v] = min(low[v], low[w])
            elif w in on:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = set()
            while True:
                w = stack.pop()
                on.discard(w)
                comp.add(w)
                if w == v:
                    break
            comps.append(comp)

    for v in nodes:
        if v not in index:
            strong(v)
    return comps


def find_cycles(nodes: list[str], edges: list[FEdge], min_len: int, max_len: int) -> list[list[FEdge]]:
    out: dict[str, list[FEdge]] = {}
    for e in edges:
        out.setdefault(e.src, []).append(e)
    order = {n: i for i, n in enumerate(sorted(nodes))}
    cycles: list[list[FEdge]] = []
    for comp in _tarjan(sorted(nodes), out):
        if len(comp) < 2:
            continue
        for start in sorted(comp, key=lambda n: order[n]):
            s = order[start]

            def dfs(v: str, path: list[FEdge], seen: set[str]) -> None:
                for e in out.get(v, []):
                    if e.dst not in comp:
                        continue
                    if e.dst == start:
                        if min_len <= len(path) + 1 <= max_len:
                            cycles.append(path + [e])
                    elif order[e.dst] > s and e.dst not in seen and len(path) + 1 < max_len:
                        dfs(e.dst, path + [e], seen | {e.dst})

            dfs(start, [], {start})
    return cycles


def find_chains(edges: list[FEdge], material: str, max_len: int) -> list[list[FEdge]]:
    out: dict[str, list[FEdge]] = {}
    for e in edges:
        out.setdefault(e.src, []).append(e)
    chains: list[list[FEdge]] = []
    for start in [e for e in edges if e.kind == "byproduct" and material in e.materials]:
        origin = start.src

        def walk(v: str, path: list[FEdge], seen: set[str]) -> None:
            nxt = [e for e in out.get(v, []) if e.kind not in ("mainline", "byproduct") and material in e.materials and e.dst not in seen]
            if path[-1].kind == "return" or not nxt or len(path) >= max_len:
                chains.append(path)
                return
            for e in nxt:
                walk(e.dst, path + [e], seen | {e.dst})

        walk(start.dst, [start], {origin, start.dst})
    return chains


def canonical(edge_ids: list[str]) -> tuple[str, ...]:
    k = min(range(len(edge_ids)), key=lambda i: edge_ids[i:] + edge_ids[:i])
    return tuple(edge_ids[k:] + edge_ids[:k])


# ═══════════════════════════ Output ═══════════════════════════


class LoopStep(BaseModel):
    edgeId: str
    sceneEdgeId: Optional[str]
    fromId: str
    fromLabel: str
    toId: str
    toLabel: str
    kind: str
    carrier: str
    process: str
    inputState: str
    outputState: str
    evidence: str
    evidenceLabel: str
    atFacility: str
    atFacilityLabel: str
    candidateId: Optional[str]
    technicalStatus: Optional[str]
    technicalStatusLabel: Optional[str]
    verified: bool
    simulated: bool
    sources: list[dict[str, Any]]
    risks: list[str]
    sceneFromNodeId: Optional[str] = Field(default=None, description="Karabük sahnesindeki kaynak düğüm; adım sahnede temsil edilmiyorsa null.")
    sceneToNodeId: Optional[str] = Field(default=None, description="Karabük sahnesindeki hedef düğüm; adım sahnede temsil edilmiyorsa null.")
    flowStatus: Literal["active", "candidate", "blocked", "simulated"] = Field(
        description="active: tesiste doğrulanmış ilişki ve teknik engel yok · candidate: teknik olarak mümkün, tesiste doğrulanmamış · "
                    "blocked: kritik veri eksik (tahsis yapılmaz) · simulated: simülasyon alıcısı veya bağlantısı")


class LoopNode(BaseModel):
    id: str
    label: str
    kind: str
    category: str
    operator: Optional[str]
    facilityId: Optional[str]
    sceneNodeId: Optional[str]
    provinceName: Optional[str]


class DiscoveredLoop(BaseModel):
    loopId: str
    kind: str  # cycle | chain
    loopClass: str
    classLabel: str
    classNote: str
    length: int
    nodes: list[LoopNode]
    steps: list[LoopStep]
    companies: list[str]
    multiCompany: bool
    routeIds: list[str]
    candidateIds: list[str]
    technicalStatus: str
    technicalStatusLabel: str
    routeTechnical: list[dict[str, Any]]
    unverifiedSteps: int
    reliability: dict[str, str]
    sources: list[dict[str, Any]]
    sceneEdgeIds: list[str]
    sceneNodeIds: list[str]
    simulated: bool
    explanation: str


class LoopDiscoverResponse(BaseModel):
    discoveryId: str
    generatedAt: str
    material: dict[str, Any]
    source: dict[str, Any]
    parameters: dict[str, Any]
    loops: list[DiscoveredLoop]
    counts: dict[str, int]
    graph: dict[str, Any]
    pruned: list[dict[str, Any]]
    completionHints: list[str]
    limitations: list[str]
    disclaimer: str


STATUS_ORDER = {"eligible": 0, "conditional": 1, "insufficient_data": 2, "not_evaluated": 3}


def _scene_end(kb: KnowledgeBase, scene_edge_id: Optional[str], end: str) -> Optional[str]:
    """Scene node at one end of a step: only from the scene edge the step really maps to (never guessed)."""
    if not scene_edge_id:
        return None
    ge = next((x for x in kb.edges if x.id == scene_edge_id), None)
    return getattr(ge, end, None) if ge is not None else None


def _flow_status(e: "FEdge", dst: "FNode", technical: Optional[str]) -> str:
    if e.simulated or dst.category == "SIMULATED":
        return "simulated"
    if technical == "insufficient_data":
        return "blocked"
    return "active" if e.atFacility == "VERIFIED_EXISTING" else "candidate"


def _state_label(kb: KnowledgeBase, sid: str) -> str:
    st = next((s for s in kb.graph_meta.get("materialStates", []) if s.get("id") == sid), None) if isinstance(kb.graph_meta, dict) else None
    if st is None:
        st = next((s for s in kb.raw_graph.get("materialStates", []) if s.get("id") == sid), None)
    return st["label"] if st else sid


def classify(kind: str, unverified_steps: int, candidate_statuses: list[str], weakest_evidence: str, simulated: bool) -> str:
    """Production loop vs. mathematical graph cycle (pure function)."""
    if kind == "chain":
        return "open_chain"
    if (unverified_steps == 0 and candidate_statuses and all(s == "eligible" for s in candidate_statuses) and not simulated
            and weakest_evidence in ("ESTABLISHED", "CONDITIONAL")):
        return "verified_production_loop"
    worst = max(candidate_statuses, key=lambda x: STATUS_ORDER.get(x, 9), default="not_evaluated")
    if weakest_evidence in ("UNVERIFIED", "NOT_RECOMMENDED") or worst in ("insufficient_data", "not_evaluated") or simulated:
        return "graph_cycle_unverified"
    return "candidate_loop"


def _describe(kb: KnowledgeBase, path: list[FEdge], kind: str, nodes: dict[str, FNode], d: mx.DiscoverResponse) -> DiscoveredLoop:
    ids = [e.id for e in path]
    key = canonical(ids) if kind == "cycle" else tuple(ids)
    loop_id = "lp-" + hashlib.sha1("|".join(key).encode("utf-8")).hexdigest()[:12]
    if kind == "cycle":
        k = ids.index(key[0])
        path = path[k:] + path[:k]
        # Start the presentation at the by-product relation when there is one.
        bi = next((i for i, e in enumerate(path) if e.kind == "byproduct"), 0)
        path = path[bi:] + path[:bi]
    node_ids = [path[0].src] + [e.dst for e in path]
    if kind == "cycle":
        node_ids = node_ids[:-1]
    ns = [nodes[n] for n in node_ids]
    steps: list[LoopStep] = []
    for e in path:
        st = e.candidateStatus
        steps.append(LoopStep(
            edgeId=e.id, sceneEdgeId=e.sceneEdgeId, fromId=e.src, fromLabel=nodes[e.src].label, toId=e.dst, toLabel=nodes[e.dst].label, kind=e.kind,
            carrier=e.carrier, process=e.process, inputState=_state_label(kb, e.input), outputState=_state_label(kb, e.output), evidence=e.evidence,
            evidenceLabel=EVIDENCE_LABEL.get(e.evidence, e.evidence), atFacility=e.atFacility, atFacilityLabel=AT_FACILITY_LABEL.get(e.atFacility, e.atFacility),
            candidateId=e.candidateId, technicalStatus=st, technicalStatusLabel=mx.STATUS_LABEL.get(st) if st else None,
            verified=e.atFacility == "VERIFIED_EXISTING", simulated=e.simulated,
            sources=[{"sourceId": s["sourceId"], "locator": s.get("locator"), "title": (kb.source(s["sourceId"]).title if kb.source(s["sourceId"]) else s["sourceId"])}
                     for s in e.sources],
            risks=e.risks, sceneFromNodeId=_scene_end(kb, e.sceneEdgeId, "source_node"), sceneToNodeId=_scene_end(kb, e.sceneEdgeId, "target_node"),
            flowStatus=_flow_status(e, nodes[e.dst], st)))
    cand_steps = [s for s in steps if s.technicalStatus]
    worst = max((s.technicalStatus for s in cand_steps), key=lambda x: STATUS_ORDER[x], default="not_evaluated")  # type: ignore[arg-type]
    simulated = any(s.simulated for s in steps) or any(n.category == "SIMULATED" for n in ns)
    unverified = sum(1 for s in steps if not s.verified)
    weakest_ev = min((e.evidence for e in path), key=lambda x: EVIDENCE_RANK.get(x, 0))
    cls = classify(kind, unverified, [s.technicalStatus for s in cand_steps if s.technicalStatus], weakest_ev, simulated)
    companies = list(dict.fromkeys(n.operator for n in ns if n.operator))
    if any(n.category == "SIMULATED" for n in ns):
        companies.append("Simüle alıcı (gerçek değil)")
    if unverified == 0 and weakest_ev == "ESTABLISHED" and not simulated:
        rel = {"level": "verified", "label": "Doğrulanmış", "basis": "Tüm ilişkiler tesiste doğrulanmış ve literatürde yerleşik."}
    elif weakest_ev in ("ESTABLISHED", "CONDITIONAL") and not simulated and worst != "insufficient_data":
        rel = {"level": "literature_supported", "label": "Literatürle destekli, tesiste doğrulanmamış",
               "basis": f"{unverified}/{len(steps)} ilişki tesiste doğrulanmadı; en zayıf literatür kanıtı: {EVIDENCE_LABEL[weakest_ev].lower()}."}
    else:
        rel = {"level": "weak", "label": "Zayıf",
               "basis": "Simüle alıcı, kritik veri eksikliği veya kaynakla desteklenmeyen ilişki içeriyor."}
    srcs: dict[str, dict[str, Any]] = {}
    for s in steps:
        for x in s.sources:
            srcs.setdefault(x["sourceId"], x)
    route_ids = list(dict.fromkeys(r for e in path for r in e.routeIds))
    pw = {p.routeId: p for p in d.pathways}
    route_tech = [{"routeId": r, "routeName": pw[r].routeName, "verdict": pw[r].technicalVerdict, "label": pw[r].technicalLabel} for r in route_ids if r in pw]
    cand_ids = [s.candidateId for s in cand_steps if s.candidateId]
    head = " → ".join([ns[0].label] + [s.toLabel for s in steps])
    if kind == "cycle":
        expl = (f"{head}. Malzeme {len(steps)} adımda kendisini üreten sürece geri dönüyor. " + CLASS_NOTE[cls]
                + (f" Bu döngüde {len(companies)} işletme yer alıyor." if len(companies) > 1 else " Döngü tek işletme içinde kalıyor."))
    else:
        last = steps[-1]
        expl = (f"{head}. " + CLASS_NOTE[cls] + (f" Son bağlantının teknik durumu: {last.technicalStatusLabel}." if last.technicalStatusLabel else
                " Bu zincirin sonunda değerlendirilebilen bir aday tesis yok (temsili bölgesel alıcı)."))
    if route_tech:
        expl += " Rota teknik değerlendirmesi (Faz 02): " + "; ".join(f"{t['routeName']}: {t['label']}" for t in route_tech) + "."
    return DiscoveredLoop(
        loopId=loop_id, kind=kind, loopClass=cls, classLabel=CLASS_LABEL[cls], classNote=CLASS_NOTE[cls], length=len(steps),
        nodes=[LoopNode(id=n.id, label=n.label, kind=n.kind, category=n.category, operator=n.operator, facilityId=n.facilityId, sceneNodeId=n.sceneNodeId,
                        provinceName=n.provinceName) for n in ns],
        steps=steps, companies=companies, multiCompany=len([c for c in companies if not c.startswith("Simüle")]) > 1, routeIds=route_ids, candidateIds=cand_ids,
        technicalStatus=worst, technicalStatusLabel=mx.STATUS_LABEL.get(worst, "Aday değerlendirmesi yok"), routeTechnical=route_tech, unverifiedSteps=unverified, reliability=rel,
        sources=list(srcs.values()), sceneEdgeIds=[s.sceneEdgeId for s in steps if s.sceneEdgeId], sceneNodeIds=list(dict.fromkeys(n.sceneNodeId for n in ns if n.sceneNodeId)),
        simulated=simulated, explanation=expl)


def discover_loops(req: LoopDiscoverRequest, *, kb: Optional[KnowledgeBase] = None, facilities=None, buyers=None, retriever=None) -> LoopDiscoverResponse:
    kb = kb or load()
    d = mx.discover(mx.DiscoverRequest(passport=req.passport, options=req.options), kb=kb, facilities=facilities, buyers=buyers, retriever=retriever)
    material = d.material["id"]
    nodes, edges, pruned = build_graph(kb, d)
    cycles = find_cycles(list(nodes), edges, req.minLength, req.maxLength)
    cycles = [c for c in cycles if any(e.kind == "byproduct" and material in e.materials for e in c)]
    seen: set[tuple[str, ...]] = set()
    loops: list[DiscoveredLoop] = []
    for c in cycles:
        key = canonical([e.id for e in c])
        if key in seen:
            continue
        seen.add(key)
        loops.append(_describe(kb, c, "cycle", nodes, d))
    cycle_edges = [set(k) for k in seen]
    if req.includeOpenChains:
        chain_seen: set[tuple[str, ...]] = set()
        for ch in find_chains(edges, material, req.maxLength):
            ids = tuple(e.id for e in ch)
            if ids in chain_seen:
                continue
            chain_seen.add(ids)
            if ch[-1].kind == "return" and any(set(ids) <= ce for ce in cycle_edges):
                continue  # represented by the cycle
            if ch[-1].kind == "return":
                continue  # a return that does not close a bounded cycle is reported via the cycle search parameters
            loops.append(_describe(kb, ch, "chain", nodes, d))
    rank = {"verified_production_loop": 0, "candidate_loop": 1, "graph_cycle_unverified": 2, "open_chain": 3}
    loops.sort(key=lambda lp: (rank[lp.loopClass], STATUS_ORDER.get(lp.technicalStatus, 9), lp.simulated, -lp.length, lp.loopId))
    counts = {k: sum(1 for lp in loops if lp.loopClass == k) for k in rank}
    counts["multiCompanyCycles"] = sum(1 for lp in loops if lp.kind == "cycle" and lp.multiCompany)
    counts["total"] = len(loops)
    hints: list[str] = []
    if counts["multiCompanyCycles"] == 0:
        hints.append("Mevcut doğrulanmış veriyle birden fazla işletmeyi kapsayan kapalı döngü bulunamadı. Bunun için alıcı tesislerin çıktılarından "
                     "(ör. çimento/inşaat atığı, ikincil agrega) KARDEMİR'e veya başka bir işletmeye geri dönen, kaynakla desteklenen ilişkiler "
                     "bilgi grafına eklenmelidir; bu ilişkiler uydurulmadı.")
    if counts["verified_production_loop"] == 0 and any(lp.kind == "cycle" for lp in loops):
        hints.append("Bulunan döngülerin hiçbiri tesiste doğrulanmadı: KARDEMİR'de ilgili ilişkinin (ör. tufalin sinterde kullanımı) uygulandığını gösteren bir kaynak gerekir.")
    return LoopDiscoverResponse(
        discoveryId=f"l-{uuid.uuid4().hex[:10]}", generatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), material=d.material, source=d.source,
        parameters={"minLength": req.minLength, "maxLength": req.maxLength, "includeOpenChains": req.includeOpenChains, "ruleset": req.options.ruleset,
                    "algorithm": "Tarjan SCC + uzunluk sınırlı DFS (kanonik başlangıç) · açık zincirler için DFS · kanonik rotasyonla tekilleştirme"},
        loops=loops, counts=counts,
        graph={"nodes": len(nodes), "edges": len(edges), "candidateEdges": sum(1 for e in edges if e.candidateId), "matchId": d.matchId},
        pruned=pruned, completionHints=hints,
        limitations=["Graf süreç düzeyindedir; temsili işleme adımlarının Karabük'te mevcut olduğu doğrulanmadı.",
                     "Döngü uzunluğu 3–6 adımla sınırlıdır; açık zincirlerde alt sınır uygulanmaz.",
                     "Kapasite ve miktar döngü keşfinde kullanılmaz; nicel uygunluk optimizasyon motorunda değerlendirilir."],
        disclaimer=DISCLAIMER)
