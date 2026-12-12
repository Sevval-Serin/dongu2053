import type { CircularLoop, FlowPattern, MaterialId, NetworkEdge, ResourceFlow, ResourceNetwork } from '../domain/models';

function outEdges(net: ResourceNetwork): Map<string, NetworkEdge[]> {
  const map = new Map<string, NetworkEdge[]>();
  for (const n of net.nodes) map.set(n.id, []);
  for (const e of net.edges) map.get(e.from)?.push(e);
  return map;
}

/**
 * Loop Discovery — enumerates every transformation chain of a material through the network.
 *
 * Traversal rules:
 *  • start on each `byproduct` edge carrying the material (its `from` node is the ORIGIN process);
 *  • in "material" mode follow only treatment / supply / return edges that carry the same material;
 *  • after a `return` edge the material has become feedstock: switch to "mainline" mode and follow only
 *    `mainline` production edges;
 *  • a chain is a CLOSED LOOP only if it re-enters its origin process. Reaching a buyer (e.g. a cement plant) is an
 *    open chain — never declared closed;
 *  • a single byproduct→user hop is DIRECT; anything with an intermediate step is MULTI-STAGE.
 */
export function discoverFlows(net: ResourceNetwork, materialId: MaterialId): ResourceFlow[] {
  const out = outEdges(net);
  const flows: ResourceFlow[] = [];

  const starts = net.edges.filter((e) => e.kind === 'byproduct' && e.materials.includes(materialId));
  for (const start of starts) {
    const origin = start.from;

    const walk = (node: string, nodes: string[], edges: NetworkEdge[], mode: 'material' | 'mainline') => {
      if (node === origin) {
        flows.push(buildFlow(materialId, 'closed-loop', nodes, edges));
        return;
      }
      const next = (out.get(node) ?? []).filter((e) =>
        mode === 'material'
          ? e.kind !== 'mainline' && e.kind !== 'byproduct' && e.materials.includes(materialId)
          : e.kind === 'mainline',
      );
      const fresh = next.filter((e) => e.to === origin || !nodes.includes(e.to));
      if (fresh.length === 0) {
        // Terminal: absorbed by a user (open chain).
        const pattern: FlowPattern = edges.length === 1 ? 'direct' : 'multi-stage';
        flows.push(buildFlow(materialId, pattern, nodes, edges));
        return;
      }
      for (const e of fresh) {
        walk(e.to, [...nodes, e.to], [...edges, e], mode === 'material' && e.kind === 'return' ? 'mainline' : mode);
      }
    };

    walk(start.to, [origin, start.to], [start], 'material');
  }
  return flows;
}

function buildFlow(materialId: MaterialId, pattern: FlowPattern, nodeIds: string[], edges: NetworkEdge[]): ResourceFlow {
  // A chain belongs to the route(s) shared by all of its material-carrying edges.
  const materialEdges = edges.filter((e) => e.kind !== 'mainline');
  const shared = materialEdges.reduce<string[] | null>(
    (acc, e) => (acc === null ? [...e.routeIds] : acc.filter((r) => e.routeIds.includes(r))),
    null,
  );
  return {
    id: `${materialId}:${edges.map((e) => e.id).join('>')}`,
    materialId,
    pattern,
    nodeIds,
    edgeIds: edges.map((e) => e.id),
    routeId: shared?.[0],
  };
}

/** Elementary cycles of the directed graph (small graphs only — DFS with canonical start). */
export function findCycles(net: ResourceNetwork): CircularLoop[] {
  const out = outEdges(net);
  const ids = net.nodes.map((n) => n.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const cycles: CircularLoop[] = [];
  for (const start of ids) {
    const s = index.get(start)!;
    const dfs = (node: string, path: string[]) => {
      for (const e of out.get(node) ?? []) {
        const t = index.get(e.to)!;
        if (e.to === start) cycles.push({ nodeIds: [...path] });
        else if (t > s && !path.includes(e.to)) dfs(e.to, [...path, e.to]);
      }
    };
    dfs(start, [start]);
  }
  return cycles;
}

export const PATTERN_META: Record<FlowPattern, { label: string; description: string }> = {
  direct: { label: 'Doğrudan aktarım', description: 'Yan ürün ara işlem olmadan kullanıcıya gider.' },
  'multi-stage': { label: 'Çok aşamalı dönüşüm zinciri', description: 'Açık zincir: malzeme ön işlemden geçip başka bir sektöre ulaşır. Döngü kapanmaz.' },
  'closed-loop': { label: 'Kapalı döngü', description: 'Malzeme dönüşüm sonrası kendisini üreten sürece geri döner.' },
};
