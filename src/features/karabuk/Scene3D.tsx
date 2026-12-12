import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { NetworkEdge, NetworkNode, NodeEvidence, ProcessKind } from '../../domain/models';
import { KARABUK_NETWORK } from '../../data/karabuk-network';
import { useApp } from '../../state/store';
import { EDGE_DRAW, useFlowPlan, type FlowPlan } from './flowPlan';

const NODE_BY_ID = new Map(KARABUK_NETWORK.nodes.map((n) => [n.id, n]));
const PAPER = '#e9e2d3';

// ───────────────────────────── Materials by evidence ─────────────────────────────

interface Look {
  evidence: NodeEvidence;
  active: boolean;
  dim: boolean;
  tint: string;
}
const LookCtx = createContext<Look>({ evidence: 'verified', active: false, dim: false, tint: PAPER });

function Mat() {
  const { evidence, active, dim, tint } = useContext(LookCtx);
  const emissive = active ? tint : '#000000';
  if (evidence === 'verified' || evidence === 'secondary') {
    return (
      <meshStandardMaterial
        color={evidence === 'verified' ? PAPER : '#c9bfac'}
        roughness={0.82}
        metalness={0.04}
        emissive={emissive}
        emissiveIntensity={active ? 0.22 : 0}
        transparent={dim}
        opacity={dim ? 0.45 : 1}
      />
    );
  }
  if (evidence === 'representative') {
    return <meshStandardMaterial color={PAPER} transparent opacity={dim ? 0.12 : active ? 0.4 : 0.24} depthWrite={false} emissive={emissive} emissiveIntensity={active ? 0.5 : 0} />;
  }
  return <meshBasicMaterial color={PAPER} transparent opacity={0.04} depthWrite={false} />;
}

function Outline() {
  const { evidence, active, dim, tint } = useContext(LookCtx);
  if (evidence === 'verified' || evidence === 'secondary') return null;
  const color = active ? tint : evidence === 'external-potential' ? '#a59d8f' : PAPER;
  return <Edges color={color} transparent opacity={dim ? 0.25 : active ? 1 : 0.7} />;
}

type V3 = [number, number, number];
function Box({ p, s, r }: { p: V3; s: V3; r?: V3 }) {
  return (
    <mesh position={p} rotation={r} castShadow receiveShadow>
      <boxGeometry args={s} />
      <Mat />
      <Outline />
    </mesh>
  );
}
function Cyl({ p, r, h, rt, seg = 24, rot }: { p: V3; r: number; h: number; rt?: number; seg?: number; rot?: V3 }) {
  return (
    <mesh position={p} rotation={rot} castShadow receiveShadow>
      <cylinderGeometry args={[rt ?? r, r, h, seg]} />
      <Mat />
      <Outline />
    </mesh>
  );
}
function Cone({ p, r, h }: { p: V3; r: number; h: number }) {
  return (
    <mesh position={p} castShadow receiveShadow>
      <coneGeometry args={[r, h, 18]} />
      <Mat />
      <Outline />
    </mesh>
  );
}
function Gable({ p, w, d, h }: { p: V3; w: number; d: number; h: number }) {
  // Triangular prism roof along the depth axis.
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
      <Mat />
      <Outline />
    </mesh>
  );
}

