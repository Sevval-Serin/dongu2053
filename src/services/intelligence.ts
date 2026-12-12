import type { CompatibilityResult, MaterialPassport } from '../domain/models';
import { evaluatePassport, type EvalOptions } from '../engine/compatibility';
import { SAMPLES } from '../knowledge';
import { useData } from '../state/data';
import { api } from './api';

/**
 * Service boundary between UI and intelligence.
 * Phase 02: the rule engine runs on the FastAPI backend when it is reachable and in the browser otherwise; both
 * implementations are tested against the same vectors (knowledge/test-vectors/compatibility.json).
 * Phase 03: document/photo/text analysis with real AI, validation and cited retrieval live in ./passportAI.ts (backend
 * only — secrets never reach the browser).
 */

export interface EvaluationOutcome {
  results: CompatibilityResult[];
  engine: 'api' | 'browser';
}

export async function evaluate(passport: MaterialPassport, routeIds: string[], opts: EvalOptions): Promise<EvaluationOutcome> {
  const local = evaluatePassport(passport, routeIds, opts);
  if (useData.getState().mode !== 'live') return { results: local, engine: 'browser' };
  try {
    const res = await api.checkCompatibility({
      materialId: passport.sample.materialId,
      // Literature sample → let the server attach the sample's source references to the result.
      sampleId: SAMPLES.some((s) => s.id === passport.sample.id) ? passport.sample.id : undefined,
      measurements: passport.measurements.map((m) => ({
        key: m.key,
        value: m.value,
        unit: m.unit,
        method: m.method,
        qualifier: m.qualifier,
        provenance: m.provenance.category,
      })),
      ruleset: opts.ruleset ?? 'reference',
      buyerSpec: opts.buyerSpec ?? {},
    });
    const byRoute = new Map(res.results.map((r) => [r.routeId, r]));
    return { results: routeIds.map((id) => byRoute.get(id) ?? local.find((r) => r.routeId === id)!), engine: 'api' };
  } catch {
    return { results: local, engine: 'browser' };
  }
}
