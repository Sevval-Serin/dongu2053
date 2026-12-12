import type { AIPassport } from '../services/passportAI';

/**
 * DÖNGÜ2053 — central domain model.
 * Every value that can be shown to a user carries a DataProvenance so that verified facility data,
 * literature, samples, user input, AI extraction, calculations, simulations and assumptions never mix silently.
 */

// ───────────────────────────── Provenance ─────────────────────────────

export type DataCategory =
  | 'VERIFIED_FACILITY' // Doğrulanmış tesis bilgisi (birincil / resmi kaynak)
  | 'LITERATURE_REFERENCE' // Literatür referans verisi
  | 'EXPERIMENTAL_SAMPLE' // Gerçek deneysel numune
  | 'USER_PROVIDED' // Kullanıcı tarafından sağlanan
  | 'AI_EXTRACTED' // AI tarafından çıkarılan (Faz 03)
  | 'CALCULATED' // Hesaplanan
  | 'SIMULATED' // Simülasyon
  | 'ASSUMED' // Varsayım
  | 'UNKNOWN'; // Bilinmeyen

export interface SourceClaim {
  id: string;
  claim: string;
  /** Page / table / section inside the source. */
  locator: string;
}

export interface DataSource {
  id: string;
  title: string;
  authors: string[];
  publisher: string;
  published: string | null;
  year: number | null;
  kind: string;
  doi?: string;
  url?: string;
  license?: string;
  /** READ = text read; PARTIAL = some sections; IDENTIFIED = located, not read; NOT_ACCESSIBLE = automated access failed. */
  accessStatus: 'READ' | 'PARTIAL' | 'IDENTIFIED' | 'NOT_ACCESSIBLE';
  note?: string;
  claims: SourceClaim[];
}

export interface DataProvenance {
  category: DataCategory;
  sourceIds: string[];
  /** Page / table inside the cited source. */
  locator?: string;
  note?: string;
  /** For calculated values: the categories of every input that fed the calculation. */
  derivedFrom?: DataCategory[];
}

/** A value that may be unknown. `value: null` is rendered as "Bilinmiyor", never as zero. */
export interface Quantified {
  value: number | null;
  unit: string;
  provenance: DataProvenance;
}

// ───────────────────────────── Geography ─────────────────────────────

export type RegionId =
  | 'marmara'
  | 'ege'
  | 'akdeniz'
  | 'ic-anadolu'
  | 'karadeniz'
  | 'dogu-anadolu'
  | 'guneydogu-anadolu';

export interface Province {
  /** Licence-plate code 1..81 — unique key everywhere. */
  code: number;
  name: string;
  region: RegionId;
}

// ───────────────────────────── Materials ─────────────────────────────

export type MaterialId = 'bfs' | 'sms' | 'mill-scale';

export type FieldKind = 'number' | 'enum' | 'boolean';

export interface MeasurementFieldDef {
  key: string;
  label: string;
  unit: string;
  kind: FieldKind;
  group: 'kimyasal' | 'fiziksel' | 'proses';
  options?: string[];
  hint?: string;
  /** Chemical results must state dry / as-received basis. */
  basisRequired?: boolean;
}

export interface MaterialType {
  id: MaterialId;
  name: string;
  nameEn: string;
  /** Producing process kind. */
  origin: ProcessKind;
  color: string;
  summary: string;
  fields: MeasurementFieldDef[];
  routeIds: string[];
}

export type Basis = 'DRY' | 'AS_RECEIVED' | 'NOT_STATED';

export interface MaterialMeasurement {
  key: string;
  value: number | string | boolean;
  unit: string;
  method?: string;
  sampleId: string;
  basis?: Basis;
  /** Table / page of the source the value was read from. */
  locator?: string;
  /** Censored result, e.g. "<0.01". */
  qualifier?: '<' | '>';
  note?: string;
  provenance: DataProvenance;
}

export interface MaterialSample {
  id: string;
  materialId: MaterialId;
  label: string;
  facilityId?: string;
  sampledAt?: string;
  provenance: DataProvenance;
}

export interface Attachment {
  name: string;
  mime: string;
  size: number;
  /** Object URL for local preview only — never uploaded in Phase 01. */
  previewUrl?: string;
  extraction: 'not-run' | 'unavailable' | 'done';
}

/** A real experimental sample from a peer-reviewed source (knowledge/samples.json). Never a KARDEMİR sample. */
export interface LiteratureSample {
  id: string;
  materialId: MaterialId;
  label: string;
  sampleCode: string | null;
  origin: { plant: string | null; region: string | null; country: string | null; process: string | null };
  sampledAt: string | null;
  sourceId: string;
  isKardemir: false;
  provenance: 'EXPERIMENTAL_SAMPLE';
  verification: 'CHECKED_AGAINST_SOURCE_TEXT' | 'AUTO_TRANSCRIBED';
  expertReviewed: boolean;
  notes: string;
  derivedFromSampleId?: string;
  measurements: {
    key: string;
    value: number | string | boolean;
    unit: string;
    method: string | null;
    basis: Basis;
    locator: string | null;
    qualifier?: '<' | '>';
    provenance?: DataCategory;
    derivedFrom?: string[];
    note?: string;
  }[];
}

