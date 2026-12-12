import type {
  CompatibilityResult,
  CriterionResult,
  DataCategory,
  MaterialMeasurement,
  MaterialPassport,
  ResultDependency,
  TechnicalRequirement,
  ThresholdOrigin,
  Verdict,
} from '../domain/models';
import { CATEGORY_META } from '../domain/provenance';
import { REQUIREMENTS, RULESET, ROUTE_BY_ID } from '../knowledge';
import { DEMO_THRESHOLDS } from '../data/demo';

/**
 * Rule-based technical compatibility — TypeScript twin of backend/dongu_api/engine.py.
 * Both are checked against knowledge/test-vectors/compatibility.json, so the offline (bundled) mode and the API give
 * the same verdicts.
 *
 * Criterion status: pass | fail | missing | unverified (measurement present but the acceptance threshold is unknown,
 * not accessible, not entered by the buyer, or the measurement method is outside the rule's scope).
 *
 * Verdict precedence:
 *  1. any critical criterion FAILS            → unsuitable  (Uygun değil)
 *  2. any critical measurement is MISSING     → insufficient (Yetersiz bilgi)
 *  3. any criterion not "pass"                → conditional (Koşullu uygun)
 *  4. otherwise                               → suitable    (Uygun) — never a certification.
 */

export type RulesetId = 'reference' | 'demo';
export interface EvalOptions {
  ruleset?: RulesetId;
  /** Buyer specification for configurable rules: requirementId → threshold (USER_PROVIDED). */
  buyerSpec?: Record<string, number>;
  rules?: TechnicalRequirement[];
}

export const DISCLAIMER =
  'Bu sonuç kural tabanlı bir ön değerlendirmedir; teknik sertifikasyon, standart uygunluk beyanı veya yasal izin değildir. Kabul eşiği doğrulanmamış kurallar karar üretmez.';

export const VERDICT_META: Record<Verdict, { label: string; tone: 'ok' | 'warn' | 'bad' | 'unknown' }> = {
  suitable: { label: 'Uygun', tone: 'ok' },
  conditional: { label: 'Koşullu uygun', tone: 'warn' },
  unsuitable: { label: 'Uygun değil', tone: 'bad' },
  insufficient: { label: 'Yetersiz bilgi', tone: 'unknown' },
};

const DERIVED_INPUTS: Record<string, string[]> = { basicity: ['CaO', 'MgO', 'SiO2'] };

