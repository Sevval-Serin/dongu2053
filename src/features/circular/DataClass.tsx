import { DATA_CLASS_META, fmtQ, type DataClass, type Q } from '../../services/circular';

/** Phase 05 data classes reuse the provenance tag visuals (solid = verified, dashed = simulated/assumed, …). */
const AS_CATEGORY: Record<DataClass, string> = {
  VERIFIED: 'VERIFIED_FACILITY',
  CALCULATED: 'CALCULATED',
  USER_PROVIDED: 'USER_PROVIDED',
  ASSUMED: 'ASSUMED',
  SIMULATED: 'SIMULATED',
  UNKNOWN: 'UNKNOWN',
};

export function DataClassTag({ c, note }: { c: DataClass; note?: string | null }) {
  const meta = DATA_CLASS_META[c];
  return (
    <span className="ptag" data-cat={AS_CATEGORY[c]} data-class={c} title={[meta.label, note].filter(Boolean).join('\n')}>
      {meta.short}
    </span>
  );
}

export function Kpi({ label, q, digits, hint }: { label: string; q: Q | null | undefined; digits?: number; hint?: string }) {
  const unknown = !q || q.value == null;
  return (
    <div className={`indicator${unknown ? ' is-unknown' : ''}`} title={hint ?? q?.note ?? undefined}>
      <span className="indicator__label">{label}</span>
      <span className="indicator__value">{unknown ? <span className="unknown-value">Bilinmiyor</span> : fmtQ(q, digits)}</span>
      <DataClassTag c={q?.dataClass ?? 'UNKNOWN'} note={q?.note} />
    </div>
  );
}
