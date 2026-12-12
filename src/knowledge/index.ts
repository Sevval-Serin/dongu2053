/**
 * Bundled knowledge base — the SAME JSON files the FastAPI backend serves (knowledge/*.json).
 * The frontend uses these directly when the API cannot be reached (offline mode) and as the typed shape of what the
 * API returns, so the UI never depends on two diverging copies of the data.
 */
import type {
  CityIndustrialProfile,
  DataSource,
  IndustrialFacility,
  LiteratureRange,
  LiteratureSample,
  MaterialId,
  MaterialType,
  NetworkEdge,
  NetworkNode,
  ResourceNetwork,
  TechnicalRequirement,
  TransformationPath,
} from '../domain/models';
import sourcesJson from '../../knowledge/sources.json';
import materialsJson from '../../knowledge/materials.json';
import samplesJson from '../../knowledge/samples.json';
import rangesJson from '../../knowledge/literature-ranges.json';
import requirementsJson from '../../knowledge/requirements.json';
import processesJson from '../../knowledge/processes.json';
import facilitiesJson from '../../knowledge/facilities.json';
import citiesJson from '../../knowledge/cities.json';
import graphJson from '../../knowledge/graph.json';
import demoJson from '../../knowledge/demo/demo.json';

// ── Raw graph types (as stored) ──
export interface GraphNodeJson extends Omit<NetworkNode, 'position'> {
  position: number[];
}
export interface GraphEdgeJson {
  id: string;
  from: string;
  to: string;
  kind: NetworkEdge['kind'];
  carrier: string;
  input: string;
  output: string;
  process: string;
  materials: MaterialId[];
  routeIds: string[];
  pretreatment: string[];
  requirementIds: string[];
  risks: string[];
  legal: string[];
  yield: NetworkEdge['yield'];
  evidence: NetworkEdge['relationEvidence'];
  atFacility: NetworkEdge['atFacility'];
  scene?: boolean;
  sources: { sourceId: string; locator?: string }[];
}
export interface KnowledgeGraphJson {
  graphId?: string;
  id?: string;
  description: string;
  zones: { id: string; label: string; note: string }[];
  materialStates: { id: string; label: string; materialId?: MaterialId }[];
  nodes: GraphNodeJson[];
  edges: GraphEdgeJson[];
}
export interface ProcessDef {
  kind: string;
  name: string;
  description: string;
  inputs: string[];
  outputs: string[];
  byproducts: string[];
  sourceIds: string[];
}

export const SOURCES = sourcesJson.sources as unknown as DataSource[];
export const SOURCE_BY_ID: ReadonlyMap<string, DataSource> = new Map(SOURCES.map((s) => [s.id, s]));

export const MATERIALS = materialsJson.materials as unknown as MaterialType[];
export const MATERIAL_BY_ID = Object.fromEntries(MATERIALS.map((m) => [m.id, m])) as Record<MaterialId, MaterialType>;
export const ROUTES = materialsJson.routes as unknown as TransformationPath[];
export const ROUTE_BY_ID: ReadonlyMap<string, TransformationPath> = new Map(ROUTES.map((r) => [r.id, r]));
export const SECTOR_LABEL: Record<string, string> = materialsJson.sectorLabels;

export const SAMPLES = samplesJson.samples as unknown as LiteratureSample[];
export const LITERATURE_RANGES = rangesJson.ranges as unknown as LiteratureRange[];

export const RULESET = { id: requirementsJson.id, label: requirementsJson.label, description: requirementsJson.description };
export const REQUIREMENTS = requirementsJson.requirements as unknown as TechnicalRequirement[];
export const REQUIREMENT_BY_ID: ReadonlyMap<string, TechnicalRequirement> = new Map(REQUIREMENTS.map((r) => [r.id, r]));
export const BUYER_SPEC_TEMPLATES = requirementsJson.buyerSpecTemplates as { id: string; routeId: string; label: string; requirementIds: string[]; note: string }[];
export const VERIFICATION_LABEL = requirementsJson.verificationValues as Record<TechnicalRequirement['verification'], string>;

export const PROCESSES = processesJson.processes as ProcessDef[];

export const FACILITIES = facilitiesJson.facilities as unknown as IndustrialFacility[];
export const FACILITY_BY_ID: ReadonlyMap<string, IndustrialFacility> = new Map(FACILITIES.map((f) => [f.id, f]));
export const REGIONAL_CANDIDATES = facilitiesJson.regionalCandidates;

export const PROFILES = citiesJson.profiles as unknown as CityIndustrialProfile[];
export const PROFILE_BY_CODE: ReadonlyMap<number, CityIndustrialProfile> = new Map(PROFILES.map((p) => [p.provinceCode, p]));
export const PENDING_USER_SECTORS: Record<string, string> = citiesJson.pendingUserSectors;

export const BUNDLED_GRAPH = graphJson as unknown as KnowledgeGraphJson;

export const DEMO = demoJson;

/** Convert a knowledge graph (bundled or fetched from /api/v1/knowledge-graph) into the scene network. */
export function graphToNetwork(g: KnowledgeGraphJson): ResourceNetwork {
  const nodes: NetworkNode[] = g.nodes.map((n) => ({ ...n, position: [n.position[0], n.position[1]] as [number, number] }));
  const edges: NetworkEdge[] = g.edges
    .filter((e) => e.scene !== false)
    .map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      kind: e.kind,
      carrier: e.carrier,
      materials: e.materials,
      routeIds: e.routeIds,
      input: e.input,
      output: e.output,
      process: e.process,
      pretreatment: e.pretreatment,
      requirementIds: e.requirementIds,
      risks: e.risks,
      legal: e.legal,
      yield: e.yield,
      relationEvidence: e.evidence,
      atFacility: e.atFacility,
      sources: e.sources,
      provenance: {
        category: e.kind === 'mainline' ? 'VERIFIED_FACILITY' : 'LITERATURE_REFERENCE',
        sourceIds: [...new Set(e.sources.map((s) => s.sourceId))],
        locator: e.sources.map((s) => s.locator).filter(Boolean).join(' · ') || undefined,
      },
    }));
  return { nodes, edges };
}

export const BUNDLED_NETWORK = graphToNetwork(BUNDLED_GRAPH);
