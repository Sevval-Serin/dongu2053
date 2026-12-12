import type { MaterialPassport } from '../domain/models';
import { API_BASE, ApiError } from './api';
import { DEFAULT_WEIGHTS, passportToMatchInput } from './match';

/**
 * Phase 05 — Circular Resource Optimization & Impact Intelligence client.
 * Loops, allocations, logistics and impact are computed only by the FastAPI backend (backend/dongu_api/circular):
 * the browser never invents a facility, capacity, distance, price or emission factor. Offline, the journey falls back
 * to the Phase 01 local graph and greedy demo, clearly badged as such.
 */

export type DataClass = 'VERIFIED' | 'CALCULATED' | 'USER_PROVIDED' | 'ASSUMED' | 'SIMULATED' | 'UNKNOWN';
export type Objective = 'min_cost' | 'max_co2_reduction' | 'max_raw_material_saving' | 'balanced';
export type CapacityMode = 'strict_verified' | 'user_override' | 'scenario_simulation';
export type LoopClass = 'verified_production_loop' | 'candidate_loop' | 'graph_cycle_unverified' | 'open_chain';

export const DATA_CLASS_META: Record<DataClass, { label: string; short: string }> = {
  VERIFIED: { label: 'Doğrulanmış', short: 'Doğrulanmış' },
  CALCULATED: { label: 'Hesaplanan', short: 'Hesaplanan' },
  USER_PROVIDED: { label: 'Kullanıcı girdisi', short: 'Kullanıcı' },
  ASSUMED: { label: 'Varsayım', short: 'Varsayım' },
  SIMULATED: { label: 'Simülasyon', short: 'Simülasyon' },
  UNKNOWN: { label: 'Bilinmiyor', short: 'Bilinmiyor' },
};

export const OBJECTIVES: { id: Objective; label: string; short: string }[] = [
  { id: 'min_cost', label: 'En düşük net maliyet', short: 'Maliyet' },
  { id: 'max_co2_reduction', label: 'En yüksek net CO₂e azaltımı', short: 'CO₂e' },
  { id: 'max_raw_material_saving', label: 'En yüksek hammadde tasarrufu', short: 'Hammadde' },
  { id: 'balanced', label: 'Dengeli optimizasyon', short: 'Dengeli' },
];

export const CAPACITY_MODES: { id: CapacityMode; label: string; note: string }[] = [
  { id: 'strict_verified', label: 'Doğrulanmış', note: 'Yalnızca kaynakla doğrulanmış kapasite. Gerçek tesislerin kapasitesi bilinmediği için tahsis yapılmayabilir.' },
  { id: 'user_override', label: 'Kendi kapasitem', note: 'Yalnızca sizin girdiğiniz kapasiteler kullanılır; sonuç “kullanıcı girdisi” olarak etiketlenir.' },
  { id: 'scenario_simulation', label: 'Simülasyon', note: 'demo-v1 gösterim senaryosu: varsayımsal kapasite, fiyat ve katsayılar. Gerçek saha sonucu değildir.' },
];

export const LOOP_CLASS_META: Record<LoopClass, { label: string; tone: 'ok' | 'warn' | 'unknown' | 'plain' }> = {
  verified_production_loop: { label: 'Doğrulanmış üretim döngüsü', tone: 'ok' },
  candidate_loop: { label: 'Aday döngü · tesiste doğrulanmadı', tone: 'warn' },
  graph_cycle_unverified: { label: 'Doğrulanmamış graf döngüsü', tone: 'unknown' },
  open_chain: { label: 'Açık zincir · döngü kapanmaz', tone: 'plain' },
};

export type FlowStatus = 'active' | 'candidate' | 'blocked' | 'simulated';