/** Stylised architectural model per process kind. Not a replica of any real plant. */
function ProcessModel({ kind }: { kind: ProcessKind }) {
  switch (kind) {
    case 'blast-furnace':
      return (
        <group>
          <Cyl p={[0, 2.6, 0]} r={1.05} rt={0.62} h={5.2} />
          <Cyl p={[0, 5.6, 0]} r={0.35} h={0.9} />
          {[-1.9, -2.9, -3.9].map((x) => (
            <group key={x}>
              <Cyl p={[x, 1.9, 0.9]} r={0.46} h={3.8} />
              <mesh position={[x, 3.8, 0.9]} castShadow>
                <sphereGeometry args={[0.46, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
                <Mat />
              </mesh>
            </group>
          ))}
          <Box p={[0.4, 0.5, -1.4]} s={[2.4, 1, 1.4]} />
          <Cyl p={[1.2, 4, 0]} r={0.12} h={3} rot={[0, 0, -0.5]} />
        </group>
      );
    case 'steelmaking-bof':
      return (
        <group>
          <Box p={[0, 1.3, 0]} s={[3.6, 2.6, 2.6]} />
          <Gable p={[0, 2.6, 0]} w={3.6} d={2.6} h={0.9} />
          <Box p={[2.3, 0.9, 0.2]} s={[1, 1.8, 1.8]} />
          <Cyl p={[-1.3, 3.6, -0.8]} r={0.22} h={4.4} />
        </group>
      );
    case 'rolling-mill':
      return (
        <group rotation={[0, -0.35, 0]}>
          <Box p={[0, 0.7, 0]} s={[6.2, 1.4, 1.5]} />
          <group rotation={[0, Math.PI / 2, 0]}>
            <Gable p={[0, 1.4, 0]} w={1.5} d={6.2} h={0.5} />
          </group>
          <Box p={[-3.6, 0.5, 0.6]} s={[1.2, 1, 2.6]} />
        </group>
      );
    case 'sinter':
      return (
        <group rotation={[0, 0.3, 0]}>
          <Box p={[0, 0.8, 0]} s={[4, 1.6, 1.4]} />
          <Box p={[2.6, 1.2, 0]} s={[2.2, 0.28, 0.5]} r={[0, 0, 0.35]} />
          <Cyl p={[-1.5, 2.6, 0.5]} r={0.26} h={3.6} />
        </group>
      );
    case 'slag-granulation':
      return (
        <group>
          <Cyl p={[0, 0.5, 0]} r={1.1} h={1} />
          <Cyl p={[1.6, 1.4, -0.2]} r={0.55} h={2.8} />
          <Box p={[-1.5, 0.9, 0.3]} s={[1.2, 1.8, 1.2]} />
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
          <Cone p={[-0.9, 0.35, 1.7]} r={0.7} h={0.7} />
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

const LABEL_Y: Partial<Record<ProcessKind, number>> = { 'blast-furnace': 6.6, cement: 5.4, 'steelmaking-bof': 4.4, sinter: 4.6 };

/** Footprint ring encodes evidence: solid = verified, dashed = secondary, dotted = representative, broken outline = external. */
function Footprint({ evidence, active, tint }: { evidence: NodeEvidence; active: boolean; tint: string }) {
  const segments = evidence === 'verified' ? 1 : evidence === 'secondary' ? 16 : evidence === 'representative' ? 40 : 10;
  const fill = evidence === 'verified' ? 1 : evidence === 'secondary' ? 0.62 : evidence === 'representative' ? 0.3 : 0.5;
  const color = active ? tint : evidence === 'external-potential' ? '#8d867a' : PAPER;
  const arcs = useMemo(() => Array.from({ length: segments }, (_, i) => (i / segments) * Math.PI * 2), [segments]);
  return (
    <group rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
      {arcs.map((a) => (
        <mesh key={a}>
          <ringGeometry args={[2.55, 2.62, 8, 1, a, ((Math.PI * 2) / segments) * fill]} />
          <meshBasicMaterial color={color} transparent opacity={active ? 0.95 : 0.5} />
        </mesh>
      ))}
      {active && (
        <mesh>
          <circleGeometry args={[2.5, 48]} />
          <meshBasicMaterial color={tint} transparent opacity={0.09} />
        </mesh>
      )}
    </group>
  );
}

function NodeModel({ node, plan }: { node: NetworkNode; plan: FlowPlan }) {
  const { selectedNode, selectNode } = useApp();
  const [hover, setHover] = useState(false);
  const active = plan.activeNodes.has(node.id) || selectedNode === node.id;
  const dim = plan.material !== null && !plan.activeNodes.has(node.id);
  const tint = plan.material ? plan.color : '#ff6b2c';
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
        <Footprint evidence={node.evidence} active={active || hover} tint={tint} />
      </group>
    </LookCtx.Provider>
  );
}

// ───────────────────────────── Flows ─────────────────────────────

function curveFor(edge: NetworkEdge): THREE.QuadraticBezierCurve3 {
  const a = NODE_BY_ID.get(edge.from)!.position;
  const b = NODE_BY_ID.get(edge.to)!.position;
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const lift = edge.kind === 'mainline' ? 1.2 : 1.6 + dist * 0.22;
  return new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(a[0], 0.4, a[1]),
    new THREE.Vector3((a[0] + b[0]) / 2, lift, (a[1] + b[1]) / 2),
    new THREE.Vector3(b[0], 0.4, b[1]),
  );
}

const CURVES = new Map(KARABUK_NETWORK.edges.map((e) => [e.id, curveFor(e)]));

/** Main production line (sinter → BF → steel shop → rolling), always visible as a dashed thread. */
function MainlineEdges({ dim }: { dim: boolean }) {
  const lines = useMemo(() => {
    const mat = new THREE.LineDashedMaterial({ color: '#a59d8f', dashSize: 0.45, gapSize: 0.3, transparent: true, opacity: 0.6 });
    return {
      mat,
      objs: KARABUK_NETWORK.edges
        .filter((e) => e.kind === 'mainline')
        .map((e) => {
          const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(CURVES.get(e.id)!.getPoints(48)), mat);
          l.computeLineDistances();
          return l;
        }),
    };
  }, []);
  useEffect(() => {
    lines.mat.opacity = dim ? 0.2 : 0.6;
  }, [dim, lines]);
  return (
    <group>
      {lines.objs.map((o) => (
        <primitive key={o.uuid} object={o} />
      ))}
    </group>
  );
}

function FlowTube({ edgeId, delay, color, muted, startRef, reduced }: { edgeId: string; delay: number; color: string; muted: boolean; startRef: React.RefObject<number>; reduced: boolean }) {
  const geo = useMemo(() => new THREE.TubeGeometry(CURVES.get(edgeId)!, 64, muted ? 0.05 : 0.09, 8), [edgeId, muted]);
  const total = geo.index!.count;
  useFrame(({ clock }) => {
    const t = reduced ? 1 : Math.min(1, Math.max(0, (clock.elapsedTime - startRef.current - delay) / EDGE_DRAW));
    const n = Math.floor((t * total) / 6) * 6;
    geo.setDrawRange(0, n);
  });
  return (
    <mesh geometry={geo}>
      <meshBasicMaterial color={muted ? '#6f685e' : color} transparent opacity={muted ? 0.5 : 0.95} toneMapped={false} />
    </mesh>
  );
}

const MAX_PARTICLES = 160;
function Particles({ plan, startRef, reduced }: { plan: FlowPlan; startRef: React.RefObject<number>; reduced: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const lanes = useMemo(
    () => [...plan.schedule.entries()].filter(([id]) => !plan.mutedEdges.has(id)).map(([id, delay]) => ({ curve: CURVES.get(id)!, delay })),
    [plan],
  );
  const p = new THREE.Vector3();
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const now = clock.elapsedTime - startRef.current;
    let i = 0;
    for (const lane of lanes) {
      if (now < lane.delay + EDGE_DRAW) continue;
      for (let k = 0; k < 7 && i < MAX_PARTICLES; k++, i++) {
        const u = (((now - lane.delay) * 0.32 + k / 7) % 1 + 1) % 1;
        lane.curve.getPoint(u, p);
        dummy.position.copy(p);
        const s = 0.5 + 0.5 * Math.sin(u * Math.PI);
        dummy.scale.setScalar(s);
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
      <sphereGeometry args={[0.16, 10, 8]} />
      <meshBasicMaterial color={plan.color} toneMapped={false} />
    </instancedMesh>
  );
}

function Flows({ plan, reduced }: { plan: FlowPlan; reduced: boolean }) {
  const startRef = useRef(0);
  const clock = useThree((s) => s.clock);
  useEffect(() => {
    startRef.current = clock.elapsedTime;
  }, [plan, clock]);
  if (!plan.material) return null;
  return (
    <group>
      {[...plan.schedule.entries()].map(([id, delay]) => (
        <FlowTube key={`${plan.material}-${id}`} edgeId={id} delay={delay} color={plan.color} muted={plan.mutedEdges.has(id)} startRef={startRef} reduced={reduced} />
      ))}
      <Particles key={plan.material + plan.schedule.size} plan={plan} startRef={startRef} reduced={reduced} />
    </group>
  );
}

// ───────────────────────────── Ground ─────────────────────────────

function Ground() {
  const contours = useMemo(() => {
    const loops: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 7; k++) {
      const pts: THREE.Vector3[] = [];
      const base = 3 + k * 1.75;
      for (let i = 0; i <= 160; i++) {
        const a = (i / 160) * Math.PI * 2;
        const r = base + Math.sin(a * 3 + k) * 0.6 + Math.sin(a * 5 - k * 0.7) * 0.35;
        pts.push(new THREE.Vector3(Math.cos(a) * r - 1.5, 0.02, Math.sin(a) * r * 0.82 + 1));
      }
      loops.push(new THREE.BufferGeometry().setFromPoints(pts));
    }
    return loops;
  }, []);
  const river = useMemo(() => {
    const c = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-17, 0.01, -1),
      new THREE.Vector3(-9, 0.01, 0.4),
      new THREE.Vector3(-2, 0.01, -0.2),
      new THREE.Vector3(4, 0.01, 1.6),
      new THREE.Vector3(11, 0.01, 2.2),
      new THREE.Vector3(17, 0.01, 6),
    ]);
    return new THREE.TubeGeometry(c, 120, 0.35, 4);
  }, []);
  return (
    <group>
      <mesh position={[0, -0.7, 0]} receiveShadow>
        <cylinderGeometry args={[17.2, 17.6, 1.4, 128]} />
        <meshStandardMaterial color="#1c1a17" roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]} receiveShadow>
        <circleGeometry args={[17.2, 128]} />
        <meshStandardMaterial color="#2a2723" roughness={0.95} />
      </mesh>
      {contours.map((g, i) => (
        <lineLoop key={i} geometry={g}>
          <lineBasicMaterial color={PAPER} transparent opacity={0.07} />
        </lineLoop>
      ))}
      <mesh geometry={river} scale={[1, 0.05, 1]}>
        <meshStandardMaterial color="#33434f" roughness={0.4} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[17.05, 17.2, 128]} />
        <meshBasicMaterial color={PAPER} transparent opacity={0.25} />
      </mesh>
    </group>
  );
}

