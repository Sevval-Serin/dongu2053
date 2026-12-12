import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { NetworkEdge, NetworkNode, NodeEvidence, ProcessKind } from '../../domain/models';
import type { FlowStatus } from '../../services/circular';
import { useApp } from '../../state/store';
import { EDGE_DRAW, useFlowPlan, useNetworkIndex, type FlowPlan } from './flowPlan';
import { ZONES, ZONE_LABEL, ZONE_RECTS } from './layout';

/**
 * Karabük industrial digital-twin maquette.
 *
 * Everything is procedural (primitives + instancing; no downloaded models). Process units, flows and highlighting are
 * driven by the knowledge graph (useNetwork → API or bundled knowledge/graph.json). Surroundings (roads, rail, stock
 * piles, pipe rack, conveyors) are stylised context and do not reproduce the real KARDEMİR site plan.
 *
 * Visual grammar
 *   verified           → solid painted volumes (walls, rust roofs, steel)
 *   representative     → translucent white "study model" volumes with outlines
 *   external-potential → faint glass volume + outline, on the regional pad
 */

// ───────────────────────────── Palette ─────────────────────────────

const C = {
  sky: '#dde3e6',
  earth: '#cdcfc6',
  plantPad: '#bdbcb5',
  procPad: '#d6d2c6',
  regionPad: '#c3cbb5',
  road: '#6a6e71',
  roadMark: '#f2f0ea',
  ballast: '#958f84',
  rail: '#4a4c4e',
  river: '#8fa9b6',
  zoneLine: '#4c5862',
  wall: '#e9e5dc',
  roof: '#9a5540',
  steel: '#7c8791',
  dark: '#4b5158',
  ore: '#8c5a43',
  coal: '#3b3a37',
  limestone: '#d9d5cb',
  ghost: '#ffffff',
  ghostEdge: '#4e5b66',
  extEdge: '#55663f',
};

type Tone = 'wall' | 'roof' | 'steel' | 'dark';
const TONE_COLOR: Record<Tone, string> = { wall: C.wall, roof: C.roof, steel: C.steel, dark: C.dark };

interface Look {
  evidence: NodeEvidence;
  active: boolean;
  dim: boolean;
  tint: string;
}
const LookCtx = createContext<Look>({ evidence: 'verified', active: false, dim: false, tint: '#e0601f' });

function Mat({ t = 'wall' }: { t?: Tone }) {
  const { evidence, active, dim, tint } = useContext(LookCtx);
  if (evidence === 'verified') {
    return (
      <meshStandardMaterial
        color={TONE_COLOR[t]}
        roughness={t === 'steel' ? 0.55 : 0.85}
        metalness={t === 'steel' ? 0.35 : 0.02}
        emissive={active ? tint : '#000000'}
        emissiveIntensity={active ? 0.28 : 0}
        transparent={dim}
        opacity={dim ? 0.32 : 1}
      />
    );
  }
  if (evidence === 'representative') {
    return (
      <meshStandardMaterial
        color={active ? tint : C.ghost}
        roughness={0.9}
        transparent
        opacity={dim ? 0.16 : active ? 0.72 : 0.5}
        depthWrite={false}
        emissive={active ? tint : '#000000'}
        emissiveIntensity={active ? 0.25 : 0}
      />
    );
  }
  return <meshBasicMaterial color={active ? tint : C.ghost} transparent opacity={dim ? 0.05 : active ? 0.3 : 0.16} depthWrite={false} />;
}

function Outline() {
  const { evidence, active, dim, tint } = useContext(LookCtx);
  if (evidence === 'verified') return null;
  const color = active ? tint : evidence === 'external-potential' ? C.extEdge : C.ghostEdge;
  return <Edges color={color} transparent opacity={dim ? 0.2 : active ? 1 : 0.75} />;
}