export const FLOW_STATUS_META: Record<FlowStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'unknown' }> = {
  active: { label: 'Aktif · tesiste doğrulanmış', tone: 'ok' },
  candidate: { label: 'Aday · tesiste doğrulanmadı', tone: 'warn' },
  blocked: { label: 'Bloklu · kritik veri eksik', tone: 'bad' },
  simulated: { label: 'Simülasyon', tone: 'unknown' },
};

export interface Q {
  value: number | null;
  unit: string;
  dataClass: DataClass;
  sourceIds?: string[];
  note?: string | null;
}

// ── Loops ──
export interface LoopStep {
  edgeId: string;
  sceneEdgeId: string | null;
  fromId: string;
  fromLabel: string;
  toId: string;
  toLabel: string;
  kind: string;
  carrier: string;
  process: string;
  inputState: string;
  outputState: string;
  evidence: string;
  evidenceLabel: string;
  atFacility: string;
  atFacilityLabel: string;
  candidateId: string | null;
  technicalStatus: string | null;
  technicalStatusLabel: string | null;
  verified: boolean;
  simulated: boolean;
  sources: { sourceId: string; locator?: string | null; title: string }[];
  risks: string[];
  /** Scene node ids at both ends; null when the step is not represented in the Karabük scene. */
  sceneFromNodeId: string | null;
  sceneToNodeId: string | null;
  flowStatus: FlowStatus;
}

export interface LoopNode {
  id: string;
  label: string;
  kind: string;
  category: 'VERIFIED_FACILITY' | 'REPRESENTATIVE' | 'SIMULATED';
  operator: string | null;
  facilityId: string | null;
  sceneNodeId: string | null;
  provinceName: string | null;
}

export interface DiscoveredLoop {
  loopId: string;
  kind: 'cycle' | 'chain';
  loopClass: LoopClass;
  classLabel: string;
  classNote: string;
  length: number;
  nodes: LoopNode[];
  steps: LoopStep[];
  companies: string[];
  multiCompany: boolean;
  routeIds: string[];
  candidateIds: string[];
  technicalStatus: string;
  technicalStatusLabel: string;
  routeTechnical: { routeId: string; routeName: string; verdict: string; label: string }[];
  unverifiedSteps: number;
  reliability: { level: 'verified' | 'literature_supported' | 'weak'; label: string; basis: string };
  sources: { sourceId: string; locator?: string | null; title: string }[];
  sceneEdgeIds: string[];
  sceneNodeIds: string[];
  simulated: boolean;
  explanation: string;
}

export interface LoopDiscoverResponse {
  discoveryId: string;
  generatedAt: string;
  material: { id: string; name: string };
  source: { facilityId: string | null; name: string };
  parameters: Record<string, unknown>;
  loops: DiscoveredLoop[];
  counts: Record<LoopClass | 'multiCompanyCycles' | 'total', number>;
  graph: { nodes: number; edges: number; candidateEdges: number; matchId: string };
  pruned: { edgeId: string; reason: string; detail: string }[];
  completionHints: string[];
  limitations: string[];
  disclaimer: string;
}

// ── Optimisation ──
export interface Shipment {
  candidateId: string;
  mode: TransportMode;
  modeLabel: string;
  tonnes: number;
  distance: Q;
  distanceBasis: string;
  trips: number | null;
  tripsNote: string;
  tonneKm: Q;
  cost: Q;
  co2e: Q;
  dataClass: DataClass;
}

export interface Allocation {
  candidateId: string;
  facilityId: string;
  facilityName: string;
  operator: string | null;
  kind: 'facility' | 'simulated_buyer';
  routeId: string;
  routeName: string;
  status: string;
  statusLabel: string;
  tonnes: Q;
  shareOfSupply: number | null;
  active: boolean;
  capacity: Q;
  capacityUse: number | null;
  shipments: Shipment[];
  location: { lat: number; lon: number } | null;
  provinceName: string | null;
  flags: string[];
  dataClass: DataClass;
}

export interface NotAdmitted {
  candidateId: string;
  facilityName: string;
  kind: string;
  routeId: string;
  status: string;
  reasons: string[];
}

