import { useMemo } from 'react';
import type { MaterialId, NetworkEdge, NetworkNode, ResourceFlow, Verdict } from '../../domain/models';
import { MATERIAL_BY_ID } from '../../data/materials';
import { evaluatePassport } from '../../engine/compatibility';
import { discoverFlows } from '../../engine/graph';
import { useApp } from '../../state/store';
import { useNetwork } from '../../state/data';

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
}

export function useFlowPlan(): FlowPlan {
  const { flowMaterial, activeFlowId, passport } = useApp();
  const network = useNetwork();
  return useMemo(() => {
    const empty: FlowPlan = { material: null, color: '#fff', sceneColor: '#ff6b2c', flows: [], schedule: new Map(), activeNodes: new Set(), verdicts: new Map(), mutedEdges: new Set(), totalDuration: 0 };
    if (!flowMaterial) return empty;
    const flows = discoverFlows(network, flowMaterial);
    const verdicts = new Map<string, Verdict>();
    if (passport && passport.sample.materialId === flowMaterial) {
      for (const r of evaluatePassport(passport, MATERIAL_BY_ID[flowMaterial].routeIds)) verdicts.set(r.routeId, r.verdict);
    }
    const shown = activeFlowId ? flows.filter((f) => f.id === activeFlowId) : flows;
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
      f.nodeIds.forEach((n) => activeNodes.add(n));
    }
    // An edge shared with an admissible chain is not muted.
    for (const f of shown) {
      const v = f.routeId ? verdicts.get(f.routeId) : undefined;
      if (!(v === 'unsuitable' || v === 'insufficient')) f.edgeIds.forEach((id) => mutedEdges.delete(id));
    }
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
    };
  }, [flowMaterial, activeFlowId, passport, network]);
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
