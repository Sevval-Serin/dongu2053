import { useMemo } from 'react';
import type { MaterialId, NetworkEdge, NetworkNode, ResourceFlow, Verdict } from '../../domain/models';
import { MATERIAL_BY_ID } from '../../data/materials';
import { evaluatePassport } from '../../engine/compatibility';
import { discoverFlows } from '../../engine/graph';
import { useApp } from '../../state/store';
import { useNetwork } from '../../state/data';
import { useMatch } from '../../state/match';
import { selectedAlternative, useCircular } from '../../state/circular';
import { sceneAllocation, type Alternative, type DiscoveredLoop, type FlowStatus } from '../../services/circular';

export const EDGE_STEP = 0.85; // seconds between consecutive edges of a chain
export const EDGE_DRAW = 0.8; // seconds to draw one edge

/** Saturated variants of the material colours: the UI swatches are pale and vanish on the bright maquette. */
export const SCENE_TINT: Record<MaterialId, string> = {
  bfs: '#c08a17',
  sms: '#b9512a',
  'mill-scale': '#2f6aa3',
};

export interface FlowPlan {
  material: MaterialId | null;
  /** UI colour (swatches) */
  color: string;
  /** Scene colour (3D/2D flows) */
  sceneColor: string;
  flows: ResourceFlow[];
  /** edgeId → reveal delay (s) */
  schedule: Map<string, number>;
  activeNodes: Set<string>;
  /** route verdicts if a passport for this material exists */
  verdicts: Map<string, Verdict>;
  /** Edge ids belonging to chains the passport rules out (drawn muted). */
  mutedEdges: Set<string>;
  totalDuration: number;
  /** Where the highlighted flows come from: the backend's Phase 05 result, or the local (bundled) graph. */
  source: 'api' | 'local';
  /** Origin of the route verdicts used for muting: server engine (Phase 04 result) or the browser engine. */
  verdictSource: 'server' | 'browser' | 'none';
  /** Phase 05: allocated tonnes per scene edge / receiving scene node (empty unless an allocation is shown). */
  edgeTonnes: Map<string, number>;
  nodeTonnes: Map<string, number>;
  maxTonnes: number;
  /** Phase 05 focus shown in the scene: one discovered loop, or the allocation of the selected alternative. */
  focus: { kind: 'loop'; loop: DiscoveredLoop } | { kind: 'allocation'; alt: Alternative; loops: DiscoveredLoop[] } | null;
  /** Phase 05: backend flow status of each scene edge in focus (active / candidate / blocked / simulated). */
  edgeStatus: Map<string, FlowStatus>;
  /** Phase 05: steps in focus that the scene cannot draw (not represented in the maquette, or missing from the scene graph). */
  sceneMismatch: string[];
}

const STATUS_RANK: Record<FlowStatus, number> = { active: 0, candidate: 1, simulated: 2, blocked: 3 };

/** Backend flow status per scene edge and the steps the scene cannot draw. Nothing is invented: unknown edges are reported. */
export function sceneStatus(loops: DiscoveredLoop[], network: { edges: NetworkEdge[] }): { edgeStatus: Map<string, FlowStatus>; sceneMismatch: string[] } {
  const ids = new Set(network.edges.map((e) => e.id));
  const edgeStatus = new Map<string, FlowStatus>();
  const mismatch = new Set<string>();
  for (const lp of loops)
    for (const st of lp.steps) {
      if (!st.sceneEdgeId) {
        mismatch.add(`${st.fromLabel} → ${st.toLabel} (maket dışında)`);
        continue;
      }
      if (!ids.has(st.sceneEdgeId)) {
        mismatch.add(`${st.fromLabel} → ${st.toLabel} (sahne grafında yok: ${st.sceneEdgeId})`);
        continue;
      }
      const prev = edgeStatus.get(st.sceneEdgeId);
      // An edge shared by several paths takes its most usable status.
      if (!prev || STATUS_RANK[st.flowStatus] < STATUS_RANK[prev]) edgeStatus.set(st.sceneEdgeId, st.flowStatus);
    }
  return { edgeStatus, sceneMismatch: [...mismatch] };
}