export interface CompanyBenefit {
  companyId: string;
  name: string;
  role: 'producer' | 'buyer' | 'producer_and_buyer';
  benefit: Q;
  components: Record<string, number | null>;
}

export interface ImpactResult {
  totals: Record<'recovered' | 'secondaryProduct' | 'primarySaved' | 'grossCo2e' | 'processingCo2e' | 'transportCo2e' | 'netCo2e' | 'water', Q>;
  dataClass: DataClass;
  estimated: boolean;
  missing: string[];
  method: string[];
  disclaimer: string;
}

export interface EconomicResult {
  totals: Record<'avoidedPurchase' | 'avoidedDisposal' | 'processingCost' | 'transportCost' | 'setupCost' | 'netBenefit', Q>;
  perCompany: CompanyBenefit[] | null;
  perCompanyStatus: string;
  costBearer: { processing: string; transport: string; setup: string; transferPricePerTonne: number | null } | null;
  costBearerClass: DataClass;
  doubleCountingCheck: { systemNetBenefit: number; sumOfCompanies: number; consistent: boolean; note: string } | null;
  dataClass: DataClass;
  estimated: boolean;
  missing: string[];
  method: string[];
  disclaimer: string;
}

export type IndicatorKey =
  | 'allocated'
  | 'primarySaved'
  | 'grossCo2e'
  | 'netCo2e'
  | 'processingCo2e'
  | 'transportCo2e'
  | 'logisticsCost'
  | 'processingCost'
  | 'setupCost'
  | 'netBenefit'
  | 'water';

export interface OptimizationResult {
  optimizationId: string;
  objective: Objective;
  objectiveLabel: string;
  status: 'optimal' | 'no_admissible_links' | 'undetermined' | 'infeasible' | 'time_limit' | 'solver_error';
  statusLabel: string;
  capacityMode: CapacityMode;
  capacityModeLabel: string;
  factorSet: 'verified' | 'scenario';
  scenarioId: string | null;
  parameterFingerprint: string;
  material: { id: string; name: string };
  source: { facilityId: string | null; name: string };
  supply: Q;
  allocations: Allocation[];
  unallocated: Q;
  notAdmitted: NotAdmitted[];
  solver: { name: string; interface: string; model: string; variables: number; binaries: number; constraints: number; status: string; message: string; runtimeMs: number } | null;
  constraintsApplied: string[];
  impact: ImpactResult | null;
  economics: EconomicResult | null;
  indicators: Partial<Record<IndicatorKey, Q>>;
  payoff: Record<string, unknown> | null;
  dataClass: DataClass;
  simulationShare: number | null;
  technicalSummary: Record<string, number>;
  requiredData: string[];
  limitations: string[];
  disclaimer: string;
}

export interface Alternative {
  label: string;
  objective: Objective;
  objectiveLabel: string;
  status: OptimizationResult['status'];
  statusLabel: string;
  result: OptimizationResult;
  leads: string[];
  whyItStandsOut: string;
  tradeOffs: string[];
}

export interface CompareResponse {
  comparisonId: string;
  status: string;
  sameAssumptions: { supply: Q; capacityMode: CapacityMode; factorSet: string; scenarioId: string | null; parameterFingerprint: string; linkSet: string[]; note: string };
  alternatives: Alternative[];
  table: { key: string; label: string; unit: string; higherIsBetter: boolean; values: { label: string; value: number | null; text?: string; dataClass: DataClass; best: boolean }[] }[];
  payoff: Record<string, unknown> | null;
  recommendation: { single: null; distinctAllocations: number; note: string };
  excludedFromComparison: { candidateId: string; facilityName: string; reasons: string[] }[];
  limitations: string[];
  disclaimer: string;
}

// ── Logistics (/logistics/optimize) ──
export type TransportMode = 'road_hgv' | 'onsite' | 'rail';
export type TransportCriterion = 'cost' | 'co2';

