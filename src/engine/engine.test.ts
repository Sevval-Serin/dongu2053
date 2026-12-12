import { describe, expect, it } from 'vitest';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import topo from '../data/geo/turkey-provinces.topo.json';
import { PROVINCES, PROVINCE_BY_CODE, searchProvinces } from '../data/provinces';
import { DEMO_DEMANDS, DEMO_ECONOMICS, DEMO_PASSPORTS, UNKNOWN_EMISSIONS } from '../data/demo';
import { MATERIALS, ROUTE_BY_ID } from '../data/materials';
import { REQUIREMENTS } from '../data/requirements';
import { SAMPLES } from '../knowledge';
import { sampleToPassport } from '../knowledge/samples';
import vectors from '../../knowledge/test-vectors/compatibility.json';
import { KARABUK_NETWORK } from '../data/karabuk-network';
import { FACILITIES, PROFILES } from '../data/facilities';
import { SOURCE_BY_ID } from '../data/sources';
import { evaluateMeasurements, evaluateRoute, missingCriticalFields } from './compatibility';
import { matchPassport } from './matching';
import { discoverFlows, findCycles } from './graph';
import { optimizeAllocation } from './optimization';
import { computeImpact } from './impact';
import { deriveProvenance, isSimulated, prov } from '../domain/provenance';
import type { DataCategory, MaterialMeasurement, MaterialPassport, NetworkEdge, ResourceNetwork } from '../domain/models';

describe('geography', () => {
  const t = topo as unknown as Topology<{ provinces: GeometryCollection<{ code: number }> }>;
  const fc = feature(t, t.objects.provinces);

  it('has exactly 81 provinces with unique plate codes 1..81', () => {
    const codes = fc.features.map((f) => f.properties!.code);
    expect(codes).toHaveLength(81);
    expect(new Set(codes).size).toBe(81);
    expect(Math.min(...codes)).toBe(1);
    expect(Math.max(...codes)).toBe(81);
  });

  it('every geometry maps to a named province and vice versa', () => {
    expect(PROVINCES).toHaveLength(81);
    for (const f of fc.features) expect(PROVINCE_BY_CODE.get(f.properties!.code)).toBeDefined();
  });

  it('Turkish-aware search', () => {
    expect(searchProvinces('karabuk')[0].code).toBe(78);
    expect(searchProvinces('78')[0].name).toBe('Karabük');
    expect(searchProvinces('istanbul')[0].code).toBe(34);
    expect(searchProvinces('IĞDIR')[0].code).toBe(76);
    expect(searchProvinces('')).toEqual([]);
  });
});

describe('data integrity', () => {
  it('every cited source id exists', () => {
    const ids = [
      ...FACILITIES.flatMap((f) => [...f.provenance.sourceIds, ...f.processes.flatMap((p) => p.provenance.sourceIds), ...f.facts.flatMap((x) => x.provenance.sourceIds)]),
      ...PROFILES.flatMap((p) => [...p.provenance.sourceIds, ...Object.values(p.materialRoles).flatMap((r) => r!.provenance.sourceIds)]),
      ...KARABUK_NETWORK.nodes.flatMap((n) => n.provenance.sourceIds),
    ];
    for (const id of ids) expect(SOURCE_BY_ID.has(id), id).toBe(true);
  });

  it('no real facility carries a simulated or unknown provenance as verified', () => {
    for (const f of FACILITIES) expect(f.provenance.category).toBe('VERIFIED_FACILITY');
  });

  it('no numeric threshold is taken from a standard whose full text was not accessed', () => {
    for (const r of REQUIREMENTS) {
      const src = r.sourceRef ? SOURCE_BY_ID.get(r.sourceRef.sourceId) : undefined;
      if ((r.kind === 'THRESHOLD' || r.kind === 'GUIDANCE') && src?.kind === 'standard') expect(r.value, r.id).toBeNull();
      if (r.verification === 'NOT_ACCESSIBLE' || r.verification === 'BUYER_SPEC_REQUIRED') expect(r.value, r.id).toBeNull();
    }
  });

  it('literature samples are never KARDEMİR samples and always cite a read source with a table locator', () => {
    for (const s of SAMPLES) {
      expect(s.isKardemir).toBe(false);
      const src = SOURCE_BY_ID.get(s.sourceId)!;
      expect(['READ', 'PARTIAL']).toContain(src.accessStatus);
      for (const m of s.measurements) expect(m.locator, `${s.id}.${m.key}`).toBeTruthy();
    }
  });

  it('every route referenced by materials and rules exists', () => {
    for (const m of MATERIALS) for (const r of m.routeIds) expect(ROUTE_BY_ID.has(r)).toBe(true);
    for (const r of REQUIREMENTS) expect(ROUTE_BY_ID.has(r.routeId)).toBe(true);
  });

  it('demo passports are flagged as demo and simulation', () => {
    for (const p of Object.values(DEMO_PASSPORTS)) {
      expect(p.isDemo).toBe(true);
      for (const m of p.measurements) expect(m.provenance.category).toBe('SIMULATED');
    }
  });
});