type V3 = [number, number, number];
function Box({ p, s, r, t }: { p: V3; s: V3; r?: V3; t?: Tone }) {
  return (
    <mesh position={p} rotation={r} castShadow receiveShadow>
      <boxGeometry args={s} />
      <Mat t={t} />
      <Outline />
    </mesh>
  );
}
function Cyl({ p, r, h, rt, seg = 20, rot, t }: { p: V3; r: number; h: number; rt?: number; seg?: number; rot?: V3; t?: Tone }) {
  return (
    <mesh position={p} rotation={rot} castShadow receiveShadow>
      <cylinderGeometry args={[rt ?? r, r, h, seg]} />
      <Mat t={t} />
      <Outline />
    </mesh>
  );
}
function Cone({ p, r, h, t }: { p: V3; r: number; h: number; t?: Tone }) {
  return (
    <mesh position={p} castShadow receiveShadow>
      <coneGeometry args={[r, h, 16]} />
      <Mat t={t} />
      <Outline />
    </mesh>
  );
}
/** Gable roof (triangular prism) running along the z axis. */
function Gable({ p, w, d, h, t = 'roof' }: { p: V3; w: number; d: number; h: number; t?: Tone }) {
  const geo = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(0, h);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    g.translate(0, 0, -d / 2);
    return g;
  }, [w, d, h]);
  return (
    <mesh position={p} geometry={geo} castShadow>
      <Mat t={t} />
      <Outline />
    </mesh>
  );
}
/** A hall: walls + gable roof, long axis along x. */
function Hall({ p, l, w, h, roof = 0.7 }: { p: V3; l: number; w: number; h: number; roof?: number }) {
  return (
    <group position={p}>
      <Box p={[0, h / 2, 0]} s={[l, h, w]} />
      <group rotation={[0, Math.PI / 2, 0]}>
        <Gable p={[0, h, 0]} w={w} d={l} h={roof} />
      </group>
    </group>
  );
}

