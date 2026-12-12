import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../state/store';
import { useData } from '../../state/data';
import { hasWebGL, prefersLightMode } from '../../ui/useMedia';
import Scheme2D from './Scheme2D';
import { NodeDrawer } from './NodeDrawer';
import { MaterialDock } from './NetworkPanel';
import { Journey } from '../journey/Journey';
import { EVIDENCE_LABEL, useFlowPlan } from './flowPlan';
import { useMatch } from '../../state/match';
import { STATUS_META } from '../../services/match';
import { useCircular } from '../../state/circular';
import { fmtNum, fmtQ, LOOP_CLASS_META } from '../../services/circular';
import { DataClassTag } from '../circular/DataClass';
import '../circular/circular.css';
import './karabuk.css';

const Scene3D = lazy(() => import('./Scene3D'));

/** If WebGL fails at runtime, fall back to the 2D scheme instead of a blank screen. */
class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function DataBadge() {
  const { mode, apiVersion } = useData();
  const text = mode === 'live' ? `Canlı API · v${apiVersion}` : mode === 'offline' ? 'Çevrimdışı demo · paketli bilgi tabanı' : 'Veri katmanı kontrol ediliyor…';
  return (
    <span className={`databadge databadge--${mode} mono`} title="Sahne ve kurallar, erişilebilirse FastAPI arka ucundan; değilse aynı bilgi tabanının pakete gömülü kopyasından beslenir.">
      <span className="databadge__dot" aria-hidden />
      {text}
    </span>
  );
}

export default function KarabukView({ onExit }: { onExit(): void }) {
  const { render, setRender, panel, setPanel, selectedNode, selectNode, stage } = useApp();
  const [webgl] = useState(hasWebGL);

  useEffect(() => {
    setRender(prefersLightMode() ? '2d' : '3d');
    void useData.getState().init();
  }, [setRender]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedNode) selectNode(null);
      else if (panel !== 'none') setPanel('none');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedNode, panel, selectNode, setPanel]);

  const use3d = render === '3d' && webgl;
  const journeyOpen = panel === 'journey';

  return (
    <section className={`karabuk karabuk--panel-${panel}`} aria-label="Karabük pilot sanayi ekosistemi">
      <div className="karabuk__stage">
        {use3d ? (
          <SceneBoundary fallback={<Scheme2D />}>
            <Suspense fallback={<div className="karabuk__loading mono">Sahne hazırlanıyor…</div>}>
              <Scene3D />
            </Suspense>
          </SceneBoundary>
        ) : (
          <Scheme2D />
        )}
      </div>

      <header className="karabuk__head">
        <button className="btn btn--small karabuk__back" onClick={onExit}>
          ← Türkiye
        </button>
        <div className="karabuk__title">
          <h2>
            Karabük <span className="mono karabuk__code">78 · pilot</span>
          </h2>
          <p>Endüstriyel dijital ikiz deneyimi · stilize maket — KARDEMİR’in birebir dijital ikizi değildir</p>
        </div>
      </header>

      <div className="karabuk__tools">
        <DataBadge />
        <div className="seg seg--light" role="radiogroup" aria-label="Görünüm">
          <button role="radio" aria-checked={use3d} disabled={!webgl} onClick={() => setRender('3d')} title={webgl ? '' : 'WebGL desteklenmiyor'}>
            3B
          </button>
          <button role="radio" aria-checked={!use3d} onClick={() => setRender('2d')}>
            2B hafif
          </button>
        </div>
      </div>

      <aside className="evidence" aria-label="Gösterim anahtarı">
        {(Object.keys(EVIDENCE_LABEL) as (keyof typeof EVIDENCE_LABEL)[]).map((k) => (
          <div key={k} className={`evidence__row evidence__row--${k}`}>
            <span className="evidence__mark" aria-hidden />
            {EVIDENCE_LABEL[k]}
          </div>
        ))}
        <div className="evidence__row evidence__row--line">
          <span className="evidence__mark" aria-hidden />
          Ana üretim hattı (doğrulanmış)
        </div>
        <div className="evidence__row evidence__row--context">
          <span className="evidence__mark" aria-hidden />
          Yol, ray, stok sahası: stilize çevre
        </div>
        <PassportLegend />
      </aside>

      {!journeyOpen && panel !== 'journey-min' && (
        <MaterialDock expanded={panel === 'network'} onAnalyse={() => setPanel('journey')} onExplore={() => setPanel('network')} onCollapse={() => setPanel('none')} />
      )}

      {panel === 'journey-min' && (
        <button className="journey-pill btn" onClick={() => setPanel('journey')}>
          Analize dön · <span className="mono">{stage + 1}/5</span>
        </button>
      )}

      {!journeyOpen && <ScenePathwayBanner />}

      {!journeyOpen && <ScenePlanBanner />}

      {journeyOpen && <Journey onClose={() => setPanel('none')} />}

      {selectedNode && <NodeDrawer id={selectedNode} onClose={() => selectNode(null)} />}
    </section>
  );
}