const DEMO = { ruleset: 'demo' as const };

describe('compatibility engine', () => {
  it('BFS demo → cement is conditional (drying), aggregate unsuitable (granulated, not air-cooled)', () => {
    const c = evaluateRoute(DEMO_PASSPORTS.bfs, 'bfs-cement', DEMO);
    expect(c.verdict).toBe('conditional');
    expect(c.requiredPretreatment).toEqual(['Kurutma']);
    expect(evaluateRoute(DEMO_PASSPORTS.bfs, 'bfs-aggregate', DEMO).verdict).toBe('unsuitable');
  });

  it('reference rules never decide on an unverified threshold', () => {
    const c = evaluateRoute(DEMO_PASSPORTS.bfs, 'bfs-cement');
    expect(c.criteria.find((x) => x.requirementId === 'r-bfs-c-glass')!.status).toBe('unverified');
    expect(c.verdict).toBe('conditional');
    expect(c.unverifiedThresholds.length).toBeGreaterThan(0);
  });

  it('missing critical measurement never yields a definite verdict', () => {
    const r = evaluateRoute(DEMO_PASSPORTS.sms, 'sms-road-aggregate', DEMO);
    expect(r.verdict).toBe('insufficient');
    expect(r.missingCritical).toEqual(expect.arrayContaining(['Hacim genleşmesi deneyi yapılmış olmalı', 'Sızma testi raporu mevcut olmalı']));
  });

  it('every criterion carries a reasoning and a rule source', () => {
    for (const c of evaluateRoute(DEMO_PASSPORTS['mill-scale'], 'ms-sinter').criteria) {
      expect(c.reasoning.length).toBeGreaterThan(5);
      expect(c.ruleSource.verification).toBeTruthy();
    }
  });

  it('computes basicity from CaO, MgO, SiO2 and fails it when low', () => {
    const p: MaterialPassport = structuredClone(DEMO_PASSPORTS.bfs);
    p.measurements = p.measurements.map((m) => (m.key === 'CaO' ? { ...m, value: 20 } : m));
    const r = evaluateRoute(p, 'bfs-cement', DEMO);
    expect(r.criteria.find((c) => c.requirementId === 'r-bfs-c-basic')!.status).toBe('fail');
    expect(r.verdict).toBe('unsuitable');
  });

  it('empty passport → insufficient everywhere', () => {
    const p: MaterialPassport = { ...structuredClone(DEMO_PASSPORTS['mill-scale']), measurements: [] };
    expect(evaluateRoute(p, 'ms-sinter').verdict).toBe('insufficient');
    expect(missingCriticalFields(p, ['ms-sinter']).length).toBeGreaterThan(0);
  });

  it('result provenance is simulation when inputs are simulated', () => {
    expect(isSimulated(evaluateRoute(DEMO_PASSPORTS.bfs, 'bfs-cement').provenance)).toBe(true);
  });
});

