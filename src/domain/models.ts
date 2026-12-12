/**
 * DÖNGÜ2053 — central domain model.
 * Every value that can be shown to a user carries a DataProvenance so that verified facility data,
 * literature, samples, user input, AI extraction, calculations, simulations and assumptions never mix silently.
 */

// ───────────────────────────── Provenance ─────────────────────────────

export type DataCategory =
  | 'verified-facility' // Doğrulanmış tesis bilgisi (birincil / resmi kaynak)
  | 'secondary-source' // İkincil kaynak (sektör haberi vb.) — birincil doğrulama bekliyor
  | 'literature' // Literatür referans verisi
  | 'experimental-sample' // Gerçek deneysel numune
  | 'user-provided' // Kullanıcı tarafından sağlanan
  | 'ai-extracted' // AI tarafından çıkarılan (Faz 2)
  | 'calculated' // Hesaplanan
  | 'simulation' // Simülasyon
  | 'assumption' // Varsayım
  | 'unknown'; // Bilinmeyen

export interface DataSource {
  id: string;
  title: string;
  publisher: string;
  url?: string;
  kind: 'company' | 'registry' | 'news' | 'standard' | 'dataset' | 'institution';
  accessed?: string; // ISO date
  note?: string;
}

export interface DataProvenance {
  category: DataCategory;
  sourceIds: string[];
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

export interface MaterialMeasurement {
  key: string;
  value: number | string | boolean;
  unit: string;
  method?: string;
  sampleId: string;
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

export interface MaterialPassport {
  id: string;
  isDemo: boolean;
  sample: MaterialSample;
  quantity: Quantified;
  measurements: MaterialMeasurement[];
  attachments: Attachment[];
  createdAt: string;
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
}

// ───────────────────────────── Technical rules & matching ─────────────────────────────

export type Operator = '>=' | '<=' | '>' | '<' | '=' | 'present';

export interface TechnicalRequirement {
  id: string;
  routeId: string;
  label: string;
  /** Measurement key, or a derived key computed by the engine (e.g. `basicity`). */
  field: string;
  operator: Operator;
  value?: number | string | boolean;
  unit?: string;
  /** Critical: missing → "Yetersiz bilgi", failing → "Uygun değil". */
  critical: boolean;
  /** If a non-critical criterion fails, this pre-treatment can make the material acceptable. */
  pretreatment?: string;
  provenance: DataProvenance;
}

export interface TransformationPath {
  id: string;
  materialId: MaterialId;
  name: string;
  targetSector: SectorId;
  /** Ordered process kinds the material passes through. */
  steps: ProcessKind[];
  pretreatment: string[];
  standardFamily: string[];
}

export type Verdict = 'suitable' | 'conditional' | 'unsuitable' | 'insufficient';

export interface CriterionResult {
  requirementId: string;
  label: string;
  status: 'pass' | 'fail' | 'missing';
  observed?: number | string | boolean;
  critical: boolean;
  pretreatment?: string;
}

export interface CompatibilityResult {
  routeId: string;
  verdict: Verdict;
  criteria: CriterionResult[];
  missingCritical: string[];
  requiredPretreatment: string[];
  provenance: DataProvenance;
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

export type NodeEvidence = 'verified' | 'secondary' | 'representative' | 'external-potential';

export type EdgeKind = 'mainline' | 'byproduct' | 'treatment' | 'supply' | 'return';

export interface NetworkNode {
  id: string;
  label: string;
  short: string;
  kind: ProcessKind;
  evidence: NodeEvidence;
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
