import type { MaterialId } from '../../domain/models';
import { MATERIALS, ROUTE_BY_ID } from '../../data/materials';
import { PATTERN_META } from '../../engine/graph';
import { VERDICT_META } from '../../engine/compatibility';
import { useApp } from '../../state/store';
import { useData } from '../../state/data';
import { RelationDetail } from './NodeDrawer';
import { SCENE_TINT, useFlowPlan, useNetworkIndex } from './flowPlan';

export function FlowList({ compact = false }: { compact?: boolean }) {
  const { activeFlowId, setActiveFlow } = useApp();
  const { nodeById } = useNetworkIndex();
  const plan = useFlowPlan();
  if (!plan.material) return null;
  return (
    <ol className={`flows${compact ? ' flows--compact' : ''}`}>
      {plan.flows.map((f) => {
        const v = f.routeId ? plan.verdicts.get(f.routeId) : undefined;
        const selected = activeFlowId === f.id;
        return (
          <li key={f.id}>
            <button className={`flow${selected ? ' is-selected' : ''}`} aria-pressed={selected} onClick={() => setActiveFlow(selected ? null : f.id)}>
              <span className={`flow__pattern flow__pattern--${f.pattern} mono`}>{PATTERN_META[f.pattern].label}</span>
              <span className="flow__chain">
                {f.nodeIds.map((n, i) => (
                  <span key={`${n}-${i}`}>
                    {i > 0 && <span className="flow__arrow">→</span>}
                    {nodeById.get(n)?.short ?? n}
                  </span>
                ))}
              </span>
              {!compact && <span className="flow__route">{f.routeId ? ROUTE_BY_ID.get(f.routeId)?.name : ''}</span>}
              {v && (
                <span className="stamp" data-tone={VERDICT_META[v].tone}>
                  Pasaport: {VERDICT_META[v].label}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The single control surface of the Karabük screen: material switcher, a short detail line, the two actions and —
 * on "Kaynak Ağını Keşfet" — the expanded relation explorer. One place, no duplicated buttons.
 */
export function MaterialDock({ expanded, onAnalyse, onExplore, onCollapse }: { expanded: boolean; onAnalyse(): void; onExplore(): void; onCollapse(): void }) {
  const { flowMaterial, setFlowMaterial } = useApp();
  const plan = useFlowPlan();
  const { network, nodeById } = useNetworkIndex();
  const mode = useData((s) => s.mode);
  const relations = plan.material ? network.edges.filter((e) => e.materials.includes(plan.material!) && e.kind !== 'mainline') : [];
  const closed = plan.flows.filter((f) => f.pattern === 'closed-loop').length;
  const unverified = relations.filter((e) => e.atFacility !== 'VERIFIED_EXISTING').length;

  return (
    <section className={`dock${expanded ? ' dock--expanded' : ''}`} aria-label="Malzeme akışı ve eylemler">
      <div className="dock__materials" role="radiogroup" aria-label="Malzeme">
        {MATERIALS.map((m) => {
          const on = flowMaterial === m.id;
          return (
            <button
              key={m.id}
              role="radio"
              aria-checked={on}
              className="dock__mat"
              style={{ ['--mat' as string]: SCENE_TINT[m.id as MaterialId] }}
              onClick={() => setFlowMaterial(on ? null : (m.id as MaterialId))}
            >
              <span className="dock__swatch" aria-hidden />
              {m.name}
            </button>
          );
        })}
      </div>

      <div className="dock__detail" aria-live="polite">
        {plan.material ? (
          <>
            <FlowList compact />
            <p className="dock__meta">
              {plan.flows.length} yol{closed ? ` · ${closed} kapalı döngü` : ' · açık zincir'} · {unverified}/{relations.length} ilişkinin KARDEMİR’de uygulandığı doğrulanmadı
            </p>
          </>
        ) : (
          <p className="dock__hint">Bir malzeme seçin: ilgili süreçler vurgulanır, diğerleri soluklaşır; akışlar bilgi grafından çizilir.</p>
        )}
      </div>

      <div className="dock__actions">
        <button className="btn btn--primary" onClick={onAnalyse}>
          Malzeme Analiz Et <span aria-hidden>→</span>
        </button>
        <button className="btn" aria-expanded={expanded} onClick={expanded ? onCollapse : onExplore}>
          {expanded ? 'Ağı gizle' : 'Kaynak Ağını Keşfet'}
        </button>
      </div>

      {expanded && (
        <div className="dock__explore">
          {plan.material ? (
            <>
              <h3 className="dock__h">Dönüşüm ilişkileri · {MATERIALS.find((m) => m.id === plan.material)?.name}</h3>
              {relations.map((e) => (
                <RelationDetail key={e.id} edge={e} from={nodeById.get(e.from)?.short ?? e.from} to={nodeById.get(e.to)?.short ?? e.to} />
              ))}
            </>
          ) : (
            <p className="dock__hint">İlişkileri görmek için yukarıdan bir malzeme seçin.</p>
          )}
          <p className="dock__fine">
            Yollar literatür düzeyinde bilinen dönüşüm rotalarıdır; KARDEMİR’in mevcut uygulaması veya bir ticari ilişki olarak okunmamalıdır. Graf kaynağı:{' '}
            {mode === 'live' ? 'canlı API (/api/v1/knowledge-graph)' : 'paketlenmiş bilgi tabanı (çevrimdışı)'}.
          </p>
        </div>
      )}
    </section>
  );
}