/** Stylised architectural model per process kind. Proportions are illustrative, not survey data. */
function ProcessModel({ kind }: { kind: ProcessKind }) {
  switch (kind) {
    case 'coke':
      return (
        <group rotation={[0, 0.1, 0]}>
          <Box p={[-0.4, 0.8, -0.75]} s={[5, 1.6, 0.9]} t="dark" />
          <Box p={[-0.4, 0.8, 0.75]} s={[5, 1.6, 0.9]} t="dark" />
          <Box p={[-0.4, 1.75, -0.75]} s={[5, 0.3, 0.5]} t="steel" />
          <Box p={[-0.4, 1.75, 0.75]} s={[5, 0.3, 0.5]} t="steel" />
          <Cyl p={[2.8, 3.2, 0]} r={0.32} rt={0.24} h={6.4} t="wall" />
          <Box p={[-3.6, 1.6, 0]} s={[1, 3.2, 1]} t="wall" />
        </group>
      );
    case 'sinter':
      return (
        <group rotation={[0, 0.15, 0]}>
          <Hall p={[0, 0, 0]} l={4.8} w={1.5} h={1.6} roof={0.5} />
          <mesh position={[3.4, 0.5, 0]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
            <torusGeometry args={[0.9, 0.28, 8, 24]} />
            <Mat t="steel" />
          </mesh>
          <Cyl p={[-1.6, 3.2, 1.2]} r={0.3} rt={0.22} h={6.4} t="wall" />
          <Box p={[-1.6, 0.9, 1.2]} s={[1.4, 1.8, 0.9]} t="steel" />
        </group>
      );
    case 'blast-furnace':
      return (
        <group>
          <Cyl p={[0, 2.7, 0]} r={1.05} rt={0.62} h={5.4} t="steel" />
          <Cyl p={[0, 5.8, 0]} r={0.38} h={0.9} t="dark" />
          <Cyl p={[0.9, 6.1, 0]} r={0.12} h={2.4} rot={[0, 0, -0.7]} t="dark" />
          {[-2, -3, -4].map((x) => (
            <group key={x}>
              <Cyl p={[x, 2, 0.9]} r={0.46} h={4} t="wall" />
              <mesh position={[x, 4, 0.9]} castShadow>
                <sphereGeometry args={[0.46, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
                <Mat t="wall" />
              </mesh>
            </group>
          ))}
          <Hall p={[0.6, 0, -1.6]} l={2.8} w={1.5} h={1.2} roof={0.45} />
          <Cyl p={[-3, 5.6, 0.9]} r={0.2} h={3.2} t="wall" />
        </group>
      );
    case 'steelmaking-bof':
      return (
        <group>
          <Hall p={[0, 0, 0]} l={4} w={2.8} h={3} roof={0.9} />
          <Hall p={[3.2, 0, 0.3]} l={2.6} w={2} h={1.6} roof={0.5} />
          <Cyl p={[-1.4, 3.8, -1]} r={0.24} h={4.6} t="steel" />
          <Box p={[-2.6, 1, 0.4]} s={[1.1, 2, 1.6]} t="steel" />
        </group>
      );
    case 'rolling-mill':
      return (
        <group rotation={[0, -0.25, 0]}>
          <Hall p={[0, 0, 0]} l={7} w={1.7} h={1.5} roof={0.5} />
          <Hall p={[0.6, 0, 1.6]} l={5} w={1.2} h={1.2} roof={0.4} />
          <Box p={[-4.1, 0.6, 0.6]} s={[1.3, 1.2, 2.4]} t="dark" />
          <Cyl p={[-4.2, 2.2, -0.3]} r={0.18} h={3} t="steel" />
        </group>
      );
    case 'slag-granulation':
      return (
        <group>
          <Cyl p={[0, 0.5, 0]} r={1.1} h={1} />
          <Cyl p={[1.6, 1.5, -0.2]} r={0.55} h={3} />
          <Box p={[-1.5, 0.9, 0.3]} s={[1.2, 1.8, 1.2]} />
        </group>
      );
    case 'slag-grinding':
      return (
        <group>
          <Box p={[0, 1.1, 0]} s={[2, 2.2, 1.4]} />
          {[1.6, 2.5].map((x) => (
            <Cyl key={x} p={[x, 1.6, 0]} r={0.42} h={3.2} />
          ))}
          <Cyl p={[-1.7, 0.6, 0.2]} r={0.4} h={2} rot={[0, 0, Math.PI / 2]} />
        </group>
      );
    case 'slag-processing':
      return (
        <group>
          <Box p={[0, 0.65, 0]} s={[2.6, 1.3, 1.6]} />
          <Cone p={[1.9, 0.55, 1]} r={0.9} h={1.1} />
          <Cone p={[-1.7, 0.45, 1.1]} r={0.75} h={0.9} />
        </group>
      );
    case 'metal-recovery':
      return (
        <group>
          <Box p={[-1, 1.1, 0]} s={[0.18, 2.2, 0.18]} />
          <Box p={[1, 1.1, 0]} s={[0.18, 2.2, 0.18]} />
          <Box p={[0, 2.25, 0]} s={[2.4, 0.22, 0.4]} />
          <Box p={[0.3, 1.6, 0]} s={[0.4, 0.4, 0.4]} />
          <Cone p={[0, 0.4, 1.2]} r={0.8} h={0.8} />
        </group>
      );
    case 'scale-pretreatment':
      return (
        <group>
          <Cyl p={[0, 0.7, 0]} r={0.45} h={3} rot={[0, 0, Math.PI / 2 - 0.08]} />
          <Box p={[-1.9, 0.7, 0]} s={[1.2, 1.4, 1.2]} />
          <Cone p={[1.9, 0.35, 0.6]} r={0.6} h={0.7} />
        </group>
      );
    case 'aggregate':
      return (
        <group>
          <Box p={[0, 1.2, 0]} s={[1.1, 2.4, 1.1]} />
          <Box p={[1.4, 1.1, 0]} s={[2.4, 0.18, 0.4]} r={[0, 0, -0.42]} />
          <Cone p={[2.8, 0.5, 0]} r={0.95} h={1} />
          <Cone p={[-1.7, 0.45, 0.6]} r={0.85} h={0.9} />
        </group>
      );
    case 'cement':
      return (
        <group>
          <Box p={[0, 2.4, 0]} s={[1.3, 4.8, 1.3]} />
          <Cyl p={[2.2, 0.75, 0.2]} r={0.42} h={4} rot={[0, 0, Math.PI / 2 - 0.06]} />
          {[-1.4, -2.3].map((x) => (
            <Cyl key={x} p={[x, 1.6, 0.8]} r={0.45} h={3.2} />
          ))}
        </group>
      );
    case 'road':
      return (
        <group rotation={[0, 0.5, 0]}>
          <Box p={[0, 0.08, 0]} s={[5.5, 0.16, 1.5]} />
          <Box p={[0, 0.22, 0]} s={[5.5, 0.12, 1.1]} />
          <Box p={[0, 0.32, 0]} s={[5.5, 0.08, 0.9]} />
        </group>
      );
    default:
      return <Box p={[0, 0.7, 0]} s={[1.6, 1.4, 1.6]} />;
  }
}

const LABEL_Y: Partial<Record<ProcessKind, number>> = { 'blast-furnace': 7.2, cement: 5.6, 'steelmaking-bof': 4.6, sinter: 7, coke: 7, 'slag-grinding': 3.8 };

/** Highlight disc under a node: only drawn when active or hovered, so the ground stays clean. */
function Halo({ show, tint }: { show: boolean; tint: string }) {
  if (!show) return null;
  return (
    <group rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
      <mesh>
        <ringGeometry args={[2.25, 2.38, 64]} />
        <meshBasicMaterial color={tint} transparent opacity={0.95} />
      </mesh>
      <mesh>
        <circleGeometry args={[2.25, 64]} />
        <meshBasicMaterial color={tint} transparent opacity={0.08} />
      </mesh>
    </group>
  );
}

function NodeModel({ node, plan }: { node: NetworkNode; plan: FlowPlan }) {
  const { selectedNode, selectNode } = useApp();
  const [hover, setHover] = useState(false);
  const active = plan.activeNodes.has(node.id) || selectedNode === node.id;
  const dim = plan.material !== null && !plan.activeNodes.has(node.id) && selectedNode !== node.id;
  const tint = plan.material ? plan.sceneColor : '#e0601f';
  useEffect(() => {
    document.body.style.cursor = hover ? 'pointer' : '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hover]);
  return (
    <LookCtx.Provider value={{ evidence: node.evidence, active, dim, tint }}>
      <group
        position={[node.position[0], 0, node.position[1]]}
        onClick={(e) => {
          e.stopPropagation();
          selectNode(node.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
        }}
        onPointerOut={() => setHover(false)}
      >
        <ProcessModel kind={node.kind} />
        <Halo show={active || hover} tint={tint} />
      </group>
    </LookCtx.Provider>
  );
}

// ───────────────────────────── Flows (from the graph) ─────────────────────────────

type Curve = THREE.Curve<THREE.Vector3>;

function curveFor(edge: NetworkEdge, nodes: Map<string, NetworkNode>): Curve | null {
  const a = nodes.get(edge.from)?.position;
  const b = nodes.get(edge.to)?.position;
  if (!a || !b) return null;
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const lift = edge.kind === 'mainline' ? 1.4 : 1.8 + dist * 0.2;
  // Return edges bow sideways so they never overlap an outbound edge: a loop reads as a loop, a chain as a chain.
  const side = edge.kind === 'return' ? 0.22 : 0;
  const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * side;
  const mz = (a[1] + b[1]) / 2 + (b[0] - a[0]) * side;
  return new THREE.QuadraticBezierCurve3(new THREE.Vector3(a[0], 0.5, a[1]), new THREE.Vector3(mx, lift, mz), new THREE.Vector3(b[0], 0.5, b[1]));
}

/** Verified production line (graph `mainline` edges) as a steel ribbon, always present. */
function MainlineEdges({ curves, edges, dim }: { curves: Map<string, Curve>; edges: NetworkEdge[]; dim: boolean }) {
  const geos = useMemo(
    () => edges.filter((e) => e.kind === 'mainline' && curves.has(e.id)).map((e) => new THREE.TubeGeometry(curves.get(e.id)!, 48, 0.07, 6)),
    [edges, curves],
  );
  return (
    <group>
      {geos.map((g) => (
        <mesh key={g.uuid} geometry={g}>
          <meshStandardMaterial color={C.dark} roughness={0.6} transparent opacity={dim ? 0.35 : 0.85} />
        </mesh>
      ))}
    </group>
  );
}

function FlowTube({
  curve,
  delay,
  color,
  muted,
  startRef,
  reduced,
  weight = null,
  status,
}: {
  curve: Curve;
  delay: number;
  color: string;
  muted: boolean;
  startRef: React.RefObject<number>;
  reduced: boolean;
  weight?: number | null;
  status?: FlowStatus;
}) {
  // Phase 05: with an allocation shown, the tube radius scales with the allocated tonnes (share of the largest flow).
  const radius = muted ? 0.06 : weight != null ? 0.08 + 0.16 * weight : 0.12;
  const geo = useMemo(() => new THREE.TubeGeometry(curve, 64, radius, 8), [curve, radius]);
  const total = geo.index!.count;
  useFrame(({ clock }) => {
    const t = reduced ? 1 : Math.min(1, Math.max(0, (clock.elapsedTime - startRef.current - delay) / EDGE_DRAW));
    geo.setDrawRange(0, Math.floor((t * total) / 6) * 6);
  });
  return (
    <mesh geometry={geo}>
      {/* Phase 05: blocked steps (critical data missing) in red, simulated links as a wireframe cage (the maquette's language for "not real"). */}
      <meshBasicMaterial
        color={status === 'blocked' ? '#b8503a' : muted ? '#8a8f93' : color}
        transparent
        opacity={status === 'blocked' ? 0.75 : muted ? 0.55 : status === 'simulated' ? 0.8 : 0.95}
        wireframe={status === 'simulated'}
        toneMapped={false}
      />
    </mesh>
  );
}

const MAX_PARTICLES = 160;
function Particles({ plan, curves, startRef, reduced }: { plan: FlowPlan; curves: Map<string, Curve>; startRef: React.RefObject<number>; reduced: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const p = useMemo(() => new THREE.Vector3(), []);
  const lanes = useMemo(
    () =>
      [...plan.schedule.entries()]
        .filter(([id]) => !plan.mutedEdges.has(id) && curves.has(id))
        .map(([id, delay]) => ({ curve: curves.get(id)!, delay })),
    [plan, curves],
  );
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const now = clock.elapsedTime - startRef.current;
    let i = 0;
    for (const lane of lanes) {
      if (now < lane.delay + EDGE_DRAW) continue;
      for (let k = 0; k < 6 && i < MAX_PARTICLES; k++, i++) {
        const u = ((((now - lane.delay) * 0.3 + k / 6) % 1) + 1) % 1;
        lane.curve.getPoint(u, p);
        dummy.position.copy(p);
        dummy.scale.setScalar(0.55 + 0.45 * Math.sin(u * Math.PI));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
  });
  if (reduced) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, MAX_PARTICLES]} frustumCulled={false}>
      <sphereGeometry args={[0.2, 10, 8]} />
      <meshBasicMaterial color={plan.sceneColor} toneMapped={false} />
    </instancedMesh>
  );
}

function Flows({ plan, curves, reduced }: { plan: FlowPlan; curves: Map<string, Curve>; reduced: boolean }) {
  const startRef = useRef(0);
  const clock = useThree((s) => s.clock);
  useEffect(() => {
    startRef.current = clock.elapsedTime;
  }, [plan, clock]);
  if (!plan.material) return null;
  return (
    <group>
      {[...plan.schedule.entries()].map(([id, delay]) => {
        const curve = curves.get(id);
        if (!curve) return null;
        const t = plan.edgeTonnes.get(id);
        return (
          <FlowTube
            key={`${plan.material}-${id}`}
            curve={curve}
            delay={delay}
            color={plan.sceneColor}
            muted={plan.mutedEdges.has(id)}
            startRef={startRef}
            reduced={reduced}
            weight={t != null && plan.maxTonnes > 0 ? t / plan.maxTonnes : null}
            status={plan.edgeStatus.get(id)}
          />
        );
      })}
      <Particles key={plan.material + plan.schedule.size + (plan.focus?.kind ?? '')} plan={plan} curves={curves} startRef={startRef} reduced={reduced} />
    </group>
  );
}

// ───────────────────────────── Site context (stylised) ─────────────────────────────

function Pad({ x, z, color }: { x: readonly [number, number]; z: readonly [number, number]; color: string }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(x[0] + x[1]) / 2, 0.01, (z[0] + z[1]) / 2]} receiveShadow>
      <planeGeometry args={[x[1] - x[0], z[1] - z[0]]} />
      <meshStandardMaterial color={color} roughness={1} />
    </mesh>
  );
}

function DashedRect({ x, z, dash = 0.6, gap = 0.4, color = C.zoneLine }: { x: readonly [number, number]; z: readonly [number, number]; dash?: number; gap?: number; color?: string }) {
  const line = useMemo(() => {
    const y = 0.03;
    const pts = [
      new THREE.Vector3(x[0], y, z[0]),
      new THREE.Vector3(x[1], y, z[0]),
      new THREE.Vector3(x[1], y, z[1]),
      new THREE.Vector3(x[0], y, z[1]),
      new THREE.Vector3(x[0], y, z[0]),
    ];
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color, dashSize: dash, gapSize: gap }));
    l.computeLineDistances();
    return l;
  }, [x, z, dash, gap, color]);
  return <primitive object={line} />;
}

