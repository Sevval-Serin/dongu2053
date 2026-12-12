import type { NetworkEdge, NetworkNode } from '../../domain/models';
import { KARABUK_NETWORK } from '../../data/karabuk-network';
import { useApp } from '../../state/store';
import { useReducedMotion } from '../../ui/useMedia';
import { EDGE_DRAW, useFlowPlan } from './flowPlan';

const NODE_BY_ID = new Map(KARABUK_NETWORK.nodes.map((n) => [n.id, n]));

function pathFor(e: NetworkEdge): string {
  const a = NODE_BY_ID.get(e.from)!.position;
  const b = NODE_BY_ID.get(e.to)!.position;
  const mx = (a[0] + b[0]) / 2;
  const mz = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const bend = e.kind === 'mainline' ? 0.12 : 0.22;
  return `M${a[0]},${a[1]} Q${mx - dz * bend},${mz + dx * bend} ${b[0]},${b[1]}`;
}

const SIZE: Record<string, [number, number]> = {
  'blast-furnace': [2.6, 2.6],
  'steelmaking-bof': [3.6, 2.6],
  'rolling-mill': [6, 1.5],
  sinter: [4, 1.4],
  road: [5, 1.2],
};

function Glyph({ node, active, dim, color, onSelect }: { node: NetworkNode; active: boolean; dim: boolean; color: string; onSelect(): void }) {
  const [w, h] = SIZE[node.kind] ?? [2.4, 1.8];
  const [x, z] = node.position;
  return (
    <g
      className={`glyph glyph--${node.evidence}${active ? ' is-active' : ''}${dim ? ' is-dim' : ''}`}
      transform={`translate(${x} ${z})`}
      role="button"
      tabIndex={0}
      aria-label={node.label}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect())}
      style={{ ['--tint' as string]: color }}
    >
      <circle r={2.6} className="glyph__ring" />
      {node.kind === 'blast-furnace' ? <circle r={1.1} className="glyph__body" /> : <rect x={-w / 2} y={-h / 2} width={w} height={h} className="glyph__body" />}
      <text y={node.kind === 'rolling-mill' ? -1.4 : -2.9} textAnchor="middle" className="glyph__label">
        {node.short}
      </text>
    </g>
  );
}

export default function Scheme2D() {
  const plan = useFlowPlan();
  const reduced = useReducedMotion();
  const { selectedNode, selectNode } = useApp();
  return (
    <svg className="scheme2d" viewBox="-18.5 -18.5 37 37" role="group" aria-label="Karabük endüstriyel ekosisteminin iki boyutlu şeması" onClick={() => selectNode(null)}>
      <circle r={17.4} className="scheme2d__plate" />
      {[4, 7.5, 11, 14.5].map((r) => (
        <circle key={r} r={r} cx={-1.5} cy={1} className="scheme2d__contour" />
      ))}
      {KARABUK_NETWORK.edges
        .filter((e) => e.kind === 'mainline')
        .map((e) => (
          <path key={e.id} d={pathFor(e)} className={`edge2d edge2d--main${plan.material ? ' is-dim' : ''}`} />
        ))}
      {[...plan.schedule.entries()].map(([id, delay]) => {
        const e = KARABUK_NETWORK.edges.find((x) => x.id === id)!;
        const muted = plan.mutedEdges.has(id);
        const d = pathFor(e);
        return (
          <g key={`${plan.material}-${id}`}>
            <path
              d={d}
              pathLength={1}
              className={`edge2d edge2d--flow${muted ? ' is-muted' : ''}`}
              style={{ stroke: muted ? undefined : plan.color, animationDelay: `${reduced ? 0 : delay}s`, animationDuration: `${reduced ? 0 : EDGE_DRAW}s` }}
            />
            {!reduced && !muted &&
              [0, 1, 2, 3].map((k) => (
                <circle key={k} r={0.28} fill={plan.color} opacity={0}>
                  <animate attributeName="opacity" from="0" to="1" begin={`${delay + EDGE_DRAW}s`} dur="0.01s" fill="freeze" />
                  <animateMotion dur="3s" repeatCount="indefinite" begin={`${delay + EDGE_DRAW + k * 0.75}s`} path={d} />
                </circle>
              ))}
          </g>
        );
      })}
      {KARABUK_NETWORK.nodes.map((n) => (
        <Glyph
          key={n.id}
          node={n}
          active={plan.activeNodes.has(n.id) || selectedNode === n.id}
          dim={plan.material !== null && !plan.activeNodes.has(n.id)}
          color={plan.material ? plan.color : '#ff6b2c'}
          onSelect={() => selectNode(n.id)}
        />
      ))}
    </svg>
  );
}