const VERDICTS = new Set<Verdict>(['suitable', 'conditional', 'unsuitable', 'insufficient']);

/** Turn backend loops into scene flows (edge ids of the knowledge graph used by the scene). */
export function loopsToFlows(loops: DiscoveredLoop[], materialId: MaterialId, network: { edges: NetworkEdge[] }): ResourceFlow[] {
  const byId = new Map(network.edges.map((e) => [e.id, e]));
  return loops
    .filter((l) => l.sceneEdgeIds.length > 0)
    .map((l) => {
      const edges = l.sceneEdgeIds.filter((id) => byId.has(id));
      const nodeIds = edges.length ? [byId.get(edges[0])!.from, ...edges.map((id) => byId.get(id)!.to)] : [];
      return {
        id: `api:${l.loopId}`,
        materialId,
        pattern: l.kind === 'cycle' ? 'closed-loop' : l.length > 1 ? 'multi-stage' : 'direct',
        nodeIds: [...new Set(nodeIds)],
        edgeIds: edges,
        routeId: l.routeIds[0],
      } satisfies ResourceFlow;
    });
}

export function useFlowPlan(): FlowPlan {
  const { flowMaterial, activeFlowId, passport, ruleset, buyerSpec } = useApp();
  const network = useNetwork();
  const match = useMatch((s) => (s.passportId === passport?.id ? s.result : null));
  const circ = useCircular();
  const alt = selectedAlternative(circ);
  return useMemo(() => {
    const empty: FlowPlan = {
      material: null, color: '#fff', sceneColor: '#ff6b2c', flows: [], schedule: new Map(), activeNodes: new Set(), verdicts: new Map(), mutedEdges: new Set(),
      totalDuration: 0, source: 'local', verdictSource: 'none', edgeTonnes: new Map(), nodeTonnes: new Map(), maxTonnes: 0, focus: null,
      edgeStatus: new Map(), sceneMismatch: [],
    };
    if (!flowMaterial) return empty;
    const flows = discoverFlows(network, flowMaterial);
    const verdicts = new Map<string, Verdict>();
    let verdictSource: FlowPlan['verdictSource'] = 'none';
    if (passport && passport.sample.materialId === flowMaterial) {
      if (match && match.material.id === flowMaterial) {
        // Server engine (Phase 04 result, same ruleset and buyer specification as the match screen).
        for (const pw of match.pathways) if (VERDICTS.has(pw.technicalVerdict as Verdict)) verdicts.set(pw.routeId, pw.technicalVerdict as Verdict);
        verdictSource = 'server';
      } else {
        for (const r of evaluatePassport(passport, MATERIAL_BY_ID[flowMaterial].routeIds, { ruleset, buyerSpec })) verdicts.set(r.routeId, r.verdict);
        verdictSource = 'browser';
      }
    }
    // Phase 05 focus: only for the backend result of this very passport and material.
    const apiLoops = circ.loops && circ.passportId === passport?.id && circ.loops.material.id === flowMaterial ? circ.loops.loops : null;
    let focus: FlowPlan['focus'] = null;
    let shown: ResourceFlow[];
    let edgeTonnes = new Map<string, number>();
    let nodeTonnes = new Map<string, number>();
    const forcedMuted = new Set<string>();
    if (apiLoops && circ.sceneLoopId) {
      const loop = apiLoops.find((l) => l.loopId === circ.sceneLoopId);
      shown = loop ? loopsToFlows([loop], flowMaterial, network) : [];
      if (loop) focus = { kind: 'loop', loop };
    } else if (apiLoops && circ.sceneAllocation && alt && alt.result.status === 'optimal' && alt.result.material.id === flowMaterial) {
      const all = loopsToFlows(apiLoops, flowMaterial, network);
      ({ edgeTonnes, nodeTonnes } = sceneAllocation(apiLoops, alt.result.allocations));
      shown = all;
      for (const f of all) for (const id of f.edgeIds) if (!edgeTonnes.has(id)) forcedMuted.add(id);
      focus = { kind: 'allocation', alt, loops: apiLoops };
    } else {
      shown = activeFlowId ? flows.filter((f) => f.id === activeFlowId) : flows;
    }
    const { edgeStatus, sceneMismatch } = focus ? sceneStatus(focus.kind === 'loop' ? [focus.loop] : focus.loops.filter((l) => l.candidateIds.some((id) => alt?.result.allocations.some((a) => a.candidateId === id && (a.tonnes.value ?? 0) > 0))), network) : { edgeStatus: new Map<string, FlowStatus>(), sceneMismatch: [] };
    const schedule = new Map<string, number>();
    const activeNodes = new Set<string>();
    const mutedEdges = new Set<string>();
    let total = 0;
    for (const f of shown) {
      const v = f.routeId ? verdicts.get(f.routeId) : undefined;
      const muted = v === 'unsuitable' || v === 'insufficient';
      f.edgeIds.forEach((id, i) => {
        const d = i * EDGE_STEP;
        schedule.set(id, Math.min(schedule.get(id) ?? Infinity, d));
        if (muted) mutedEdges.add(id);
        total = Math.max(total, d + EDGE_DRAW);
      });
      if (!focus || focus.kind === 'loop' || f.edgeIds.some((id) => edgeTonnes.has(id))) f.nodeIds.forEach((n) => activeNodes.add(n));
    }
    // An edge shared with an admissible chain is not muted.
    for (const f of shown) {
      const v = f.routeId ? verdicts.get(f.routeId) : undefined;
      if (!(v === 'unsuitable' || v === 'insufficient')) f.edgeIds.forEach((id) => mutedEdges.delete(id));
    }
    // With an allocation shown, every scene edge that carries no allocated tonne is drawn muted.
    forcedMuted.forEach((id) => mutedEdges.add(id));
    edgeTonnes.forEach((_, id) => mutedEdges.delete(id));
    // A step the backend marks blocked never animates as an active flow.
    edgeStatus.forEach((st, id) => st === 'blocked' && mutedEdges.add(id));
    return {
      material: flowMaterial,
      color: MATERIAL_BY_ID[flowMaterial].color,
      sceneColor: SCENE_TINT[flowMaterial],
      flows,
      schedule,
      activeNodes,
      verdicts,
      mutedEdges,
      totalDuration: total,
      source: focus ? 'api' : 'local',
      verdictSource,
      edgeTonnes,
      nodeTonnes,
      maxTonnes: Math.max(0, ...edgeTonnes.values()),
      focus,
      edgeStatus,
      sceneMismatch,
    };
  }, [flowMaterial, activeFlowId, passport, network, match, ruleset, buyerSpec, circ.loops, circ.passportId, circ.sceneLoopId, circ.sceneAllocation, alt]);
}