function Road({ from, to, w = 0.9 }: { from: [number, number]; to: [number, number]; w?: number }) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const marks = Math.floor(len / 1.6);
  return (
    <group position={[(from[0] + to[0]) / 2, 0.02, (from[1] + to[1]) / 2]} rotation={[0, -ang, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[len, w]} />
        <meshStandardMaterial color={C.road} roughness={0.95} />
      </mesh>
      {Array.from({ length: marks }, (_, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[-len / 2 + 0.8 + i * 1.6, 0.005, 0]}>
          <planeGeometry args={[0.6, 0.06]} />
          <meshBasicMaterial color={C.roadMark} />
        </mesh>
      ))}
    </group>
  );
}

function Rail({ x0, x1, z }: { x0: number; x1: number; z: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const n = Math.floor((x1 - x0) / 0.5);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const d = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      d.position.set(x0 + i * 0.5, 0.06, z);
      d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [n, x0, z]);
  const len = x1 - x0;
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(x0 + x1) / 2, 0.015, z]} receiveShadow>
        <planeGeometry args={[len, 1]} />
        <meshStandardMaterial color={C.ballast} roughness={1} />
      </mesh>
      <instancedMesh ref={ref} args={[undefined, undefined, n]} receiveShadow>
        <boxGeometry args={[0.12, 0.06, 0.8]} />
        <meshStandardMaterial color="#6b5d4f" roughness={1} />
      </instancedMesh>
      {[-0.25, 0.25].map((dz) => (
        <mesh key={dz} position={[(x0 + x1) / 2, 0.11, z + dz]}>
          <boxGeometry args={[len, 0.05, 0.05]} />
          <meshStandardMaterial color={C.rail} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

function Pile({ p, r, h, color }: { p: [number, number]; r: number; h: number; color: string }) {
  return (
    <mesh position={[p[0], h / 2, p[1]]} scale={[1.6, 1, 1]} castShadow receiveShadow>
      <coneGeometry args={[r, h, 20]} />
      <meshStandardMaterial color={color} roughness={1} />
    </mesh>
  );
}

function Conveyor({ from, to }: { from: V3; to: V3 }) {
  const { mid, len, q, legs } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    return {
      mid: a.clone().add(b).multiplyScalar(0.5),
      len: a.distanceTo(b),
      q: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), b.clone().sub(a).normalize()),
      legs: [0.25, 0.5, 0.75].map((f) => a.clone().lerp(b, f)),
    };
  }, [from, to]);
  return (
    <group>
      <mesh position={mid} quaternion={q} castShadow>
        <boxGeometry args={[len, 0.22, 0.45]} />
        <meshStandardMaterial color="#8a939b" roughness={0.6} metalness={0.3} />
      </mesh>
      {legs.map((s, i) => (
        <mesh key={i} position={[s.x, s.y / 2, s.z]} castShadow>
          <boxGeometry args={[0.12, s.y, 0.12]} />
          <meshStandardMaterial color="#6f777e" />
        </mesh>
      ))}
    </group>
  );
}

