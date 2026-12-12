import type { CompatibilityResult, MaterialId, MaterialPassport } from '../domain/models';
import { SAMPLES } from '../knowledge';
import { API_BASE, ApiError } from './api';

/**
 * Phase 04 — Industrial Match Intelligence client.
 * The engine runs only on the FastAPI backend (backend/dongu_api/matching.py): candidate facilities, hard constraints
 * and scores are never computed or invented in the browser. If the API is unreachable the UI says so.
 */

export type CandidateStatus = 'eligible' | 'conditional' | 'insufficient_data' | 'excluded';
export type CriterionId = 'technical' | 'evidence' | 'logistics' | 'pretreatment' | 'capacity';
export type Weights = Record<CriterionId, number>;

export const DEFAULT_WEIGHTS: Weights = { technical: 0.45, evidence: 0.2, logistics: 0.15, pretreatment: 0.1, capacity: 0.1 };
export const CRITERIA: CriterionId[] = ['technical', 'evidence', 'logistics', 'pretreatment', 'capacity'];
export const CRITERION_LABEL: Record<CriterionId, string> = {
  technical: 'Teknik uyumluluk',
  evidence: 'Bilimsel kanıt',
  logistics: 'Lojistik avantaj',
  pretreatment: 'Ön işlem avantajı',
  capacity: 'Alıcı kapasitesi',
};

export const STATUS_META: Record<CandidateStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'unknown' }> = {
  eligible: { label: 'Uygun aday', tone: 'ok' },
  conditional: { label: 'Koşullu aday', tone: 'warn' },
  insufficient_data: { label: 'Yetersiz bilgi', tone: 'unknown' },
  excluded: { label: 'Elendi', tone: 'bad' },
};

export interface GeoPoint {
  lat: number;
  lon: number;
  precision?: string;
  sourceId?: string | null;
  locator?: string | null;
}

export interface CriterionScore {
  id: CriterionId;
  label: string;
  weight: number;
  assessed: boolean;
  score: number | null;
  points: number | null;
  maxPoints: number;
  basis: string;
  dataCategory: string;
}

export interface ScoreSummary {
  score: number;
  normalizedScore: number | null;
  coverage: number;
  lowerBound: number;
  upperBound: number;
  assessed: CriterionId[];
  notAssessed: CriterionId[];
  interpretation: string;
}

export interface HardConstraint {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'unknown';
  blocking: boolean;
  detail: string;
}

export interface MissingInfo {
  key: string;
  label: string;
  kind: 'measurement' | 'threshold' | 'facility' | 'passport';
  critical: boolean;
  why: string;
}

export interface PretreatmentStep {
  step: string;
  status: 'done' | 'required' | 'not_stated';
  reason: string;
}

export interface PathwayStep {
  relationId: string;
  fromLabel: string;
  toLabel: string;
  process: string;
  carrier: string;
  pretreatment: string[];
  evidence: string;
  atFacility: string;
  risks: string[];
  sourceIds: string[];
}

export interface EvidenceRef {
  chunkId: string;
  sourceId: string;
  title: string;
  year?: number | null;
  page?: number | null;
  section?: string | null;
  url?: string | null;
  matchedBy: string;
}

export interface Logistics {
  distanceKm: number | null;
  distanceBasis: string | null;
  distanceStatus: string;
  roadDistanceKm: number | null;
  roadDistanceStatus: string;
  rail: { status: string; note: string };
  cost: Record<string, unknown>;
  emissions: Record<string, unknown>;
  note: string;
}

export interface Explanation {
  whyRecommended: string;
  propertiesEvaluated: string[];
  requirementsMet: string[];
  requirementsNotMet: string[];
  missing: string[];
  pretreatment: string[];
  sourcesUsed: string[];
  capacityKnown: boolean;
  capacity: string;
  advantage: string;
}

export interface CandidateFacility {
  id: string;
  name: string;
  operator?: string | null;
  provinceCode?: number | null;
  provinceName?: string | null;
  region?: string | null;
  sector?: string | null;
  location?: GeoPoint | null;
  locationNote?: string | null;
  operatingStatus?: string | null;
  acceptance: string;
  acceptanceLabel: string;
  acceptanceBasis?: string | null;
  capacity?: { value: number | null; unit: string } | null;
  capacityNote?: string | null;
  reliability?: { level: string; basis?: string } | null;
  sourceIds: string[];
  category: 'VERIFIED_FACILITY' | 'SIMULATED';
}

