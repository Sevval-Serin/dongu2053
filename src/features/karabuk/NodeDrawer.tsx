import { KARABUK_NETWORK } from '../../data/karabuk-network';
import { FACILITY_BY_ID } from '../../data/facilities';
import { ProvenanceTag, SourceList } from '../../ui/Provenance';
import { EVIDENCE_LABEL } from './flowPlan';

export function NodeDrawer({ id, onClose }: { id: string; onClose(): void }) {
  const node = KARABUK_NETWORK.nodes.find((n) => n.id === id);
  if (!node) return null;
  const facility = node.facilityId ? FACILITY_BY_ID.get(node.facilityId) : undefined;
  const incoming = KARABUK_NETWORK.edges.filter((e) => e.to === id);
  const outgoing = KARABUK_NETWORK.edges.filter((e) => e.from === id);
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
        <dt>Üretim yöntemi</dt>
        <dd>{node.method}</dd>
        <dt>Potansiyel kaynakları</dt>
        <dd>{node.outputs.join(' · ')}</dd>
        <dt>Ham madde ihtiyaçları</dt>
        <dd>{node.needs.join(' · ')}</dd>
        {(incoming.length > 0 || outgoing.length > 0) && (
          <>
            <dt>Ağdaki bağlantılar</dt>
            <dd>
              {incoming.map((e) => (
                <span key={e.id} className="drawer__link">
                  ← {e.carrier}
                </span>
              ))}
              {outgoing.map((e) => (
                <span key={e.id} className="drawer__link">
                  → {e.carrier}
                </span>
              ))}
            </dd>
          </>
        )}
        <dt>Veri kaynağı ve doğrulama</dt>
        <dd>
          <ProvenanceTag p={node.provenance} long />
          {node.provenance.note && <span className="drawer__note">{node.provenance.note}</span>}
        </dd>
      </dl>
      {node.provenance.sourceIds.length > 0 && <SourceList ids={node.provenance.sourceIds} />}
      <p className="drawer__fine">Kapasite, yan ürün miktarı veya laboratuvar sonucu gösterilmez: tesis tarafından doğrulanmış veri yok.</p>
    </aside>
  );
}