export interface LiteratureRange {
  id: string;
  materialId: MaterialId;
  key: string;
  min: number | null;
  max: number | null;
  mean: number | null;
  unit: string;
  context: string;
  sourceId: string;
  locator: string;
}

export interface MaterialPassport {
  id: string;
  isDemo: boolean;
  sample: MaterialSample;
  quantity: Quantified;
  measurements: MaterialMeasurement[];
  attachments: Attachment[];
  createdAt: string;
  /** Phase 03: the full Material Passport AI record (extraction, verification, citations) when created by AI analysis. */
  ai?: AIPassport;
}

// ───────────────────────────── Industry ─────────────────────────────

export type ProcessKind =
  | 'blast-furnace'
  | 'steelmaking-bof'
  | 'steelmaking-eaf'
  | 'rolling-mill'
  | 'sinter'
  | 'coke'
  | 'slag-granulation'
  | 'slag-grinding'
  | 'slag-processing'
  | 'metal-recovery'
  | 'scale-pretreatment'
  | 'cement'
  | 'aggregate'
  | 'road';

export interface ProductionProcess {
  kind: ProcessKind;
  name: string;
  method: string;
}

export type SectorId = 'demir-celik' | 'cimento-beton' | 'yol-altyapi' | 'geri-kazanim';

export interface IndustrialFacility {
  id: string;
  name: string;
  operator: string;
  provinceCode: number;
  district?: string;
  processes: { kind: ProcessKind; provenance: DataProvenance }[];
  provenance: DataProvenance;
  facts: { label: string; value: string; provenance: DataProvenance }[];
  quantities: FacilityQuantity[];
}

export interface FacilityQuantity {
  id: string;
  label: string;
  value: number;
  unit: string;
  year: number;
  sourceId: string;
  locator: string;
  category: DataCategory;
  note?: string;
}

export type MaterialRoleKind = 'producer' | 'potential-user' | 'producer-and-user' | 'no-data';

export interface MaterialRole {
  role: MaterialRoleKind;
  basis: string;
  provenance: DataProvenance;
}

export interface CityIndustrialProfile {
  provinceCode: number;
  mode: 'pilot' | 'discovery';
  identity?: string;
  sectors: SectorId[];
  facilityIds: string[];
  materialRoles: Partial<Record<MaterialId, MaterialRole>>;
  provenance: DataProvenance;
  scenes?: Record<string, { label: string; note: string }>;
}

// ───────────────────────────── Technical rules & matching ─────────────────────────────

export type Operator = '>=' | '<=' | '>' | '<' | '=' | 'present';

export type RequirementKind = 'PROCESS' | 'PRESENCE' | 'THRESHOLD' | 'GUIDANCE' | 'LEGAL' | 'SAFETY';
export type RequirementVerification =
  | 'VERIFIED_FROM_SOURCE'
  | 'SCOPE_FROM_TITLE'
  | 'LITERATURE_GUIDANCE'
  | 'NOT_ACCESSIBLE'
  | 'BUYER_SPEC_REQUIRED'
  | 'METHODOLOGY';

export interface TechnicalRequirement {
  id: string;
  materialId: MaterialId;
  routeId: string;
  targetProcess: string;
  /** Measurement key, or a derived key computed by the engine (e.g. `basicity`). */
  property: string;
  label: string;
  kind: RequirementKind;
  operator: Operator;
  /** null = acceptance threshold unknown / not verified → the engine does not decide. */
  value: number | string | boolean | null;
  unit: string;
  /** Critical: missing → "Yetersiz bilgi", failing → "Uygun değil". */
  critical: boolean;
  /** Threshold comes from a buyer specification entered by the user. */
  configurable?: boolean;
  /** The rule only applies to values measured with this method (e.g. "D4792"). */
  methodScope?: string;
  pretreatment?: string;
  sourceRef: { sourceId: string; locator?: string } | null;
  standardVersion: string | null;
  verification: RequirementVerification;
  note?: string;
}

export interface TransformationPath {
  id: string;
  materialId: MaterialId;
  name: string;
  targetSector: SectorId;
  targetProcess: ProcessKind;
  /** Ordered process kinds the material passes through. */
  steps: ProcessKind[];
  pretreatment: string[];
  standardRefs: string[];
}

export type Verdict = 'suitable' | 'conditional' | 'unsuitable' | 'insufficient';

export type CriterionStatus = 'pass' | 'fail' | 'missing' | 'unverified';
export type ThresholdOrigin = 'RULESET' | 'DEMO_ASSUMPTION' | 'BUYER_SPEC' | 'LITERATURE_GUIDANCE';