/** Pipe rack along the plant: coke, BF and converter gases are reused on site (SR 2021, PDF p. 20). Placement stylised. */
function PipeRack({ x0, x1, z, y = 1.5 }: { x0: number; x1: number; z: number; y?: number }) {
  const supports = Math.floor((x1 - x0) / 2.2);
  return (
    <group>
      {[-0.18, 0.18].map((dz, i) => (
        <mesh key={dz} position={[(x0 + x1) / 2, y + i * 0.1, z + dz]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.12, 0.12, x1 - x0, 10]} />
          <meshStandardMaterial color={i ? '#b8a46a' : '#9aa3ab'} roughness={0.5} metalness={0.3} />
        </mesh>
      ))}
      {Array.from({ length: supports + 1 }, (_, i) => (
        <mesh key={i} position={[x0 + i * 2.2, y / 2, z]} castShadow>
          <boxGeometry args={[0.1, y, 0.7]} />
          <meshStandardMaterial color="#6f777e" />
        </mesh>
      ))}
    </group>
  );
}

function Trees({ seed = 7, count = 70 }: { seed?: number; count?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    let s = seed;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const inside = (x: number, z: number) =>
      ZONES.some((k) => {
        const r = ZONE_RECTS[k];
        return x > r.x[0] - 0.8 && x < r.x[1] + 0.8 && z > r.z[0] - 0.8 && z < r.z[1] + 0.8;
      });
    const d = new THREE.Object3D();
    let i = 0;
    let guard = 0;
    while (i < count && guard++ < 5000) {
      const x = -28 + rnd() * 56;
      const z = -17 + rnd() * 37;
      if (inside(x, z) || Math.abs(z + 12) < 1.8 || Math.abs(z + 9.8) < 0.9 || Math.abs(z - 9.3) < 0.7 || Math.abs(z - 1.5) < 0.7 || Math.abs(x + 1) < 0.7) continue;
      const sc = 0.6 + rnd() * 0.7;
      d.position.set(x, sc * 0.7, z);
      d.scale.setScalar(sc);
      d.updateMatrix();
      m.setMatrixAt(i++, d.matrix);
    }
    m.count = i;
    m.instanceMatrix.needsUpdate = true;
  }, [seed, count]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} castShadow>
      <coneGeometry args={[0.55, 1.4, 7]} />
      <meshStandardMaterial color="#7f9271" roughness={1} />
    </instancedMesh>
  );
}