describe('shared test vectors (same file as backend/tests)', () => {
  type V = (typeof vectors.cases)[number] & { sampleId?: string; buyerSpec: Record<string, number> };
  for (const v of vectors.cases as V[]) {
    it(v.name, () => {
      const base: MaterialMeasurement[] = v.sampleId ? sampleToPassport(SAMPLES.find((s) => s.id === v.sampleId)!).measurements : [];
      const byKey = new Map(base.map((m) => [m.key, m]));
      for (const m of v.measurements as { key: string; value: number | string | boolean; method?: string; provenance?: DataCategory }[]) {
        byKey.set(m.key, { key: m.key, value: m.value, unit: '', method: m.method, sampleId: 'v', provenance: prov(m.provenance ?? 'USER_PROVIDED') });
      }
      const r = evaluateMeasurements(v.routeId, [...byKey.values()], { ruleset: v.ruleset as 'reference' | 'demo', buyerSpec: v.buyerSpec });
      const exp = v.expect as { verdict: string; statuses?: Record<string, string>; requiredPretreatment?: string[]; provenanceCategory?: string };
      expect(r.verdict, r.summary).toBe(exp.verdict);
      for (const [id, st] of Object.entries(exp.statuses ?? {})) expect(r.criteria.find((c) => c.requirementId === id)!.status, id).toBe(st);
      if (exp.requiredPretreatment) expect(r.requiredPretreatment).toEqual(exp.requiredPretreatment);
      if (exp.provenanceCategory) expect(r.provenance.category).toBe(exp.provenanceCategory);
    });
  }
});

describe('smart match', () => {
  it('a high AI similarity score cannot admit a technically unsuitable demand', () => {
    const matches = matchPassport(DEMO_PASSPORTS.bfs, DEMO_DEMANDS, { 'd-agg-1': 0.99 });
    const agg = matches.find((m) => m.demandId === 'd-agg-1')!;
    expect(agg.compatibility.verdict).toBe('unsuitable');
    expect(agg.admissible).toBe(false);
    expect(agg.rankScore).toBeNull();
  });

  it('only matches demands of the passport material', () => {
    const matches = matchPassport(DEMO_PASSPORTS['mill-scale'], DEMO_DEMANDS);
    expect(matches.map((m) => m.demandId).sort()).toEqual(['d-sin-1', 'd-sin-2']);
  });
});

describe('loop discovery (graph)', () => {
  it('BFS chains are open multi-stage chains — reaching cement is NOT a closed loop', () => {
    const flows = discoverFlows(KARABUK_NETWORK, 'bfs');
    expect(flows.length).toBe(2);
    expect(flows.every((f) => f.pattern === 'multi-stage')).toBe(true);
    expect(flows.find((f) => f.routeId === 'bfs-cement')!.nodeIds).toEqual(['kd-bf', 'rep-granulation', 'rep-grinding', 'reg-cement']);
  });

  it('steel slag metal recovery returns to the steel shop: closed loop; road route stays open', () => {
    const flows = discoverFlows(KARABUK_NETWORK, 'sms');
    expect(flows.find((f) => f.routeId === 'sms-metal-recovery')!.pattern).toBe('closed-loop');
    expect(flows.find((f) => f.routeId === 'sms-road-aggregate')!.pattern).toBe('multi-stage');
  });

  it('mill scale: rolling → pretreatment → sinter → BF → steel shop → rolling is a closed loop', () => {
    const [f] = discoverFlows(KARABUK_NETWORK, 'mill-scale');
    expect(f.pattern).toBe('closed-loop');
    expect(f.nodeIds).toEqual(['kd-rolling', 'rep-scale-prep', 'kd-sinter', 'kd-bf', 'kd-bof', 'kd-rolling']);
  });

  it('a single by-product hop to a user is classified as direct', () => {
    const net: ResourceNetwork = {
      nodes: [
        { ...KARABUK_NETWORK.nodes[0], id: 'a' },
        { ...KARABUK_NETWORK.nodes[0], id: 'b' },
      ],
      edges: [{ ...(KARABUK_NETWORK.edges.find((e) => e.kind === 'byproduct') as NetworkEdge), id: 'x', from: 'a', to: 'b', materials: ['bfs'], routeIds: ['r'] }],
    };
    expect(discoverFlows(net, 'bfs')[0].pattern).toBe('direct');
  });

  it('the not-recommended relation (steel slag → concrete) is in the knowledge graph but never drawn as a flow', () => {
    expect(KARABUK_NETWORK.edges.some((e) => e.id === 'x-sms-pcc')).toBe(false);
  });

  it('cycle finder detects the internal loops', () => {
    const cycles = findCycles(KARABUK_NETWORK).map((c) => [...c.nodeIds].sort().join(','));
    expect(cycles).toContain(['kd-bof', 'rep-slag-processing', 'rep-metal-recovery'].sort().join(','));
    expect(cycles.some((c) => c.includes('rep-scale-prep'))).toBe(true);
  });
});