/** Shown when a passport for the highlighted material exists: three states that must never be confused. */
function PassportLegend() {
  const plan = useFlowPlan();
  const passport = useApp((s) => s.passport);
  if (!plan.material || plan.verdicts.size === 0) return null;
  return (
    <div className="evidence__passport">
      <div className="evidence__title mono">Pasaport: {passport?.sample.label}</div>
      <div className="evidence__row evidence__row--fit">
        <span className="evidence__mark" aria-hidden />
        Tanımlı kriterlerde uygun / koşullu uygun (kural motoru)
      </div>
      <div className="evidence__row evidence__row--cand">
        <span className="evidence__mark" aria-hidden />
        Aday dönüşüm · veri yetersiz veya uygun değil
      </div>
      <div className="evidence__row evidence__row--real">
        <span className="evidence__mark" aria-hidden />
        Gerçek malzeme transferi: veri yok, gösterilmiyor
      </div>
    </div>
  );
}

/**
 * Phase 04: the conversion pathway of the candidate chosen on the match screen, highlighted in the scene. Shown only
 * while the scene still displays that candidate's route; it names the real candidate facility (the scene's buyer node
 * is a representative profile) and states that a graph path back to production is not a verified physical loop.
 */
function ScenePathwayBanner() {
  const { scenePathway, result, showInScene } = useMatch();
  const { activeFlowId, setActiveFlow, setFlowMaterial, setPanel } = useApp();
  const plan = useFlowPlan();
  const c = result && scenePathway ? [...result.candidates, ...result.simulated].find((x) => x.candidateId === scenePathway) : undefined;
  const flow = plan.flows.find((f) => f.id === activeFlowId);
  if (!c || !result || !flow || flow.routeId !== c.route.id) return null;
  const pw = result.pathways.find((p) => p.routeId === c.route.id);
  const steps = c.pathway.map((s) => s.toLabel);
  const close = () => {
    showInScene(null);
    setActiveFlow(null);
    setFlowMaterial(null);
  };
  return (
    <aside className="scenepath" aria-label="Seçilen dönüşüm yolu">
      <header className="scenepath__head">
        <span className="mono">Seçilen dönüşüm yolu</span>
        <button className="drawer__close" onClick={close} aria-label="Vurguyu kaldır">
          ×
        </button>
      </header>
      <ol className="scenepath__chain">
        <li>{result.source.name.split(' ')[0]}</li>
        {steps.map((s, i) => (
          <li key={`${s}-${i}`}>{s}</li>
        ))}
        <li className="scenepath__dst">
          {c.facility.name}
          <span className="stamp" data-tone={STATUS_META[c.status].tone}>
            {STATUS_META[c.status].label}
          </span>
        </li>
      </ol>
      <p className="scenepath__note">
        {pw?.graphPattern === 'returns-to-production'
          ? 'Bilgi grafında malzeme üretime geri dönüyor; bu, fiziksel olarak doğrulanmış kapalı bir döngü anlamına gelmez.'
          : 'Açık dönüşüm zinciri: malzeme başka bir sektöre gider, döngü kapanmaz.'}{' '}
        Sahnedeki alıcı düğümü temsilidir; aday tesis {c.facility.provinceName ?? c.facility.region ?? ''} konumundadır. Diğer süreçler geri planda gösterilir.
      </p>
      <button className="btn btn--small" onClick={() => setPanel('journey')}>
        Eşleştirmeye dön
      </button>
    </aside>
  );
}

/**
 * Phase 05: what the scene shows when it is driven by the backend — one discovered loop, or the allocation of the
 * selected optimisation alternative. Switching A–D here updates the scene in place.
 */