function River() {
  const geo = useMemo(() => {
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(-34, 0, -11.2), new THREE.Vector3(-12, 0, -12.6), new THREE.Vector3(4, 0, -11.6), new THREE.Vector3(34, 0, -13)]);
    const pts = c.getPoints(80);
    const pos: number[] = [];
    const y = 0.012;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      pos.push(a.x, y, a.z - 1, a.x, y, a.z + 1, b.x, y, b.z - 1, b.x, y, b.z - 1, a.x, y, a.z + 1, b.x, y, b.z + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <mesh geometry={geo} receiveShadow>
      <meshStandardMaterial color={C.river} roughness={0.35} side={THREE.DoubleSide} />
    </mesh>
  );
}

function SiteContext({ busy }: { busy: boolean }) {
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[110, 80]} />
        <meshStandardMaterial color={C.earth} roughness={1} />
      </mesh>
      <River />
      <Trees />

      <Pad {...ZONE_RECTS.plant} color={C.plantPad} />
      <Pad {...ZONE_RECTS.processing} color={C.procPad} />
      <Pad {...ZONE_RECTS.regional} color={C.regionPad} />
      <DashedRect {...ZONE_RECTS.processing} dash={0.35} gap={0.3} />
      <DashedRect {...ZONE_RECTS.regional} dash={0.9} gap={0.6} color={C.extEdge} />

      <Rail x0={-30} x1={28} z={-9.8} />
      <Road from={[-26, 1.5]} to={[24, 1.5]} />
      <Road from={[-4.5, -8.6]} to={[-4.5, 1.5]} w={0.7} />
      <Road from={[-1, 1.5]} to={[-1, 19]} />
      <Road from={[-22, 9.3]} to={[18, 9.3]} w={0.8} />

      {/* Raw-material stockyard, conveyors and pipe rack: stylised context, faded while a material flow is shown. */}
      <group visible={!busy}>
        <Pile p={[-17, -6.4]} r={0.9} h={1.2} color={C.coal} />
        <Pile p={[-17, -3.9]} r={0.9} h={1.3} color={C.ore} />
        <Pile p={[-17, -1.4]} r={0.8} h={1} color={C.limestone} />
        <Conveyor from={[-15.8, 0.2, -3.9]} to={[-13.8, 1.4, -0.6]} />
        <Conveyor from={[-9.8, 1.4, -0.4]} to={[-6.8, 2.6, -2.4]} />
        <Conveyor from={[-15.8, 0.2, -6.4]} to={[-14.8, 1.2, -5.6]} />
        <PipeRack x0={-13} x1={11} z={-7.4} />
      </group>
    </group>
  );
}