export interface Candidate {
  candidateId: string;
  kind: 'facility' | 'simulated_buyer';
  facility: CandidateFacility;
  route: { id: string; name: string; targetProcess: string; receivingProcess: string; targetSector: string; evidenceMethod: string };
  status: CandidateStatus;
  statusLabel: string;
  rank: number | null;
  technical: CompatibilityResult;
  hardConstraints: HardConstraint[];
  criteria: CriterionScore[];
  score: ScoreSummary | null;
  missingInformation: MissingInfo[];
  pretreatment: PretreatmentStep[];
  logistics: Logistics;
  evidence: EvidenceRef[];
  risks: string[];
  pathway: PathwayStep[];
  explanation: Explanation;
  flags: string[];
  dataReliability: string;
}

export interface Pathway {
  routeId: string;
  routeName: string;
  targetProcess: string;
  technicalVerdict: string;
  technicalLabel: string;
  viableNow: boolean;
  steps: PathwayStep[];
  conditions: { requirementId: string; label: string; status: string; critical: boolean; pretreatment?: string | null }[];
  blockers: string[];
  resolvableByPretreatment: { requirementId: string; label: string; pretreatment: string; reasoning: string }[];
  missingTests: string[];
  risks: string[];
  sourceIds: string[];
  graphPattern: 'open-chain' | 'returns-to-production';
  patternNote: string;
  realCandidates: number;
  simulatedOnly: boolean;
  caveat: string;
}

export interface MapLink {
  candidateId: string;
  facilityId: string;
  routeId: string;
  status: CandidateStatus;
  rank: number | null;
  fromPoint: GeoPoint | null;
  toPoint: { lat: number; lon: number } | null;
  fromProvinceCode: number | null;
  toProvinceCode: number | null;
  targetPrecision: 'site' | 'province_only' | 'same_site';
  schematic: boolean;
  label: string;
}

export interface OptimizationLink {
  linkId: string;
  sourceId: string;
  targetId: string;
  targetKind: string;
  materialId: string;
  routeId: string;
  technicalStatus: string;
  candidateStatus: string;
  maxSupply: number | null;
  maxSupplyUnit: string | null;
  maxDemand: number | null;
  distanceKm: number | null;
  distanceBasis: string | null;
  pretreatment: string[];
  conversionYield: number | null;
  cost: Record<string, unknown>;
  emissions: Record<string, unknown>;
  dataReliability: string;
}

export interface DiscoverResponse {
  matchId: string;
  generatedAt: string;
  engine: string;
  material: { id: MaterialId; name: string };
  passport: { label: string; origin: string; verification: string; measurementsUsed: number; measurementsIgnored: string[]; quantity: { value: number; unit: string } | null; flags: string[] };
  source: { facilityId: string | null; name: string; provinceCode: number | null; location: GeoPoint | null; note: string | null };
  weights: { used: Weights; default: Weights; note: string };
  candidates: Candidate[];
  excluded: Candidate[];
  simulated: Candidate[];
  pathways: Pathway[];
  evidence: { method: string; note: string };
  optimizationLinks: OptimizationLink[];
  mapLinks: MapLink[];
  rankingNotes: string[];
  limitations: string[];
  ai: { configured: boolean; mode: string; message: string | null; role: string };
  disclaimer: string;
}

export interface CompareResponse {
  matchId: string;
  candidates: Candidate[];
  criteria: {
    criterion: CriterionId;
    label: string;
    weight: number;
    values: { candidateId: string; assessed: boolean; score: number | null; points: number | null; basis: string }[];
    comparable: boolean;
    leader: string | null;
  }[];
  statuses: { candidateId: string; status: CandidateStatus; statusLabel: string; rank: number | null }[];
  pairwise: string[];
  warnings: string[];
  disclaimer: string;
}

export interface AIClaim {
  statement: string;
  quote: string;
  citations: { chunkId: string; sourceId: string; title: string; year?: number | null; page?: number | null; url?: string | null }[];
  reason?: string;
}

export interface ExplainResponse {
  matchId: string;
  candidateId: string;
  candidate: Candidate;
  deterministic: Explanation;
  contributions: { criterion: CriterionId; label: string; assessed: boolean; points: number | null; maxPoints: number; share: number | null; basis: string }[];
  pathways: Pathway[];
  alternatives: Pathway[];
  ai: {
    configured: boolean;
    mode: string;
    status: 'not_requested' | 'not_configured' | 'failed' | 'insufficient_evidence' | 'done';
    narrative: string | null;
    claims: AIClaim[];
    droppedClaims: AIClaim[];
    missingWhy: { key: string; why: string }[];
    alternativePathways: string[];
    limitations: string[];
    retrieval: { method: string; chunksRetrieved: number } | null;
    sources?: { chunkId: string; sourceId: string; title: string; year?: number | null; page?: number | null; url?: string | null }[];
    error?: { code: string; message: string };
    role: string;
  };
  disclaimer: string;
}

