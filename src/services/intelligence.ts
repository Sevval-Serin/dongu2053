import type { CompatibilityResult, MaterialPassport } from '../domain/models';
import { evaluatePassport, type EvalOptions } from '../engine/compatibility';
import { SAMPLES } from '../knowledge';
import { useData } from '../state/data';
import { api } from './api';

/**
 * Service boundary between UI and intelligence.
 * Phase 02: the rule engine runs on the FastAPI backend when it is reachable and in the browser otherwise; both
 * implementations are tested against the same vectors (knowledge/test-vectors/compatibility.json).
 * Phase 03: document extraction (OCR + multimodal AI), RAG over the knowledge graph and source-referenced analysis plug
 * into `extractPassport` / the API's 501 integration points. Secrets live only on the server.
 */
export type ExtractionResult =
  | { status: 'unavailable'; reason: string }
  | { status: 'done'; passport: MaterialPassport };

export interface EvaluationOutcome {
  results: CompatibilityResult[];
  engine: 'api' | 'browser';
}

const UNAVAILABLE: ExtractionResult = {
  status: 'unavailable',
  reason: 'Belge ve fotoğraftan teknik veri çıkarımı (OCR + çok kipli yapay zekâ) Faz 03’te etkinleşecek. Bu dosyadan hiçbir değer üretilmedi.',
};

export async function extractPassport(): Promise<ExtractionResult> {
  // Deliberately NOT producing any values from an uploaded file in Phase 02.
  return UNAVAILABLE;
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