export interface ModeAssessment {
  mode: TransportMode;
  label: string;
  applicable: boolean;
  reason: string | null;
  scenarioOnly: boolean;
  distance: Q;
  distanceBasis: string;
  distanceNote: string;
  payload: Q;
  costPerTonneKm: Q;
  kgCo2ePerTonneKm: Q;
  maxTripsPerMonth: Q;
  costPerTonne: Q;
  kgCo2ePerTonne: Q;
}

export interface LinkLogistics {
  candidateId: string;
  facilityName: string;
  kind: string;
  routeId: string;
  status: string;
  statusLabel: string;
  sameSite: boolean;
  greatCircleKm: number | null;
  tonnes: Q | null;
  modes: ModeAssessment[];
  shipments: Shipment[];
  recommendedMode: TransportMode | null;
  feasible: boolean;
  issues: string[];
  dataClass: DataClass;
}

export interface LogisticsResponse {
  criterion: TransportCriterion;
  capacityMode: CapacityMode;
  capacityModeLabel: string;
  factorSet: 'verified' | 'scenario';
  scenarioId: string | null;
  supply: Q;
  links: LinkLogistics[];
  totals: Record<'cost' | 'co2e' | 'tonneKm', Q>;
  method: string[];
  limitations: string[];
  disclaimer: string;
}

// ── Impact / economics of a given allocation (/impact/calculate, /economics/calculate) ──
export interface AllocationIn {
  candidateId: string;
  tonnes: number;
  mode?: TransportMode | null;
}

interface AllocationEvaluation {
  shipments: Shipment[];
  warnings: string[];
  supply: Q;
  unallocated: Q | null;
  factorSet: 'verified' | 'scenario';
  scenarioId: string | null;
  capacityMode: CapacityMode;
}

export interface ImpactResponse extends AllocationEvaluation {
  impact: ImpactResult;
}

export interface EconomicsResponse extends AllocationEvaluation {
  economics: EconomicResult;
}

/** Allocations of an optimisation result in the shape the Part 5 endpoints take (tonnes > 0, with the chosen mode). */
export function toAllocationIn(allocations: Allocation[]): AllocationIn[] {
  return allocations
    .filter((a) => a.tonnes.value != null && a.tonnes.value > 0)
    .map((a) => ({ candidateId: a.candidateId, tonnes: a.tonnes.value as number, mode: a.shipments[0]?.mode ?? null }));
}

// ───────────────────────────── Request bodies ─────────────────────────────

export interface CircularOptions {
  ruleset: 'reference' | 'demo';
  buyerSpec: Record<string, number>;
  capacityMode: CapacityMode;
  /** User capacities (candidateId → t/ay); used in user_override and scenario modes. */
  capacity?: Record<string, number>;
  /** Supply override (t/ay) when the passport has no quantity. */
  supply?: number | null;
  allowRail?: boolean;
  /** Restrict the allocation to these candidates (the loop chosen in Stage 4). */
  candidateIds?: string[] | null;
}

export function circularBody(p: MaterialPassport, o: CircularOptions, extra: Record<string, unknown> = {}) {
  const parameters: Record<string, unknown> = {};
  const cap = Object.fromEntries(Object.entries(o.capacity ?? {}).filter(([, v]) => Number.isFinite(v) && v >= 0));
  if (Object.keys(cap).length) parameters.capacity = cap;
  if (o.supply != null && o.supply > 0) parameters.supplyTonnesPerMonth = o.supply;
  return {
    passport: passportToMatchInput(p),
    options: { weights: DEFAULT_WEIGHTS, ruleset: o.ruleset, buyerSpec: o.buyerSpec, includeSimulated: true },
    capacityMode: o.capacityMode,
    parameters,
    allowRail: !!o.allowRail,
    ...(o.candidateIds && o.candidateIds.length ? { candidateIds: o.candidateIds } : {}),
    ...extra,
  };
}

