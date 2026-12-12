import type { EconomicAssumptions, EmissionFactors, MaterialId, MaterialMeasurement, MaterialPassport, ResourceDemand } from '../domain/models';
import { prov } from '../domain/provenance';
import { DEMO } from '../knowledge';

/**
 * DEMO DATA — loaded from knowledge/demo/demo.json. Every value is SIMULATED (or ASSUMED for buyer specs).
 * Nothing here is a measurement from KARDEMİR or any real plant; real literature samples live in knowledge/samples.json.
 */
const SIM = prov('SIMULATED', [], 'Demo numune — gerçek bir laboratuvar sonucu değildir.');

function passport(materialId: MaterialId): MaterialPassport {
  const p = DEMO.passports[materialId];
  const sampleId = `${p.id}-s1`;
  return {
    id: p.id,
    isDemo: true,
    sample: { id: sampleId, materialId, label: p.label, provenance: SIM },
    quantity: { value: p.tonnesPerMonth, unit: 't/ay', provenance: SIM },
    measurements: p.measurements.map<MaterialMeasurement>((m) => ({ ...m, sampleId, provenance: SIM })),
    attachments: [],
    createdAt: '2026-12-12T00:00:00Z',
  };
}

export const DEMO_PASSPORTS: Record<MaterialId, MaterialPassport> = {
  bfs: passport('bfs'),
  sms: passport('sms'),
  'mill-scale': passport('mill-scale'),
};

const SIM_DEMAND = prov('SIMULATED', [], 'Simüle alıcı — gerçek bir şirket, kapasite veya mesafe değildir.');
const q = (value: number, unit: string) => ({ value, unit, provenance: SIM_DEMAND });

/** Simulated demand side. External buyers are anonymous archetypes by design. */
export const DEMO_DEMANDS: ResourceDemand[] = DEMO.demands.map((d) => ({
  id: d.id,
  buyer: d.buyer,
  routeId: d.routeId,
  location: d.location,
  capacityTonnes: q(d.capacityTonnes, 't/ay'),
  distanceKm: q(d.distanceKm, 'km'),
  isExternal: d.isExternal,
  provenance: SIM_DEMAND,
}));

/** Placeholder economics — clearly simulation, user-editable in the UI. */
export const DEMO_ECONOMICS: EconomicAssumptions = {
  valuePerTonne: DEMO.economics.valuePerTonne,
  pretreatmentCostPerTonne: DEMO.economics.pretreatmentCostPerTonne,
  transportCostPerTonneKm: DEMO.economics.transportCostPerTonneKm,
  provenance: prov('SIMULATED', [], DEMO.economics.note),
};

/** Demo buyer specifications (ASSUMED) for the configurable rules. */
export const DEMO_BUYER_SPECS: Record<string, { label: string; note: string; values: Record<string, number> }> = DEMO.buyerSpecs;

/** Demo thresholds used only by the "demo" rule set. */
export const DEMO_THRESHOLDS: Record<string, number> = DEMO.demoRuleset.thresholds;

/** Emission factors are UNKNOWN: no verified coefficient has been sourced yet. */
export const UNKNOWN_EMISSIONS: EmissionFactors = {
  avoidedPerTonne: {},
  transportPerTonneKm: null,
  pretreatmentPerTonne: {},
  provenance: prov('UNKNOWN', [], 'Doğrulanmış emisyon katsayısı henüz bilgi tabanında yok.'),
};