function ScenePlanBanner() {
  const plan = useFlowPlan();
  const c = useCircular();
  const { setPanel, setFlowMaterial } = useApp();
  const f = plan.focus;
  if (!f) return null;
  const close = () => {
    c.showLoop(null);
    c.showAllocation(false);
    setFlowMaterial(null);
  };
  if (f.kind === 'loop') {
    const lp = f.loop;
    const meta = LOOP_CLASS_META[lp.loopClass];
    return (
      <aside className="scenepath" aria-label="Sahnede gösterilen döngü">
        <header className="scenepath__head">
          <span className="mono">{lp.kind === 'cycle' ? 'Keşfedilen döngü' : 'Keşfedilen zincir'}</span>
          <button className="drawer__close" onClick={close} aria-label="Vurguyu kaldır">
            ×
          </button>
        </header>
        <span className="stamp" data-tone={meta.tone === 'plain' ? undefined : meta.tone}>
          {lp.classLabel}
        </span>
        <ol className="scenepath__chain">
          <li>{lp.nodes[0]?.label}</li>
          {lp.steps.map((s, i) => (
            <li key={`${s.edgeId}-${i}`}>
              {s.toLabel} <span className="muted small">· {s.outputState}</span>
            </li>
          ))}
        </ol>
        <p className="scenepath__note">
          {lp.companies.length > 0 && <>İşletmeler: {lp.companies.join(', ').replace(/\.$/, '')}. </>}
          {lp.classNote} Sahnede yalnızca Karabük maketinde temsil edilen adımlar çizilir; bir graf döngüsü fiziksel olarak doğrulanmış bir endüstriyel döngü değildir.
        </p>
      {plan.sceneMismatch.length > 0 && (
        <p className="scenepath__note circ__scenewarn" role="note">
          Sahne uyarısı: {plan.sceneMismatch.length} adım sahnede çizilemiyor — {plan.sceneMismatch.slice(0, 3).join('; ')}
          {plan.sceneMismatch.length > 3 ? '…' : ''}. Bu adımlar için sahnede bağlantı üretilmez.
        </p>
      )}
      <p className="scenepath__note">
        <span className="scenepath__key scenepath__key--active" aria-hidden /> aktif / aday · <span className="scenepath__key scenepath__key--blocked" aria-hidden /> bloklu (kritik veri
        eksik) · <span className="scenepath__key scenepath__key--sim" aria-hidden /> simülasyon
      </p>
        <button className="btn btn--small" onClick={() => setPanel('journey')}>
          Kaynak akışına dön
        </button>
      </aside>
    );
  }
  const r = f.alt.result;
  const alts = c.comparison?.alternatives ?? [];
  const used = r.allocations.filter((a) => (a.tonnes.value ?? 0) > 0);
  return (
    <aside className="scenepath" aria-label="Sahnede gösterilen kaynak tahsisi">
      <header className="scenepath__head">
        <span className="mono">
          Tahsis · {f.alt.label} · {f.alt.objectiveLabel}
        </span>
        <button className="drawer__close" onClick={close} aria-label="Vurguyu kaldır">
          ×
        </button>
      </header>
      <div className="seg seg--light" role="radiogroup" aria-label="Alternatif">
        {alts.map((a) => (
          <button key={a.label} role="radio" aria-checked={a.label === f.alt.label} disabled={a.status !== 'optimal'} onClick={() => c.selectAlt(a.label)} title={a.objectiveLabel}>
            {a.label}
          </button>
        ))}
      </div>
      <ul className="scenepath__alloc">
        {used.map((a) => (
          <li key={a.candidateId}>
            {a.facilityName}: <strong>{fmtQ(a.tonnes)}</strong> {a.shipments[0] && <span className="muted small">· {a.shipments[0].modeLabel}</span>}
          </li>
        ))}
        {(r.unallocated.value ?? 0) > 0 && <li>Tahsis edilmeyen: {fmtQ(r.unallocated)}</li>}
      </ul>
      <p className="scenepath__note">
        Net CO₂e azaltımı {fmtQ(r.indicators.netCo2e)} · net fayda {fmtQ(r.indicators.netBenefit)} · veri sınıfı <DataClassTag c={r.dataClass} />
        {r.simulationShare != null && r.simulationShare > 0 && <> · tahsisin %{fmtNum(r.simulationShare * 100)}’i simülasyon verisine dayanır</>}. Hat kalınlığı tahsis edilen tonajı
        gösterir; sahnedeki alıcı düğümleri temsilidir, aday tesislerin gerçek konumu harita üzerindedir.
      </p>
    {plan.sceneMismatch.length > 0 && (
      <p className="scenepath__note circ__scenewarn" role="note">
        Sahne uyarısı: {plan.sceneMismatch.length} adım sahnede çizilemiyor — {plan.sceneMismatch.slice(0, 3).join('; ')}
        {plan.sceneMismatch.length > 3 ? '…' : ''}. Bu adımlar için sahnede bağlantı üretilmez.
      </p>
    )}
    <p className="scenepath__note">
      <span className="scenepath__key scenepath__key--active" aria-hidden /> aktif / aday · <span className="scenepath__key scenepath__key--blocked" aria-hidden /> bloklu (kritik veri
      eksik) · <span className="scenepath__key scenepath__key--sim" aria-hidden /> simülasyon
    </p>
      <button className="btn btn--small" onClick={() => setPanel('journey')}>
        Optimizasyona dön
      </button>
    </aside>
  );
}
