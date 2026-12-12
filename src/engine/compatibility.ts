import type {
  CompatibilityResult,
  CriterionResult,
  MaterialMeasurement,
  MaterialPassport,
  TechnicalRequirement,
  Verdict,
} from '../domain/models';
import { deriveProvenance } from '../domain/provenance';
import { REQUIREMENTS } from '../data/requirements';

type Value = number | string | boolean;

/** Derived quantities computed from raw measurements. Missing inputs → undefined (never zero). */
export function derivedValue(field: string, byKey: Map<string, MaterialMeasurement>): Value | undefined {
  const num = (k: string) => {
    const v = byKey.get(k)?.value;
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  };
  if (field === 'basicity') {
    const cao = num('CaO'), mgo = num('MgO'), sio2 = num('SiO2');
    if (cao === undefined || mgo === undefined || sio2 === undefined || sio2 === 0) return undefined;
    return Math.round(((cao + mgo) / sio2) * 100) / 100;
  }
  return byKey.get(field)?.value;
}

function compare(observed: Value, op: TechnicalRequirement['operator'], expected: Value | undefined): boolean {
  switch (op) {
    case 'present':
      return true;
    case '=':
      return observed === expected;
    case '>=':
      return typeof observed === 'number' && typeof expected === 'number' && observed >= expected;
    case '<=':
      return typeof observed === 'number' && typeof expected === 'number' && observed <= expected;
    case '>':
      return typeof observed === 'number' && typeof expected === 'number' && observed > expected;
    case '<':
      return typeof observed === 'number' && typeof expected === 'number' && observed < expected;
  }
}

/**
 * Rule-based compatibility. Verdict precedence:
 *  1. any critical criterion FAILS            → unsuitable
 *  2. any critical measurement is MISSING     → insufficient (never a definite "suitable")
 *  3. any non-critical criterion fails/missing → conditional (with the pre-treatment it needs)
 *  4. otherwise                                → suitable
 */
export function evaluateRoute(passport: MaterialPassport, routeId: string, rules: TechnicalRequirement[] = REQUIREMENTS): CompatibilityResult {
  const byKey = new Map(passport.measurements.map((m) => [m.key, m]));
  const routeRules = rules.filter((r) => r.routeId === routeId);

  const criteria: CriterionResult[] = routeRules.map((r) => {
    const observed = derivedValue(r.field, byKey);
    if (observed === undefined || observed === '' || observed === 'Bilinmiyor') {
      return { requirementId: r.id, label: r.label, status: 'missing', critical: r.critical, pretreatment: r.pretreatment };
    }
    return {
      requirementId: r.id,
      label: r.label,
      status: compare(observed, r.operator, r.value) ? 'pass' : 'fail',
      observed,
      critical: r.critical,
      pretreatment: r.pretreatment,
    };
  });

  const criticalFail = criteria.some((c) => c.critical && c.status === 'fail');
  const missingCritical = criteria.filter((c) => c.critical && c.status === 'missing').map((c) => c.label);
  const soft = criteria.filter((c) => !c.critical && c.status !== 'pass');

  let verdict: Verdict;
  if (criticalFail) verdict = 'unsuitable';
  else if (missingCritical.length > 0) verdict = 'insufficient';
  else if (soft.length > 0) verdict = 'conditional';
  else verdict = 'suitable';

  const requiredPretreatment = [...new Set(soft.map((c) => c.pretreatment).filter((p): p is string => !!p))];

  const usedInputs = routeRules.flatMap((r) => (r.field === 'basicity' ? ['CaO', 'MgO', 'SiO2'] : [r.field]));
  const inputProv = usedInputs.map((k) => byKey.get(k)?.provenance).filter((p) => !!p);
  const provenance = deriveProvenance([...inputProv, ...routeRules.map((r) => r.provenance)], 'Kural tabanlı değerlendirme.');

  return { routeId, verdict, criteria, missingCritical, requiredPretreatment, provenance };
}

export function evaluatePassport(passport: MaterialPassport, routeIds: string[]): CompatibilityResult[] {
  return routeIds.map((id) => evaluateRoute(passport, id));
}

/** Critical measurements missing for ANY route of the material (for the passport summary). */
export function missingCriticalFields(passport: MaterialPassport, routeIds: string[]): string[] {
  return [...new Set(evaluatePassport(passport, routeIds).flatMap((r) => r.missingCritical))];
}

export const VERDICT_META: Record<Verdict, { label: string; tone: 'ok' | 'warn' | 'bad' | 'unknown' }> = {
  suitable: { label: 'Uygun', tone: 'ok' },
  conditional: { label: 'Koşullu uygun', tone: 'warn' },
  unsuitable: { label: 'Uygun değil', tone: 'bad' },
  insufficient: { label: 'Yetersiz bilgi', tone: 'unknown' },
};
