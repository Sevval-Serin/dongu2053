import type { NetworkEdge, NetworkNode } from '../../domain/models';
import { useApp } from '../../state/store';
import { useReducedMotion } from '../../ui/useMedia';
import { EDGE_DRAW, useFlowPlan, useNetworkIndex } from './flowPlan';
import { ZONES, ZONE_LABEL, ZONE_RECTS } from './layout';

/** Light, low-power plan view of the same graph-driven network (used on mobile / low-power devices or without WebGL). */

function pathFor(e: NetworkEdge, nodes: Map<string, NetworkNode>): string | null {
  const a = nodes.get(e.from)?.position;
  const b = nodes.get(e.to)?.position;
  if (!a || !b) return null;
  const mx = (a[0] + b[0]) / 2;
  const mz = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const bend = e.kind === 'mainline' ? 0.08 : e.kind === 'return' ? 0.3 : 0.16;
  return `M${a[0]},${a[1]} Q${mx - dz * bend},${mz + dx * bend} ${b[0]},${b[1]}`;
}

const SIZE: Record<string, [number, number]> = {
  'blast-furnace': [2.4, 2.4],
  'steelmaking-bof': [4, 2.8],
  'rolling-mill': [6.4, 1.8],
  sinter: [4.6, 1.6],
  coke: [5, 2.4],
  road: [5, 1.2],
};

function Glyph({ node, active, dim, color, onSelect }: { node: NetworkNode; active: boolean; dim: boolean; color: string; onSelect(): void }) {
  const [w, h] = SIZE[node.kind] ?? [2.6, 1.8];
  const [x, z] = node.position;
  return (
    <g
      className={`glyph glyph--${node.evidence}${active ? ' is-active' : ''}${dim ? ' is-dim' : ''}`}
      transform={`translate(${x} ${z})`}
      role="button"
      tabIndex={0}
      aria-label={`${node.label} — ayrıntıları aç`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect())}
      style={{ ['--tint' as string]: color }}
    >
      <circle r={2.7} className="glyph__ring" />
      {node.kind === 'blast-furnace' ? <circle r={1.2} className="glyph__body" /> : <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={0.12} className="glyph__body" />}
      <text y={-h / 2 - 0.6} textAnchor="middle" className="glyph__label">
        {node.short}
      </text>
    </g>
  );
}

export default function Scheme2D() {
  const plan = useFlowPlan();
  const reduced = useReducedMotion();
  const { network, nodeById, edgeById } = useNetworkIndex();
  const { selectedNode, selectNode } = useApp();
  const busy = plan.material !== null;
  return (
    <svg className="scheme2d" viewBox="-21 -10.5 36.5 27" role="group" aria-label="Karabük endüstriyel ekosisteminin iki boyutlu şeması" onClick={() => selectNode(null)}>
      {ZONES.map((k) => {
        const r = ZONE_RECTS[k];
        return (
          <g key={k} className={`zone2d zone2d--${k}`}>
            <rect x={r.x[0]} y={r.z[0]} width={r.x[1] - r.x[0]} height={r.z[1] - r.z[0]} />
            <text x={r.x[0] + 0.4} y={r.z[1] - 0.95} className="zone2d__title">
              {ZONE_LABEL[k].title}
            </text>
            <text x={r.x[0] + 0.4} y={r.z[1] - 0.35} className="zone2d__sub">
              {ZONE_LABEL[k].sub}
            </text>
          </g>
        );
      })}
      {network.edges
        .filter((e) => e.kind === 'mainline')
        .map((e) => {
          const d = pathFor(e, nodeById);
          return d && <path key={e.id} d={d} className={`edge2d edge2d--main${busy ? ' is-dim' : ''}`} />;
        })}
      {[...plan.schedule.entries()].map(([id, delay]) => {
        const e = edgeById.get(id);
        const d = e && pathFor(e, nodeById);
        if (!d) return null;
        const muted = plan.mutedEdges.has(id);
        const status = plan.edgeStatus.get(id);
        const t = plan.edgeTonnes.get(id);
        const w = t != null && plan.maxTonnes > 0 ? t / plan.maxTonnes : null;
        return (
          <g key={`${plan.material}-${id}`}>
            <path
              d={d}
              pathLength={1}
              className={`edge2d edge2d--flow${muted ? ' is-muted' : ''}${status ? ` edge2d--${status}` : ''}`}
              data-status={status}
              style={{
                stroke: status === 'blocked' ? '#b8503a' : muted ? undefined : plan.sceneColor,
                strokeDasharray: status === 'simulated' ? '0.04 0.025' : undefined,
                strokeWidth: w != null && !muted ? 0.25 + 0.55 * w : undefined,
                animationDelay: `${reduced ? 0 : delay}s`,
                animationDuration: `${reduced ? 0 : EDGE_DRAW}s`,
              }}
            />
            {!reduced &&
              !muted &&
              [0, 1, 2].map((k) => (
                <circle key={k} r={0.3} fill={plan.sceneColor} opacity={0}>
                  <animate attributeName="opacity" from="0" to="1" begin={`${delay + EDGE_DRAW}s`} dur="0.01s" fill="freeze" />
                  <animateMotion dur="3s" repeatCount="indefinite" begin={`${delay + EDGE_DRAW + k}s`} path={d} />
                </circle>
              ))}
          </g>
        );
      })}
      {network.nodes.map((n) => (
        <Glyph
          key={n.id}
          node={n}
          active={plan.activeNodes.has(n.id) || selectedNode === n.id}
          dim={busy && !plan.activeNodes.has(n.id) && selectedNode !== n.id}
          color={busy ? plan.sceneColor : '#e0601f'}
          onSelect={() => selectNode(n.id)}
        />
      ))}
    </svg>
  );
}
