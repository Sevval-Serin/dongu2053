import type { NetworkEdge } from '../../domain/models';
import { FACILITY_BY_ID, REQUIREMENT_BY_ID, SOURCE_BY_ID } from '../../knowledge';
import { ProvenanceTag, SourceList } from '../../ui/Provenance';
import { AT_FACILITY_LABEL, EVIDENCE_LABEL, RELATION_EVIDENCE_LABEL, useNetworkIndex } from './flowPlan';

const nf = new Intl.NumberFormat('tr-TR');

/** One knowledge-graph relation (edge) with its requirements, risks, legal notes and sources. */
export function RelationDetail({ edge, from, to }: { edge: NetworkEdge; from: string; to: string }) {
  const reqs = edge.requirementIds.map((id) => REQUIREMENT_BY_ID.get(id)).filter((r) => !!r);
  return (
    <details className="relation">
      <summary>
        <span className="relation__path">
          {from} <span aria-hidden>→</span> {to}
        </span>
        <span className="relation__carrier">{edge.carrier}</span>
        <span className={`relation__fac relation__fac--${edge.atFacility}`}>{AT_FACILITY_LABEL[edge.atFacility]}</span>
      </summary>
      <dl className="relation__dl">
        <dt>Kanıt düzeyi</dt>
        <dd>{RELATION_EVIDENCE_LABEL[edge.relationEvidence]}</dd>
        {edge.pretreatment.length > 0 && (
          <>
            <dt>Ön işlem</dt>
            <dd>{edge.pretreatment.join(' · ')}</dd>
          </>
        )}
        {reqs.length > 0 && (
          <>
            <dt>Gereksinimler</dt>
            <dd>
              <ul className="relation__reqs">
                {reqs.map((r) => (
                  <li key={r.id}>
                    {r.label}
                    {r.value === null && <span className="relation__muted"> — eşik doğrulanmadı</span>}
                    {r.configurable && <span className="relation__muted"> — alıcı spesifikasyonu</span>}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        {edge.risks.length > 0 && (
          <>
            <dt>Riskler</dt>
            <dd>{edge.risks.join(' · ')}</dd>
          </>
        )}
        {edge.legal.length > 0 && (
          <>
            <dt>Mevzuat / standart</dt>
            <dd>{edge.legal.join(' · ')}</dd>
          </>
        )}
        <dt>Verim</dt>
        <dd>
          {edge.yield?.value != null ? `${nf.format(edge.yield.value)} ${edge.yield.unit}` : 'Bilinmiyor'}
          {edge.yield?.note && <span className="relation__muted"> — {edge.yield.note}</span>}
          {edge.yield?.context && <span className="relation__muted"> ({edge.yield.context})</span>}
        </dd>
        {edge.sources.length > 0 && (
          <>
            <dt>Kaynak</dt>
            <dd>
              {edge.sources.map((s) => {
                const src = SOURCE_BY_ID.get(s.sourceId);
                return (
                  <span key={s.sourceId + (s.locator ?? '')} className="relation__src">
                    {src?.url ? (
                      <a href={src.url} target="_blank" rel="noreferrer">
                        {src.publisher ?? src.title}
                        {src.year ? ` (${src.year})` : ''}
                      </a>
                    ) : (
                      (src?.title ?? s.sourceId)
                    )}
                    {s.locator && <span className="relation__muted"> · {s.locator}</span>}
                  </span>
                );
              })}
            </dd>
          </>
        )}
      </dl>
    </details>
  );
}

export function NodeDrawer({ id, onClose }: { id: string; onClose(): void }) {
  const { network, nodeById } = useNetworkIndex();
  const node = nodeById.get(id);
  if (!node) return null;
  const facility = node.facilityId ? FACILITY_BY_ID.get(node.facilityId) : undefined;
  const edges = network.edges.filter((e) => e.from === id || e.to === id);
  const short = (n: string) => nodeById.get(n)?.short ?? n;
  return (
    <aside className="drawer" aria-labelledby="drawer-title">
      <header className="drawer__head">
        <span className={`drawer__evidence drawer__evidence--${node.evidence} mono`}>{EVIDENCE_LABEL[node.evidence]}</span>
        <button className="drawer__close" onClick={onClose} aria-label="Kapat">
          ×
        </button>
      </header>
      <h3 id="drawer-title">{node.label}</h3>
      {facility && <p className="drawer__facility">{facility.operator}</p>}

      <dl className="drawer__dl">
        <dt>Süreç</dt>
        <dd>{node.method}</dd>
        <dt>Çıktılar</dt>
        <dd>{node.outputs.join(' · ')}</dd>
        <dt>Girdiler</dt>
        <dd>{node.needs.join(' · ')}</dd>
        <dt>Veri kaynağı ve doğrulama</dt>
        <dd>
          <ProvenanceTag p={node.provenance} long />
          {node.provenance.note && <span className="drawer__note">{node.provenance.note}</span>}
        </dd>
      </dl>

      {edges.length > 0 && (
        <section className="drawer__section">
          <h4>Dönüşüm ilişkileri</h4>
          {edges.map((e) => (
            <RelationDetail key={e.id} edge={e} from={short(e.from)} to={short(e.to)} />
          ))}
        </section>
      )}

      {facility && facility.quantities.length > 0 && (
        <section className="drawer__section">
          <h4>Tesis geneli doğrulanmış miktarlar</h4>
          <ul className="drawer__qty">
            {facility.quantities.map((q) => (
              <li key={q.id}>
                <span>{q.label}</span>
                <strong className="mono">
                  {nf.format(q.value)} {q.unit}
                </strong>
                <span className="drawer__note">
                  {q.year} · {SOURCE_BY_ID.get(q.sourceId)?.publisher ?? q.sourceId} · {q.locator}
                </span>
              </li>
            ))}
          </ul>
          <p className="drawer__fine">Rakamlar tüm tesis içindir; bu birime ait yan ürün miktarı kaynakta ayrıca verilmez ve tahmin edilmez.</p>
        </section>
      )}

      {node.provenance.sourceIds.length > 0 && <SourceList ids={node.provenance.sourceIds} />}
      {!facility && <p className="drawer__fine">Kapasite veya miktar gösterilmez: bu birim için doğrulanmış veri yok.</p>}
    </aside>
  );
}
