import type { MaterialPassport, ResourceDemand, ResourceMatch } from '../domain/models';
import { ROUTE_BY_ID } from '../data/materials';
import { evaluateRoute, type EvalOptions } from './compatibility';

/**
 * Smart Match (rule-based).
 * A demand is admissible only if the technical verdict is "suitable" or "conditional".
 * `aiSimilarity` is accepted for forward-compatibility but can NEVER make an inadmissible match admissible.
 */
export function matchPassport(
  passport: MaterialPassport,
  demands: ResourceDemand[],
  aiSimilarity: Record<string, number> = {},
  opts: EvalOptions = {},
): ResourceMatch[] {
  const materialRoutes = new Set(
    [...ROUTE_BY_ID.values()].filter((r) => r.materialId === passport.sample.materialId).map((r) => r.id),
  );
  const matches = demands
    .filter((d) => materialRoutes.has(d.routeId))
    .map<ResourceMatch>((d) => {
      const compatibility = evaluateRoute(passport, d.routeId, opts);
      const admissible = compatibility.verdict === 'suitable' || compatibility.verdict === 'conditional';
      let rankScore: number | null = null;
      if (admissible) {
        // Ranking among admissible demands: fewer pre-treatments, shorter distance, larger capacity.
        const km = d.distanceKm.value ?? 1000;
        const cap = d.capacityTonnes.value ?? 0;
        const pre = compatibility.requiredPretreatment.length;
        rankScore = Math.round((100 - Math.min(60, km / 15) - pre * 8 + Math.min(20, cap / 50)) * 10) / 10;
      }
      return { demandId: d.id, compatibility, rankScore, aiSimilarity: aiSimilarity[d.id], admissible };
    });
  return matches.sort((a, b) => (b.rankScore ?? -Infinity) - (a.rankScore ?? -Infinity));
}
