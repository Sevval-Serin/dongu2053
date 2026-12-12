import type { DataProvenance, Quantified } from '../domain/models';
import { CATEGORY_META } from '../domain/provenance';
import { SOURCE_BY_ID } from '../data/sources';

export function ProvenanceTag({ p, long = false }: { p: DataProvenance; long?: boolean }) {
  const meta = CATEGORY_META[p.category];
  const sources = p.sourceIds.map((id) => SOURCE_BY_ID.get(id)?.publisher).filter(Boolean).join(', ');
  const title = [meta.label, p.note, sources && `Kaynak: ${sources}`, p.locator && `Konum: ${p.locator}`, p.derivedFrom && `Girdiler: ${p.derivedFrom.map((c) => CATEGORY_META[c].label).join(', ')}`]
    .filter(Boolean)
    .join('\n');
  return (
    <span className="ptag" data-cat={p.category} title={title}>
      {long ? meta.label : meta.short}
    </span>
  );
}

const ACCESS_LABEL = {
  READ: 'okundu',
  PARTIAL: 'kısmen okundu',
  IDENTIFIED: 'tespit edildi, içerik işlenmedi',
  NOT_ACCESSIBLE: 'erişilemedi',
} as const;

const nf = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

export function formatNumber(v: number) {
  return nf.format(v);
}

export function QuantityValue({ q, digits }: { q: Quantified; digits?: number }) {
  if (q.value === null) return <span className="unknown-value">Bilinmiyor</span>;
  const f = digits === undefined ? nf : new Intl.NumberFormat('tr-TR', { maximumFractionDigits: digits });
  return (
    <span>
      {f.format(q.value)} <span className="unit">{q.unit}</span>
    </span>
  );
}

export function SourceList({ ids }: { ids: string[] }) {
  const sources = [...new Set(ids)].map((id) => SOURCE_BY_ID.get(id)).filter((s) => !!s);
  if (!sources.length) return <p className="muted small">Bu kayıt için kaynak yok.</p>;
  return (
    <ul className="sources">
      {sources.map((s) => (
        <li key={s.id}>
          {s.url ? (
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.title}
            </a>
          ) : (
            s.title
          )}
          <span className="sources__meta">
            {s.publisher}
            {s.year ? ` · ${s.year}` : ''}
            {` · ${ACCESS_LABEL[s.accessStatus]}`}
          </span>
          {s.note && <span className="sources__note">{s.note}</span>}
        </li>
      ))}
    </ul>
  );
}