/** Lookup helpers over the live network (API graph when reachable, bundled graph otherwise). */
export function useNetworkIndex() {
  const network = useNetwork();
  return useMemo(
    () => ({
      network,
      nodeById: new Map<string, NetworkNode>(network.nodes.map((n) => [n.id, n])),
      edgeById: new Map<string, NetworkEdge>(network.edges.map((e) => [e.id, e])),
    }),
    [network],
  );
}

export const EVIDENCE_LABEL = {
  verified: 'Doğrulanmış KARDEMİR süreci (yerleşim stilize)',
  representative: 'Temsili işleme adımı (Karabük’te doğrulanmadı)',
  'external-potential': 'Bölgesel potansiyel alıcı (temsili profil)',
} as const;

export const AT_FACILITY_LABEL: Record<NetworkEdge['atFacility'], string> = {
  VERIFIED_EXISTING: 'KARDEMİR’de mevcut (kaynakla doğrulandı)',
  NOT_VERIFIED: 'KARDEMİR’de uygulandığı doğrulanmadı',
  PROPOSED: 'Önerilen ilişki',
};

export const RELATION_EVIDENCE_LABEL: Record<NetworkEdge['relationEvidence'], string> = {
  ESTABLISHED: 'Literatürde yerleşik',
  CONDITIONAL: 'Koşullu (gereksinimler sağlanırsa)',
  NOT_RECOMMENDED: 'Literatürde önerilmiyor',
  UNVERIFIED: 'Kaynakla desteklenmedi',
};