export interface CriterionResult {
  requirementId: string;
  label: string;
  kind: RequirementKind;
  status: CriterionStatus;
  critical: boolean;
  property: string;
  operator: Operator;
  observed?: number | string | boolean | null;
  threshold?: number | string | boolean | null;
  thresholdOrigin?: ThresholdOrigin | null;
  unit: string;
  pretreatment?: string | null;
  /** Human-readable reason for this status (Turkish). */
  reasoning: string;
  ruleSource: { sourceId: string | null; locator: string | null; verification: RequirementVerification; standardVersion: string | null };
}

export interface ResultDependency {
  kind: 'measurement' | 'requirement';
  ref: string;
  category: DataCategory;
  sourceIds: string[];
}

export interface CompatibilityResult {
  materialId: MaterialId;
  routeId: string;
  routeName: string;
  verdict: Verdict;
  verdictLabel: string;
  summary: string;
  criteria: CriterionResult[];
  missingCritical: string[];
  unverifiedThresholds: string[];
  requiredPretreatment: string[];
  rulesetId: string;
  provenance: DataProvenance;
  dependencies: ResultDependency[];
}

export interface ResourceSupply {
  id: string;
  passportId: string;
  materialId: MaterialId;
  tonnes: Quantified;
}

export interface ResourceDemand {
  id: string;
  buyer: string;
  routeId: string;
  location: string;
  capacityTonnes: Quantified;
  distanceKm: Quantified;
  isExternal: boolean;
  provenance: DataProvenance;
}

export interface ResourceMatch {
  demandId: string;
  compatibility: CompatibilityResult;
  /** Ranking score among *technically admissible* demands only. */
  rankScore: number | null;
  /** Placeholder for a future AI similarity score. Never overrides a rule failure. */
  aiSimilarity?: number;
  admissible: boolean;
}

// ───────────────────────────── Flows & graph ─────────────────────────────

export type NodeEvidence = 'verified' | 'representative' | 'external-potential';
export type SceneZone = 'plant' | 'processing' | 'regional';
export type RelationEvidence = 'ESTABLISHED' | 'CONDITIONAL' | 'NOT_RECOMMENDED' | 'UNVERIFIED';

export type EdgeKind = 'mainline' | 'byproduct' | 'treatment' | 'supply' | 'return';

export interface NetworkNode {
  id: string;
  label: string;
  short: string;
  kind: ProcessKind;
  evidence: NodeEvidence;
  zone: SceneZone;
  facilityId?: string;
  /** Scene layout (x, z) in metres of the stylised model. */
  position: [number, number];
  method: string;
  outputs: string[];
  needs: string[];
  provenance: DataProvenance;
}

export interface NetworkEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  carrier: string;
  /** Materials whose lineage this edge carries (empty for mainline production flows). */
  materials: MaterialId[];
  routeIds: string[];
  provenance: DataProvenance;
  /** Knowledge-graph relation fields (knowledge/graph.json). */
  input: string;
  output: string;
  process: string;
  pretreatment: string[];
  requirementIds: string[];
  risks: string[];
  legal: string[];
  yield: { value: number | null; unit: string; note?: string; context?: string } | null;
  relationEvidence: RelationEvidence;
  atFacility: 'VERIFIED_EXISTING' | 'NOT_VERIFIED' | 'PROPOSED';
  sources: { sourceId: string; locator?: string }[];
}

export interface ResourceNetwork {
  nodes: NetworkNode[];
  edges: NetworkEdge[];
}

export type FlowPattern = 'direct' | 'multi-stage' | 'closed-loop';

export interface ResourceFlow {
  id: string;
  materialId: MaterialId;
  pattern: FlowPattern;
  nodeIds: string[];
  edgeIds: string[];
  routeId?: string;
}

export interface CircularLoop {
  nodeIds: string[];
}

// ───────────────────────────── Optimisation & impact ─────────────────────────────

export interface EconomicAssumptions {
  /** Per-demand value of the material delivered (TL/t). */
  valuePerTonne: Record<string, number>;
  pretreatmentCostPerTonne: Record<string, number>;
  transportCostPerTonneKm: number;
  provenance: DataProvenance;
}

export interface Allocation {
  demandId: string;
  tonnes: number;
  netValuePerTonne: number;
  transportCost: number;
  pretreatmentCost: number;
  grossValue: number;
}

export interface OptimizationScenario {
  supplyTonnes: number;
  allocations: Allocation[];
  unallocatedTonnes: number;
  excluded: { demandId: string; reason: string }[];
  provenance: DataProvenance;
}

export interface EmissionFactors {
  /** kg CO2e avoided per tonne for each route (substitution). null = unknown. */
  avoidedPerTonne: Record<string, number | null>;
  transportPerTonneKm: number | null;
  pretreatmentPerTonne: Record<string, number | null>;
  provenance: DataProvenance;
}

export interface EnvironmentalImpact {
  netCo2eTonnes: Quantified;
  avoidedCo2eTonnes: Quantified;
  transportCo2eTonnes: Quantified;
  pretreatmentCo2eTonnes: Quantified;
  primarySubstitutionTonnes: Quantified;
  disposalReductionTonnes: Quantified;
}

export interface EconomicImpact {
  netContribution: Quantified;
  logisticsCost: Quantified;
  processingCost: Quantified;
}