describe('optimization & impact', () => {
  const p = DEMO_PASSPORTS['mill-scale'];
  const matches = matchPassport(p, DEMO_DEMANDS);
  const scenario = optimizeAllocation(1000, p.quantity.provenance, matches, DEMO_DEMANDS, DEMO_ECONOMICS);

  it('respects capacities and supply, never allocates inadmissible demands', () => {
    const total = scenario.allocations.reduce((s, a) => s + a.tonnes, 0);
    expect(total + scenario.unallocatedTonnes).toBeCloseTo(1000);
    for (const a of scenario.allocations) {
      const d = DEMO_DEMANDS.find((x) => x.id === a.demandId)!;
      expect(a.tonnes).toBeLessThanOrEqual(d.capacityTonnes.value!);
      expect(matches.find((m) => m.demandId === a.demandId)!.admissible).toBe(true);
    }
    expect(isSimulated(scenario.provenance)).toBe(true);
  });

  it('BFS: unsuitable aggregate demand is excluded from allocation', () => {
    const m = matchPassport(DEMO_PASSPORTS.bfs, DEMO_DEMANDS);
    const s = optimizeAllocation(1000, DEMO_PASSPORTS.bfs.quantity.provenance, m, DEMO_DEMANDS, DEMO_ECONOMICS);
    expect(s.allocations.map((a) => a.demandId)).not.toContain('d-agg-1');
    expect(s.excluded.map((e) => e.demandId)).toContain('d-agg-1');
  });

  it('CO2e is unknown without verified factors; incremental is unknown without a baseline', () => {
    const r = computeImpact(scenario, DEMO_DEMANDS, UNKNOWN_EMISSIONS, { alreadyRecoveredTonnes: null }, (id) => DEMO_DEMANDS.find((d) => d.id === id)?.routeId);
    expect(r.environmental.netCo2eTonnes.value).toBeNull();
    expect(r.incrementalTonnes.value).toBeNull();
    expect(r.economic.netContribution.value).not.toBeNull();
    expect(isSimulated(r.economic.netContribution.provenance)).toBe(true);
  });

  it('does not credit already-recovered tonnes as new savings', () => {
    const factors = { avoidedPerTonne: { 'ms-sinter': 100 }, transportPerTonneKm: 0, pretreatmentPerTonne: { 'ms-sinter': 0 }, provenance: prov('USER_PROVIDED') };
    const full = computeImpact(scenario, DEMO_DEMANDS, factors, { alreadyRecoveredTonnes: 0 }, () => 'ms-sinter');
    const half = computeImpact(scenario, DEMO_DEMANDS, factors, { alreadyRecoveredTonnes: 500 }, () => 'ms-sinter');
    expect(half.environmental.netCo2eTonnes.value!).toBeLessThan(full.environmental.netCo2eTonnes.value!);
    expect(half.incrementalTonnes.value).toBe(Math.max(0, scenario.allocations.reduce((s, a) => s + a.tonnes, 0) - 500));
  });
});

describe('provenance', () => {
  it('a calculation over verified + simulated inputs is flagged simulation', () => {
    const d = deriveProvenance([prov('VERIFIED_FACILITY', ['kap-kardemir']), prov('SIMULATED')]);
    expect(d.category).toBe('SIMULATED');
    expect(d.sourceIds).toEqual(['kap-kardemir']);
  });
  it('a calculation over verified inputs only is "calculated"', () => {
    expect(deriveProvenance([prov('VERIFIED_FACILITY'), prov('LITERATURE_REFERENCE')]).category).toBe('CALCULATED');
  });
});