// ───────────────────────────── Camera ─────────────────────────────

const HOME_TARGET = new THREE.Vector3(-3, 0, 2.5);
const HOME_OFFSET = new THREE.Vector3(9, 33, 35);

function CameraRig({ plan, reduced, nodes }: { plan: FlowPlan; reduced: boolean; nodes: Map<string, NetworkNode> }) {
  const { selectedNode } = useApp();
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  const camera = useThree((s) => s.camera);
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  const reach = aspect < 1 ? Math.min(2.2, 1.15 / aspect) : aspect < 1.4 ? 1.15 : 1;
  const desired = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  // Intro: descend from a plan view (continuing the dive from the national map) to a balanced oblique view.
  useEffect(() => {
    const home = HOME_TARGET.clone().add(HOME_OFFSET.clone().multiplyScalar(reach));
    if (reduced) {
      camera.position.copy(home);
      return;
    }
    camera.position.set(-2.5, 85 * reach, 8);
    desired.current = { pos: home, target: HOME_TARGET.clone() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, reduced]);

  useEffect(() => {
    let target = HOME_TARGET.clone();
    let offset = HOME_OFFSET.clone();
    const sel = selectedNode ? nodes.get(selectedNode) : undefined;
    if (sel) {
      target = new THREE.Vector3(sel.position[0], 1, sel.position[1]);
      offset = new THREE.Vector3(10, 15, 18);
    } else if (plan.activeNodes.size) {
      const pts = [...plan.activeNodes].map((id) => nodes.get(id)?.position).filter((p): p is [number, number] => !!p);
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      target = new THREE.Vector3(cx, 0, cz);
      const spread = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz)));
      offset = new THREE.Vector3(0.3, 0.75, 0.8).normalize().multiplyScalar(Math.max(36, spread * 3.4));
    }
    offset.multiplyScalar(reach);
    // Portrait: the dock covers the lower third, so aim slightly toward the camera to lift the model on screen.
    if (aspect < 1) target.z += 5;
    if (reduced && controls) {
      controls.target.copy(target);
      camera.position.copy(target.clone().add(offset));
      controls.update();
      return;
    }
    desired.current = { pos: target.clone().add(offset), target };
  }, [selectedNode, plan, reduced, controls, camera, reach, nodes, aspect]);

  useEffect(() => {
    if (!controls) return;
    const stop = () => (desired.current = null);
    controls.addEventListener('start', stop);
    return () => controls.removeEventListener('start', stop);
  }, [controls]);

  useFrame((_, dt) => {
    const d = desired.current;
    if (!d || !controls) return;
    const k = 1 - Math.pow(0.003, dt);
    camera.position.lerp(d.pos, k);
    controls.target.lerp(d.target, k);
    controls.update();
    if (camera.position.distanceTo(d.pos) < 0.05) desired.current = null;
  });
  return null;
}

// ───────────────────────────── DOM labels ─────────────────────────────

