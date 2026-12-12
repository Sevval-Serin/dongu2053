import { Suspense, lazy, useCallback, useEffect, useRef } from 'react';
import { Atlas } from './features/atlas/Atlas';
import { ProvincePanel } from './features/province/ProvincePanel';
import { PILOT_PROVINCE_CODE, PROVINCE_BY_CODE } from './data/provinces';
import { useApp } from './state/store';
import { useData } from './state/data';
import { useReducedMotion } from './ui/useMedia';

const KarabukView = lazy(() => import('./features/karabuk/KarabukView'));

function parseHash(): number | null {
  const m = /^#\/il\/(\d{1,2})$/.exec(window.location.hash);
  const code = m ? Number(m[1]) : null;
  return code && PROVINCE_BY_CODE.has(code) ? code : null;
}

export default function App() {
  const { view, transitioning, openProvince, backToAtlas, setTransitioning } = useApp();
  const reduced = useReducedMotion();
  const timer = useRef<number | undefined>(undefined);

  // Data layer: try the FastAPI backend once; fall back to the bundled knowledge base (offline demo) if unreachable.
  useEffect(() => {
    void useData.getState().init();
  }, []);

  // Deep links: #/il/78
  useEffect(() => {
    const sync = () => {
      const code = parseHash();
      if (code) openProvince(code);
      else backToAtlas();
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [openProvince, backToAtlas]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('.search__input')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const select = useCallback(
    (code: number) => {
      if (code === PILOT_PROVINCE_CODE) void import('./features/karabuk/KarabukView'); // warm the chunk during the zoom
      window.clearTimeout(timer.current);
      const go = () => {
        window.location.hash = `#/il/${code}`;
      };
      if (reduced || view.name === 'province') return go();
      setTransitioning(code);
      timer.current = window.setTimeout(go, code === PILOT_PROVINCE_CODE ? 1150 : 650);
    },
    [reduced, view.name, setTransitioning],
  );

  const close = useCallback(() => {
    window.location.hash = '';
  }, []);

  const code = view.name === 'province' ? view.code : null;

  return (
    <main className="app">
      <Atlas onSelect={select} />

      {code !== null && code !== PILOT_PROVINCE_CODE && (
        <ProvincePanel key={code} code={code} onClose={close} onOpenPilot={() => select(PILOT_PROVINCE_CODE)} />
      )}

      {transitioning === PILOT_PROVINCE_CODE && <div className="curtain" aria-hidden />}

      {code === PILOT_PROVINCE_CODE && (
        <Suspense fallback={<div className="curtain curtain--hold" role="status">Karabük yükleniyor…</div>}>
          <KarabukView onExit={close} />
        </Suspense>
      )}
    </main>
  );
}
