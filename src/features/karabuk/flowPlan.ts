import { useMemo } from 'react';
import type { MaterialId, ResourceFlow, Verdict } from '../../domain/models';
import { KARABUK_NETWORK } from '../../data/karabuk-network';
import { MATERIAL_BY_ID } from '../../data/materials';
import { evaluatePassport } from '../../engine/compatibility';
import { discoverFlows } from '../../engine/graph';
import { useApp } from '../../state/store';

export const EDGE_STEP = 0.85; // seconds between consecutive edges of a chain
export const EDGE_DRAW = 0.8; // seconds to draw one edge

export interface FlowPlan {
  material: MaterialId | null;
  color: string;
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
  return useMemo(() => {
    const empty: FlowPlan = { material: null, color: '#fff', flows: [], schedule: new Map(), activeNodes: new Set(), verdicts: new Map(), mutedEdges: new Set(), totalDuration: 0 };
    if (!flowMaterial) return empty;
    const flows = discoverFlows(KARABUK_NETWORK, flowMaterial);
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
    return { material: flowMaterial, color: MATERIAL_BY_ID[flowMaterial].color, flows, schedule, activeNodes, verdicts, mutedEdges, totalDuration: total };
  }, [flowMaterial, activeFlowId, passport]);
}

export const EVIDENCE_LABEL = {
  verified: 'Doğrulanmış tesis birimi',
  secondary: 'Gerçek tesis · süreç ikincil kaynaklı',
  representative: 'Temsili süreç (doğrulanmadı)',
  'external-potential': 'Şehir dışı potansiyel alıcı (temsili)',
} as const;