// ───────────────────────────── Camera ─────────────────────────────

function CameraRig({ plan, reduced }: { plan: FlowPlan; reduced: boolean }) {
  const { selectedNode } = useApp();
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  const camera = useThree((s) => s.camera);
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  // Portrait screens see less horizontally: pull the camera back.
  const reach = aspect < 1 ? Math.min(2.3, 1 / aspect) : 1;
  const desired = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  // Intro: descend from a plan view (as if diving from the national map) to an oblique view.
  useEffect(() => {
    const home = new THREE.Vector3(18, 17, 22).multiplyScalar(reach);
    if (reduced) {
      camera.position.copy(home);
      return;
    }
    camera.position.set(0.5, 70 * reach, 6);
    desired.current = { pos: home, target: new THREE.Vector3(0, 0, 1) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, reduced]);

  useEffect(() => {
    let target: THREE.Vector3 | null = null;
    let offset = new THREE.Vector3(12, 13, 16);
    if (selectedNode) {
      const n = NODE_BY_ID.get(selectedNode)!;
      target = new THREE.Vector3(n.position[0], 1, n.position[1]);
      offset = new THREE.Vector3(8, 8, 11);
    } else if (plan.activeNodes.size) {
      const pts = [...plan.activeNodes].map((id) => NODE_BY_ID.get(id)!.position);
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
      const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      target = new THREE.Vector3(cx, 0, cz);
      // Frame the whole chain: pull back in proportion to its spread.
      const spread = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz)));
      offset = new THREE.Vector3(0.55, 0.6, 0.75).normalize().multiplyScalar(Math.max(24, spread * 3.1));
    }
    if (!target) return;
    offset.multiplyScalar(reach);
    if (reduced && controls) {
      controls.target.copy(target);
      camera.position.copy(target.clone().add(offset));
      return;
    }
    desired.current = { pos: target.clone().add(offset), target };
  }, [selectedNode, plan, reduced, controls, camera, reach]);

  useEffect(() => {
    if (!controls) return;
    const stop = () => (desired.current = null);
    controls.addEventListener('start', stop);
    return () => controls.removeEventListener('start', stop);
  }, [controls]);

  useFrame((_, dt) => {
    const d = desired.current;
    if (!d || !controls) return;
    const k = 1 - Math.pow(0.0025, dt);
    camera.position.lerp(d.pos, k);
    controls.target.lerp(d.target, k);
    controls.update();
    if (camera.position.distanceTo(d.pos) < 0.05) desired.current = null;
  });
  return null;
}

