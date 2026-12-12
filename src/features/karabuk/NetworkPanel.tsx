import { useEffect } from 'react';
import type { MaterialId } from '../../domain/models';
import { KARABUK_NETWORK } from '../../data/karabuk-network';
import { MATERIALS, ROUTE_BY_ID } from '../../data/materials';
import { PATTERN_META } from '../../engine/graph';
import { VERDICT_META } from '../../engine/compatibility';
import { useApp } from '../../state/store';
import { useFlowPlan } from './flowPlan';

const NODE_LABEL = new Map(KARABUK_NETWORK.nodes.map((n) => [n.id, n.short]));

export function FlowList({ compact = false }: { compact?: boolean }) {
  const { activeFlowId, setActiveFlow } = useApp();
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
                    {NODE_LABEL.get(n)}
                  </span>
                ))}
              </span>
              <span className="flow__route">{f.routeId ? ROUTE_BY_ID.get(f.routeId)?.name : ''}</span>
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

export function NetworkPanel({ onClose }: { onClose(): void }) {
  const { flowMaterial, setFlowMaterial } = useApp();
  const plan = useFlowPlan();

  useEffect(() => {
    if (!flowMaterial) setFlowMaterial('bfs');
  }, [flowMaterial, setFlowMaterial]);

  const closed = plan.flows.filter((f) => f.pattern === 'closed-loop').length;

  return (
    <aside className="netpanel" aria-label="Kaynak ağı keşfi">
      <header className="netpanel__head">
        <h3>Kaynak Ağını Keşfet</h3>
        <button className="drawer__close" onClick={() => { setFlowMaterial(null); onClose(); }} aria-label="Kapat">
          ×
        </button>
      </header>
      <div className="seg seg--wide" role="radiogroup" aria-label="Malzeme">
        {MATERIALS.map((m) => (
          <button key={m.id} role="radio" aria-checked={flowMaterial === m.id} onClick={() => setFlowMaterial(m.id as MaterialId)}>
            <span className="swatch" style={{ background: m.color }} />
            {m.name}
          </button>
        ))}
      </div>
      <p className="netpanel__summary" aria-live="polite">
        Graf üzerinde <strong>{plan.flows.length}</strong> dönüşüm yolu bulundu
        {closed > 0 ? <> · <strong>{closed}</strong> kapalı döngü</> : ' · kapalı döngü yok, açık zincir'}
      </p>
      <FlowList />
      <p className="netpanel__fine">
        Yollar teknik olarak bilinen dönüşüm rotalarıdır (literatür düzeyi); KARDEMİR’in mevcut uygulaması veya bir ticari ilişki olarak okunmamalıdır.
      </p>
    </aside>
  );
}
