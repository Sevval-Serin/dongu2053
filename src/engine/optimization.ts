import type { Allocation, DataProvenance, EconomicAssumptions, OptimizationScenario, ResourceDemand, ResourceMatch } from '../domain/models';
import { deriveProvenance } from '../domain/provenance';

/**
 * Phase 01 allocator: one supply, many admissible demands, linear value and capacity limits.
 * For this structure a greedy fill by net value per tonne is optimal (fractional knapsack).
 * Phase 03 will replace it with an LP/MILP over multiple supplies, mass balance and logistics.
 */
export function optimizeAllocation(
  supplyTonnes: number,
  supplyProvenance: DataProvenance,
  matches: ResourceMatch[],
  demands: ResourceDemand[],
  econ: EconomicAssumptions,
): OptimizationScenario {
  const byId = new Map(demands.map((d) => [d.id, d]));
  const excluded: OptimizationScenario['excluded'] = [];
  const candidates: { d: ResourceDemand; net: number; transport: number; pre: number; value: number }[] = [];

  for (const m of matches) {
    const d = byId.get(m.demandId);
    if (!d) continue;
    if (!m.admissible) {
      excluded.push({ demandId: d.id, reason: m.compatibility.verdict === 'insufficient' ? 'Kritik ölçüm eksik' : 'Teknik olarak uygun değil' });
      continue;
    }
    const km = d.distanceKm.value;
    const value = econ.valuePerTonne[d.id];
    const pre = econ.pretreatmentCostPerTonne[d.id] ?? 0;
    if (km === null || value === undefined) {
      excluded.push({ demandId: d.id, reason: 'Mesafe veya değer bilinmiyor' });
      continue;
    }
    const transport = km * econ.transportCostPerTonneKm;
    const net = value - pre - transport;
    if (net <= 0) {
      excluded.push({ demandId: d.id, reason: 'Net değer negatif' });
      continue;
    }
    candidates.push({ d, net, transport, pre, value });
  }

  candidates.sort((a, b) => b.net - a.net);
  let remaining = Math.max(0, supplyTonnes);
  const allocations: Allocation[] = [];
  for (const c of candidates) {
    if (remaining <= 0) break;
    const cap = c.d.capacityTonnes.value ?? 0;
    const t = Math.min(cap, remaining);
    if (t <= 0) continue;
    remaining -= t;
    allocations.push({
      demandId: c.d.id,
      tonnes: t,
      netValuePerTonne: c.net,
      transportCost: t * c.transport,
      pretreatmentCost: t * c.pre,
      grossValue: t * c.value,
    });
  }

  const provenance = deriveProvenance(
    [supplyProvenance, econ.provenance, ...demands.map((d) => d.provenance)],
    'Açgözlü (fractional knapsack) tahsis — tek kaynak, doğrusal değer.',
  );
  return { supplyTonnes, allocations, unallocatedTonnes: remaining, excluded, provenance };
}