async function post<T>(path: string, payload: unknown, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctrl.signal });
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw new ApiError(res.status, `Optimizasyon motoruna ulaşılamadı (HTTP ${res.status}).`);
    const j = await res.json();
    if (!res.ok) throw new ApiError(res.status, j?.error?.message ?? `HTTP ${res.status}`);
    return j as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, (e as Error)?.name === 'AbortError' ? 'Optimizasyon motoru zamanında yanıt vermedi.' : 'Optimizasyon motoruna (API) erişilemedi.');
  } finally {
    clearTimeout(timer);
  }
}

export const circularApi = {
  discoverLoops: (p: MaterialPassport, o: Pick<CircularOptions, 'ruleset' | 'buyerSpec'>) =>
    post<LoopDiscoverResponse>('/loops/discover', { passport: passportToMatchInput(p), options: { weights: DEFAULT_WEIGHTS, ruleset: o.ruleset, buyerSpec: o.buyerSpec, includeSimulated: true } }, 25000),
  optimize: (p: MaterialPassport, o: CircularOptions, objective: Objective) => post<OptimizationResult>('/loops/optimize', circularBody(p, o, { objective }), 30000),
  compare: (p: MaterialPassport, o: CircularOptions) => post<CompareResponse>('/loops/compare', circularBody(p, o), 45000),
  logistics: (p: MaterialPassport, o: CircularOptions, criterion: TransportCriterion, allocations?: AllocationIn[]) =>
    post<LogisticsResponse>('/logistics/optimize', circularBody(p, o, { criterion, ...(allocations?.length ? { allocations } : {}) }), 25000),
  impact: (p: MaterialPassport, o: CircularOptions, allocations: AllocationIn[]) => post<ImpactResponse>('/impact/calculate', circularBody(p, o, { allocations }), 25000),
  economics: (p: MaterialPassport, o: CircularOptions, allocations: AllocationIn[]) => post<EconomicsResponse>('/economics/calculate', circularBody(p, o, { allocations }), 25000),
};

// ───────────────────────────── Formatting ─────────────────────────────

const nf = (d: number) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: d, minimumFractionDigits: 0 });

export function fmtQ(q: Q | null | undefined, digits?: number): string {
  if (!q || q.value == null) return 'Bilinmiyor';
  const d = digits ?? (q.unit.startsWith('TL') ? 0 : Math.abs(q.value) >= 100 ? 0 : 1);
  return `${nf(d).format(q.value)} ${q.unit}`;
}

export function fmtNum(v: number | null | undefined, digits = 0): string {
  return v == null ? '—' : nf(digits).format(v);
}

/** Map scene edges → allocated tonnes of a solution (used by the Karabük scene). */
export function sceneAllocation(loops: DiscoveredLoop[], allocations: Allocation[]): { edgeTonnes: Map<string, number>; nodeTonnes: Map<string, number>; total: number } {
  const edgeTonnes = new Map<string, number>();
  const nodeTonnes = new Map<string, number>();
  let total = 0;
  for (const a of allocations) {
    const t = a.tonnes.value ?? 0;
    if (t <= 0) continue;
    total += t;
    const lp = loops.find((l) => l.candidateIds.includes(a.candidateId));
    if (!lp) continue;
    for (const id of lp.sceneEdgeIds) edgeTonnes.set(id, (edgeTonnes.get(id) ?? 0) + t);
    const last = lp.nodes[lp.kind === 'cycle' ? 0 : lp.nodes.length - 1];
    const terminalScene = lp.kind === 'cycle' ? lp.steps.find((s) => s.candidateId === a.candidateId)?.toId : last.sceneNodeId;
    if (terminalScene) nodeTonnes.set(terminalScene, (nodeTonnes.get(terminalScene) ?? 0) + t);
  }
  return { edgeTonnes, nodeTonnes, total };
}