// ───────────────────────────── Passport → engine input ─────────────────────────────

const PROVENANCE_OK = new Set(['VERIFIED_FACILITY', 'LITERATURE_REFERENCE', 'EXPERIMENTAL_SAMPLE', 'USER_PROVIDED', 'AI_EXTRACTED', 'CALCULATED', 'SIMULATED', 'ASSUMED', 'UNKNOWN']);

export interface MatchOptionsIn {
  weights?: Weights;
  ruleset?: 'reference' | 'demo';
  buyerSpec?: Record<string, number>;
  includeSimulated?: boolean;
}

export function passportToMatchInput(p: MaterialPassport) {
  const literature = SAMPLES.some((s) => s.id === p.sample.id);
  const q = p.quantity;
  const quantity =
    q.value != null && q.value > 0 && (q.unit === 't/ay' || q.unit === 't/yıl')
      ? { value: q.value, unit: q.unit, provenance: PROVENANCE_OK.has(q.provenance.category) ? q.provenance.category : 'USER_PROVIDED' }
      : null;
  if (p.ai) {
    return {
      materialId: p.sample.materialId,
      label: p.sample.label.slice(0, 200),
      passportId: p.ai.passport_id.slice(0, 80),
      origin: 'ai' as const,
      aiPassport: p.ai,
      quantity,
    };
  }
  return {
    materialId: p.sample.materialId,
    label: p.sample.label.slice(0, 200),
    passportId: p.id.slice(0, 80),
    origin: p.isDemo ? ('demo' as const) : literature ? ('literature-sample' as const) : ('manual' as const),
    sampleId: literature ? p.sample.id : undefined,
    verification: literature || p.isDemo ? ('not_applicable' as const) : ('user_verified' as const),
    measurements: p.measurements
      .filter((m) => ['number', 'string', 'boolean'].includes(typeof m.value))
      .map((m) => ({
        key: m.key,
        value: m.value,
        unit: m.unit ?? '',
        method: m.method?.slice(0, 200),
        basis: m.basis ?? 'NOT_STATED',
        qualifier: m.qualifier,
        provenance: PROVENANCE_OK.has(m.provenance.category) ? m.provenance.category : 'USER_PROVIDED',
      })),
    quantity,
  };
}

function body(p: MaterialPassport, opts: MatchOptionsIn, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    passport: passportToMatchInput(p),
    options: {
      weights: opts.weights ?? DEFAULT_WEIGHTS,
      ruleset: opts.ruleset ?? 'reference',
      buyerSpec: opts.buyerSpec ?? {},
      includeSimulated: opts.includeSimulated ?? true,
    },
    ...extra,
  });
}

async function post<T>(path: string, payload: string, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal: ctrl.signal });
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw new ApiError(res.status, `Eşleştirme motoruna ulaşılamadı (HTTP ${res.status}).`);
    const j = await res.json();
    if (!res.ok) throw new ApiError(res.status, j?.error?.message ?? `HTTP ${res.status}`);
    return j as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, (e as Error)?.name === 'AbortError' ? 'Eşleştirme motoru zamanında yanıt vermedi.' : 'Eşleştirme motoruna (API) erişilemedi.');
  } finally {
    clearTimeout(timer);
  }
}

export const matchApi = {
  discover: (p: MaterialPassport, opts: MatchOptionsIn) => post<DiscoverResponse>('/matches/discover', body(p, opts), 20000),
  compare: (p: MaterialPassport, opts: MatchOptionsIn, candidateIds: string[]) =>
    post<CompareResponse>('/matches/compare', body(p, opts, { candidateIds }), 20000),
  explain: (p: MaterialPassport, opts: MatchOptionsIn, candidateId: string, useAI = true) =>
    post<ExplainResponse>('/matches/explain', body(p, opts, { candidateId, useAI }), 90000),
};

export const fmtKm = (km: number | null | undefined) => (km == null ? '—' : `${km.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} km`);
export const fmtPts = (v: number | null | undefined, d = 1) => (v == null ? '—' : v.toLocaleString('tr-TR', { maximumFractionDigits: d, minimumFractionDigits: d }));