/** Projects anchors to screen space each frame and moves the DOM labels (no extra React roots). */
function LabelProjector({ els, zoneEls, nodes }: { els: React.RefObject<Map<string, HTMLElement>>; zoneEls: React.RefObject<Map<string, HTMLElement>>; nodes: NetworkNode[] }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    const place = (el: HTMLElement | undefined, x: number, y: number, z: number, center: boolean) => {
      if (!el) return;
      v.set(x, y, z).project(camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      el.style.visibility = visible ? 'visible' : 'hidden';
      const sx = ((v.x + 1) / 2) * size.width;
      const sy = ((1 - v.y) / 2) * size.height;
      el.style.transform = center ? `translate(-50%, -50%) translate(${sx}px, ${sy}px)` : `translate(${sx}px, ${sy}px)`;
    };
    for (const n of nodes) place(els.current.get(n.id), n.position[0], LABEL_Y[n.kind] ?? 3.6, n.position[1], true);
    for (const k of ZONES) {
      const a = ZONE_LABEL[k].anchor;
      place(zoneEls.current.get(k), a[0], a[1], a[2], false);
    }
  });
  return null;
}

// ───────────────────────────── Root ─────────────────────────────

const tf = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
const formatTonnes = (t: number) => `${tf.format(t)} t/ay`;

export default function Scene3D() {
  const plan = useFlowPlan();
  const { network, nodeById } = useNetworkIndex();
  const { selectNode, selectedNode } = useApp();
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const labelEls = useRef(new Map<string, HTMLElement>());
  const zoneEls = useRef(new Map<string, HTMLElement>());
  const curves = useMemo(() => {
    const m = new Map<string, Curve>();
    for (const e of network.edges) {
      const c = curveFor(e, nodeById);
      if (c) m.set(e.id, c);
    }
    return m;
  }, [network, nodeById]);
  const busy = plan.material !== null;

  return (
    <div className="scene3d-wrap">
      <Canvas
        className="scene3d"
        shadows={{ type: THREE.PCFShadowMap }}
        dpr={[1, 1.6]}
        camera={{ fov: 36, near: 0.5, far: 320, position: [6, 33, 37] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onPointerMissed={() => selectNode(null)}
        aria-label="Karabük endüstriyel ekosisteminin üç boyutlu stilize maketi"
      >
        <color attach="background" args={[C.sky]} />
        <fog attach="fog" args={[C.sky, 75, 160]} />
        <hemisphereLight args={['#ffffff', '#b9b3a6', 1.15]} />
        <ambientLight intensity={0.25} />
        <directionalLight
          position={[-16, 30, 18]}
          intensity={2.1}
          castShadow
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-30}
          shadow-camera-right={30}
          shadow-camera-top={26}
          shadow-camera-bottom={-26}
          shadow-bias={-0.0005}
        />
        <directionalLight position={[20, 12, -14]} intensity={0.45} color="#ffe2c4" />
        <SiteContext busy={busy} />
        <MainlineEdges curves={curves} edges={network.edges} dim={busy} />
        {network.nodes.map((n) => (
          <NodeModel key={n.id} node={n} plan={plan} />
        ))}
        <Flows plan={plan} curves={curves} reduced={reduced} />
        <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={10} maxDistance={95} maxPolarAngle={Math.PI / 2.3} target={HOME_TARGET.toArray()} />
        <CameraRig plan={plan} reduced={reduced} nodes={nodeById} />
        <LabelProjector els={labelEls} zoneEls={zoneEls} nodes={network.nodes} />
      </Canvas>
      <div className={`labels3d${busy ? ' is-busy' : ''}`}>
        {ZONES.map((k) => (
          <div
            key={k}
            ref={(el) => {
              if (el) zoneEls.current.set(k, el);
              else zoneEls.current.delete(k);
            }}
            className={`zone3d zone3d--${k}`}
          >
            <strong>{ZONE_LABEL[k].title}</strong>
            <span>{ZONE_LABEL[k].sub}</span>
          </div>
        ))}
        {network.nodes.map((n) => {
          const active = plan.activeNodes.has(n.id) || selectedNode === n.id;
          const dim = busy && !plan.activeNodes.has(n.id) && selectedNode !== n.id;
          return (
            <button
              key={n.id}
              ref={(el) => {
                if (el) labelEls.current.set(n.id, el);
                else labelEls.current.delete(n.id);
              }}
              className={`label3d label3d--${n.evidence}${active ? ' is-active' : ''}${dim ? ' is-dim' : ''}`}
              style={active && busy ? { borderColor: plan.sceneColor, boxShadow: `inset 3px 0 0 ${plan.sceneColor}` } : undefined}
              onClick={() => selectNode(n.id)}
              aria-label={`${n.label} — ayrıntıları aç`}
            >
              {n.short}
              {plan.nodeTonnes.has(n.id) && (
                <span className="label3d__t" title="Seçilen alternatifte bu alıcı düğümüne tahsis edilen aylık miktar (backend optimizasyonu)">
                  {formatTonnes(plan.nodeTonnes.get(n.id)!)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