type Value = number | string | boolean;
interface Obs {
  value: Value;
  method?: string;
  qualifier?: '<' | '>';
  category: DataCategory;
  sourceIds: string[];
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const rank = (c: DataCategory) => CATEGORY_META[c].rank;

function observe(prop: string, byKey: Map<string, Obs>): Obs | undefined {
  if (prop === 'basicity') {
    const parts = DERIVED_INPUTS.basicity.map((k) => byKey.get(k));
    if (parts.some((p) => !p || num(p.value) === undefined || p.qualifier)) return undefined;
    const [cao, mgo, sio2] = parts.map((p) => p!.value as number);
    if (!sio2) return undefined;
    const worst = parts.reduce<DataCategory>((a, p) => (rank(p!.category) > rank(a) ? p!.category : a), parts[0]!.category);
    return { value: Math.round(((cao + mgo) / sio2) * 100) / 100, category: worst, sourceIds: [...new Set(parts.flatMap((p) => p!.sourceIds))].sort() };
  }
  const o = byKey.get(prop);
  if (!o || o.value === '' || o.value === 'Bilinmiyor') return undefined;
  return o;
}

/** Python's `f"{v:g}"` with a decimal comma — keeps reasoning strings identical across engines. */
function fmt(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'evet' : 'hayır';
  if (typeof v === 'number') return String(Number(v.toPrecision(6))).replace('.', ',');
  return String(v);
}

function resolveThreshold(rule: TechnicalRequirement, ruleset: RulesetId, buyer: Record<string, number>): [Value | null, ThresholdOrigin | null] {
  if (rule.configurable && rule.id in buyer) return [buyer[rule.id], 'BUYER_SPEC'];
  if (rule.value !== null && rule.value !== undefined) return [rule.value, rule.kind === 'GUIDANCE' ? 'LITERATURE_GUIDANCE' : 'RULESET'];
  if (ruleset === 'demo' && rule.id in DEMO_THRESHOLDS) return [DEMO_THRESHOLDS[rule.id], 'DEMO_ASSUMPTION'];
  return [null, null];
}

function compare(observed: number, op: string, limit: number): boolean {
  switch (op) {
    case '>=': return observed >= limit;
    case '<=': return observed <= limit;
    case '>': return observed > limit;
    case '<': return observed < limit;
    default: return false;
  }
}

const ORIGIN_TEXT: Record<ThresholdOrigin, string> = {
  BUYER_SPEC: 'alıcı spesifikasyonu',
  DEMO_ASSUMPTION: 'demo varsayımı',
  LITERATURE_GUIDANCE: 'literatür önerisi',
  RULESET: 'kural seti',
};

function evaluateRule(rule: TechnicalRequirement, byKey: Map<string, Obs>, ruleset: RulesetId, buyer: Record<string, number>): CriterionResult {
  const [threshold, origin] = resolveThreshold(rule, ruleset, buyer);
  const base = {
    requirementId: rule.id,
    label: rule.label,
    kind: rule.kind,
    critical: rule.critical,
    property: rule.property,
    operator: rule.operator,
    unit: rule.unit,
    pretreatment: rule.pretreatment ?? null,
    threshold: rule.operator === 'present' ? null : threshold,
    thresholdOrigin: rule.operator === 'present' ? null : origin,
    ruleSource: {
      sourceId: rule.sourceRef?.sourceId ?? null,
      locator: rule.sourceRef?.locator ?? null,
      verification: rule.verification,
      standardVersion: rule.standardVersion,
    },
  };
  const obs = observe(rule.property, byKey);
  if (!obs) return { ...base, status: 'missing', observed: null, reasoning: `${rule.label}: gerekli ölçüm (${rule.property}) yok.` };
  const observed = obs.value;
  if (rule.operator === 'present') {
    return { ...base, status: 'pass', observed, reasoning: `${`${rule.property} ölçülmüş: ${fmt(observed)} ${rule.unit}`.trim()}.` };
  }
  if (rule.operator === '=') {
    const ok = observed === threshold;
    return { ...base, status: ok ? 'pass' : 'fail', observed, reasoning: `Gözlenen '${fmt(observed)}', beklenen '${fmt(threshold)}'${ok ? ' — koşul sağlanıyor.' : ' — koşul sağlanmıyor.'}` };
  }
  if (threshold === null) {
    const why =
      rule.verification === 'NOT_ACCESSIBLE'
        ? 'kabul eşiği doğrulanmadı (standardın tam metnine erişilemedi)'
        : rule.verification === 'BUYER_SPEC_REQUIRED'
          ? 'alıcı spesifikasyonu girilmedi'
          : 'kabul eşiği bilinmiyor';
    return { ...base, status: 'unverified', observed, reasoning: `Ölçüm var (${fmt(observed)} ${rule.unit}) ancak ${why}; karar verilmedi.` };
  }
  if (rule.methodScope && !(obs.method ?? '').toLowerCase().includes(rule.methodScope.toLowerCase())) {
    return {
      ...base,
      status: 'unverified',
      observed,
      reasoning: `Kural yalnızca ${rule.methodScope} yöntemiyle ölçülen değere uygulanır; ölçüm yöntemi '${obs.method || 'belirtilmedi'}'. Karşılaştırma yapılmadı.`,
    };
  }
  const value = num(observed), limit = num(threshold);
  if (value === undefined || limit === undefined) {
    return { ...base, status: 'unverified', observed, reasoning: 'Sayısal olmayan değer eşikle karşılaştırılamadı.' };
  }
  if (obs.qualifier) {
    if (obs.qualifier === '<' && (rule.operator === '<=' || rule.operator === '<') && value <= limit) {
      return { ...base, status: 'pass', observed, reasoning: `Ölçüm '<${fmt(value)}' ve sınır ${rule.operator} ${fmt(limit)} — koşul sağlanıyor.` };
    }
    return { ...base, status: 'unverified', observed, reasoning: 'Sansürlü ölçüm (<, >) bu sınırla karşılaştırılamadı.' };
  }
  const ok = compare(value, rule.operator, limit);
  return {
    ...base,
    status: ok ? 'pass' : 'fail',
    observed,
    reasoning: `${fmt(value)} ${rule.unit} ${rule.operator} ${fmt(limit)} ${rule.unit} (${ORIGIN_TEXT[origin ?? 'RULESET']})`.replace(/ {2}/g, ' ') + (ok ? ' — sağlanıyor.' : ' — sağlanmıyor.'),
  };
}

const THRESHOLD_CATEGORY: Record<ThresholdOrigin, DataCategory> = {
  BUYER_SPEC: 'USER_PROVIDED',
  DEMO_ASSUMPTION: 'ASSUMED',
  LITERATURE_GUIDANCE: 'LITERATURE_REFERENCE',
  RULESET: 'LITERATURE_REFERENCE',
};

export function evaluateMeasurements(routeId: string, measurements: MaterialMeasurement[], opts: EvalOptions = {}): CompatibilityResult {
  const route = ROUTE_BY_ID.get(routeId);
  if (!route) throw new Error(`unknown route ${routeId}`);
  const ruleset = opts.ruleset ?? 'reference';
  const buyer = opts.buyerSpec ?? {};
  const byKey = new Map<string, Obs>(
    measurements.map((m) => [m.key, { value: m.value, method: m.method, qualifier: m.qualifier, category: m.provenance.category, sourceIds: m.provenance.sourceIds }]),
  );
  const rules = (opts.rules ?? REQUIREMENTS).filter((r) => r.routeId === routeId);
  const criteria = rules.map((r) => evaluateRule(r, byKey, ruleset, buyer));

  const critFail = criteria.filter((c) => c.critical && c.status === 'fail');
  const missingCritical = criteria.filter((c) => c.critical && c.status === 'missing').map((c) => c.label);
  const soft = criteria.filter((c) => c.status !== 'pass');
  const verdict: Verdict = critFail.length ? 'unsuitable' : missingCritical.length ? 'insufficient' : soft.length ? 'conditional' : 'suitable';
  const unverified = criteria.filter((c) => c.status === 'unverified').map((c) => c.label);
  const pretreat = [...new Set(criteria.filter((c) => c.status === 'fail' && !c.critical && c.pretreatment).map((c) => c.pretreatment as string))];

  const deps: ResultDependency[] = [];
  const used: string[] = [];
  for (const r of rules) for (const k of DERIVED_INPUTS[r.property] ?? [r.property]) if (byKey.has(k) && !used.includes(k)) used.push(k);
  for (const k of used) deps.push({ kind: 'measurement', ref: k, category: byKey.get(k)!.category, sourceIds: byKey.get(k)!.sourceIds });
  for (const c of criteria) {
    if ((c.status === 'pass' || c.status === 'fail') && c.thresholdOrigin) {
      deps.push({ kind: 'requirement', ref: c.requirementId, category: THRESHOLD_CATEGORY[c.thresholdOrigin], sourceIds: c.ruleSource.sourceId ? [c.ruleSource.sourceId] : [] });
    }
  }
  const cats = [...new Set(deps.map((d) => d.category))].sort((a, b) => rank(a) - rank(b));
  const weakest = cats.reduce<DataCategory>((a, c) => (rank(c) > rank(a) ? c : a), 'CALCULATED');
  const category: DataCategory = rank(weakest) > rank('CALCULATED') ? weakest : 'CALCULATED';

  const missingSoft = criteria.filter((c) => c.status === 'missing').length;
  const summary =
    verdict === 'unsuitable'
      ? `Kritik koşul sağlanmıyor: ${critFail.map((c) => c.label).join(', ')}.`
      : verdict === 'insufficient'
        ? `Karar için kritik ölçüm eksik: ${missingCritical.join(', ')}.`
        : verdict === 'conditional'
          ? `Kritik engel yok; ancak ${[
              unverified.length ? `${unverified.length} kuralın kabul eşiği doğrulanmadı/girilmedi` : '',
              pretreat.length ? `ön işlem gerekli: ${pretreat.join(', ')}` : '',
              missingSoft ? `${missingSoft} kritik olmayan ölçüm eksik` : '',
            ]
              .filter(Boolean)
              .join('; ')}.`
          : 'Bu kural setindeki tüm koşullar sağlanıyor (sertifikasyon değildir).';

  return {
    materialId: route.materialId,
    routeId,
    routeName: route.name,
    verdict,
    verdictLabel: VERDICT_META[verdict].label,
    summary,
    criteria,
    missingCritical,
    unverifiedThresholds: unverified,
    requiredPretreatment: pretreat,
    rulesetId: ruleset === 'reference' ? RULESET.id : 'demo-v1',
    provenance: { category, sourceIds: [...new Set(deps.flatMap((d) => d.sourceIds))].sort(), derivedFrom: cats, note: 'Kural tabanlı değerlendirme.' },
    dependencies: deps,
  };
}

export function evaluateRoute(passport: MaterialPassport, routeId: string, opts: EvalOptions = {}): CompatibilityResult {
  return evaluateMeasurements(routeId, passport.measurements, opts);
}

export function evaluatePassport(passport: MaterialPassport, routeIds: string[], opts: EvalOptions = {}): CompatibilityResult[] {
  return routeIds.map((id) => evaluateRoute(passport, id, opts));
}

/** Critical measurements missing for ANY route of the material (for the passport summary). */
export function missingCriticalFields(passport: MaterialPassport, routeIds: string[], opts: EvalOptions = {}): string[] {
  return [...new Set(evaluatePassport(passport, routeIds, opts).flatMap((r) => r.missingCritical))];
}