/** Projects each node's label anchor to screen space every frame and positions the DOM labels (no extra React roots). */
function LabelProjector({ els }: { els: React.RefObject<Map<string, HTMLButtonElement>> }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    for (const n of KARABUK_NETWORK.nodes) {
      const el = els.current.get(n.id);
      if (!el) continue;
      v.set(n.position[0], LABEL_Y[n.kind] ?? 3.4, n.position[1]).project(camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      el.style.visibility = visible ? 'visible' : 'hidden';
      el.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px)`;
    }
  });
  return null;
}

export default function Scene3D() {
  const plan = useFlowPlan();
  const { selectNode, selectedNode } = useApp();
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const labelEls = useRef(new Map<string, HTMLButtonElement>());
  return (
    <div className="scene3d-wrap">
      <SceneCanvas plan={plan} reduced={reduced} onMiss={() => selectNode(null)} labelEls={labelEls} />
      <div className="labels3d">
        {KARABUK_NETWORK.nodes.map((n) => {
          const active = plan.activeNodes.has(n.id) || selectedNode === n.id;
          const dim = plan.material !== null && !plan.activeNodes.has(n.id);
          return (
            <button
              key={n.id}
              ref={(el) => {
                if (el) labelEls.current.set(n.id, el);
                else labelEls.current.delete(n.id);
              }}
              className={`label3d label3d--${n.evidence}${active ? ' is-active' : ''}${dim ? ' is-dim' : ''}`}
              onClick={() => selectNode(n.id)}
              aria-label={`${n.label} — ayrıntıları aç`}
            >
              {n.short}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SceneCanvas({ plan, reduced, onMiss, labelEls }: { plan: FlowPlan; reduced: boolean; onMiss(): void; labelEls: React.RefObject<Map<string, HTMLButtonElement>> }) {
  return (
    <Canvas
      className="scene3d"
      shadows={{ type: THREE.PCFShadowMap }}
      dpr={[1, 1.75]}
      camera={{ fov: 38, near: 0.5, far: 300, position: [18, 17, 22] }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onPointerMissed={onMiss}
      aria-label="Karabük endüstriyel ekosisteminin üç boyutlu stilize modeli"
    >
      <color attach="background" args={['#121110']} />
      <fog attach="fog" args={['#121110', 45, 110]} />
      <hemisphereLight args={['#f3ead8', '#1a1714', 0.75]} />
      <directionalLight position={[14, 26, 10]} intensity={1.7} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-22} shadow-camera-right={22} shadow-camera-top={22} shadow-camera-bottom={-22} />
      <directionalLight position={[-18, 10, -14]} intensity={0.35} color="#ffb48a" />
      <Ground />
      <MainlineEdges dim={plan.material !== null} />
      {KARABUK_NETWORK.nodes.map((n) => (
        <NodeModel key={n.id} node={n} plan={plan} />
      ))}
      <Flows plan={plan} reduced={reduced} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={9} maxDistance={110}maxPolarAngle={Math.PI / 2.25} target={[0, 0, 1]} />
      <CameraRig plan={plan} reduced={reduced} />
      <LabelProjector els={labelEls} />
    </Canvas>
  );
}
