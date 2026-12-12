import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../../state/store';
import { hasWebGL, prefersLightMode } from '../../ui/useMedia';
import Scheme2D from './Scheme2D';
import { NodeDrawer } from './NodeDrawer';
import { NetworkPanel } from './NetworkPanel';
import { Journey } from '../journey/Journey';
import { EVIDENCE_LABEL } from './flowPlan';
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

export default function KarabukView({ onExit }: { onExit(): void }) {
  const { render, setRender, panel, setPanel, selectedNode, selectNode, stage } = useApp();
  const [webgl] = useState(hasWebGL);

  useEffect(() => {
    setRender(prefersLightMode() ? '2d' : '3d');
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
        <button className="btn btn--ghost btn--small" onClick={onExit}>
          ← Türkiye
        </button>
        <div className="karabuk__title">
          <span className="mono karabuk__code">78 · Pilot</span>
          <h2>Karabük</h2>
          <p>Endüstriyel kaynak ekosistemi — stilize model</p>
        </div>
      </header>

      <div className="karabuk__tools">
        <div className="seg" role="radiogroup" aria-label="Görünüm">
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
          Ana üretim hattı
        </div>
      </aside>

      {panel === 'none' && (
        <div className="karabuk__actions">
          <button className="btn btn--primary" onClick={() => setPanel('journey')}>
            Malzeme Analiz Et <span aria-hidden>→</span>
          </button>
          <button className="btn" onClick={() => setPanel('network')}>
            Kaynak Ağını Keşfet
          </button>
        </div>
      )}

      {panel === 'network' && <NetworkPanel onClose={() => setPanel('none')} />}

      {panel === 'journey-min' && (
        <button className="journey-pill btn" onClick={() => setPanel('journey')}>
          Analize dön · <span className="mono">{stage + 1}/5</span>
        </button>
      )}

      {panel === 'journey' && <Journey onClose={() => setPanel('none')} />}

      {selectedNode && <NodeDrawer id={selectedNode} onClose={() => selectNode(null)} />}
    </section>
  );
}
