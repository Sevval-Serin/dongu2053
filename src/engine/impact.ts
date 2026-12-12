import type { EconomicImpact, EmissionFactors, EnvironmentalImpact, OptimizationScenario, Quantified, ResourceDemand } from '../domain/models';
import { deriveProvenance, prov } from '../domain/provenance';

export interface Baseline {
  /** Tonnes of this supply ALREADY valorised today. null = unknown. */
  alreadyRecoveredTonnes: number | null;
}

const unknown = (unit: string, note: string): Quantified => ({ value: null, unit, provenance: prov('UNKNOWN', [], note) });

/**
 * Impact Intelligence (Phase 01 foundation).
 *  • Each tonne is counted once (allocations never overlap), so benefits are not double-counted across buyers.
 *  • New benefit = proposed scenario − current baseline. If the baseline is unknown, the incremental figures are unknown.
 *  • Net CO2e = avoided − transport − pre-treatment emissions. Any missing factor ⇒ the result is unknown.
 */
export function computeImpact(
  scenario: OptimizationScenario,
  demands: ResourceDemand[],
  factors: EmissionFactors,
  baseline: Baseline,
  routeOf: (demandId: string) => string | undefined,
): { environmental: EnvironmentalImpact; economic: EconomicImpact; allocatedTonnes: Quantified; incrementalTonnes: Quantified } {
  const byId = new Map(demands.map((d) => [d.id, d]));
  const allocated = scenario.allocations.reduce((s, a) => s + a.tonnes, 0);
  const calc = (value: number | null, unit: string, note: string, extra = [scenario.provenance]): Quantified => ({
    value,
    unit,
    provenance: deriveProvenance(extra, note),
  });

  const allocatedTonnes = calc(allocated, 't/ay', 'Optimizasyon sonucundan.');
  const incrementalTonnes =
    baseline.alreadyRecoveredTonnes === null
      ? unknown('t/ay', 'Mevcut geri kazanım miktarı bilinmediği için yeni katkı hesaplanamaz.')
      : calc(Math.max(0, allocated - baseline.alreadyRecoveredTonnes), 't/ay', 'Önerilen senaryo − mevcut durum.', [scenario.provenance, prov('USER_PROVIDED')]);

  // Emissions: all-or-nothing per component.
  let avoided: number | null = 0;
  let transport: number | null = 0;
  let pre: number | null = 0;
  for (const a of scenario.allocations) {
    const route = routeOf(a.demandId);
    const f = route ? factors.avoidedPerTonne[route] : undefined;
    avoided = avoided === null || f === undefined || f === null ? null : avoided + a.tonnes * f;
    const km = byId.get(a.demandId)?.distanceKm.value;
    transport = transport === null || factors.transportPerTonneKm === null || km == null ? null : transport + a.tonnes * km * factors.transportPerTonneKm;
    const p = route ? factors.pretreatmentPerTonne[route] : undefined;
    pre = pre === null || p === undefined || p === null ? null : pre + a.tonnes * p;
  }
  if (scenario.allocations.length === 0) avoided = transport = pre = null;

  // Incremental share: only tonnes beyond the baseline produce NEW avoided emissions.
  const share = incrementalTonnes.value === null || allocated === 0 ? null : incrementalTonnes.value / allocated;
  const kgToT = (v: number | null) => (v === null ? null : v / 1000);
  const net = avoided === null || transport === null || pre === null || share === null ? null : (avoided - transport - pre) * share;

  const fProv = [scenario.provenance, factors.provenance];
  const environmental: EnvironmentalImpact = {
    avoidedCo2eTonnes: avoided === null ? unknown('t CO₂e', 'İkame emisyon katsayısı yok.') : calc(kgToT(avoided), 't CO₂e', 'İkame edilen birincil hammadde emisyonu.', fProv),
    transportCo2eTonnes: transport === null ? unknown('t CO₂e', 'Taşıma emisyon katsayısı yok.') : calc(kgToT(transport), 't CO₂e', 'Taşıma emisyonu.', fProv),
    pretreatmentCo2eTonnes: pre === null ? unknown('t CO₂e', 'Ön işlem emisyon katsayısı yok.') : calc(kgToT(pre), 't CO₂e', 'Ön işlem emisyonu.', fProv),
    netCo2eTonnes: net === null ? unknown('t CO₂e', 'Net fayda için tüm katsayılar ve mevcut durum gerekli.') : calc(kgToT(net), 't CO₂e', 'Net = (ikame − taşıma − ön işlem) × yeni pay.', fProv),
    primarySubstitutionTonnes: unknown('t/ay', 'İkame oranı rota ve ürün reçetesine bağlı; doğrulanmış oran yok.'),
    disposalReductionTonnes: incrementalTonnes.value === null ? unknown('t/ay', 'Mevcut bertaraf miktarı bilinmiyor.') : { ...incrementalTonnes },
  };

  const sum = (k: 'transportCost' | 'pretreatmentCost' | 'grossValue') => scenario.allocations.reduce((s, a) => s + a[k], 0);
  const economic: EconomicImpact = {
    netContribution: calc(scenario.allocations.length ? sum('grossValue') - sum('transportCost') - sum('pretreatmentCost') : null, 'TL/ay', 'Brüt değer − lojistik − işleme.'),
    logisticsCost: calc(sum('transportCost'), 'TL/ay', 'Σ ton × km × birim taşıma maliyeti.'),
    processingCost: calc(sum('pretreatmentCost'), 'TL/ay', 'Σ ton × birim ön işlem maliyeti.'),
  };

  return { environmental, economic, allocatedTonnes, incrementalTonnes };
}
