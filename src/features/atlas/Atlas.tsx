import { useEffect, useMemo, useRef, useState } from 'react';
import type { MaterialId } from '../../domain/models';
import { MATERIALS, SECTOR_LABEL } from '../../data/materials';
import { PENDING_USER_SECTORS, PROFILE_BY_CODE, PROFILES } from '../../data/facilities';
import { PILOT_PROVINCE_CODE, PROVINCE_BY_CODE, REGION_LABEL } from '../../data/provinces';
import { useApp } from '../../state/store';
import { useNarrow } from '../../ui/useMedia';
import { MAP_H, MAP_W, SHAPE_BY_CODE, frameFor } from './geometry';
import { buildMatchGeometry, frameForMatch } from './matchGeometry';
import { TurkeyMap, roleFor } from './TurkeyMap';
import { ProvinceSearch } from './ProvinceSearch';
import { MatchLayer, MatchPanel } from './MatchLayer';
import { useMatch } from '../../state/match';
import './atlas.css';

const ROLE_LABEL = {
  producer: 'Üretici profili',
  'potential-user': 'Potansiyel kullanıcı',
  'producer-and-user': 'Üretici ve potansiyel kullanıcı',
  'no-data': 'Veri yok',
} as const;

export function Atlas({ onSelect }: { onSelect(code: number): void }) {
  const { view, transitioning, materialFilter, setMaterialFilter } = useApp();
  const narrow = useNarrow();
  const [tip, setTip] = useState<{ code: number; x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const provinceCode = view.name === 'province' ? view.code : null;
  const isPilotOpen = provinceCode === PILOT_PROVINCE_CODE;

  // Phase 04: the map reacts to the real match result (engine output only).
  const match = useMatch((s) => s.result);
  const [hiddenMatch, setHiddenMatch] = useState<string | null>(null);
  const atlasMode = view.name === 'atlas' && transitioning === null;
  const showMatch = atlasMode && match !== null && hiddenMatch !== match.matchId;
  const matchFrame = useMemo(() => (showMatch && match ? frameForMatch(buildMatchGeometry(match), MAP_W, MAP_H, narrow) : null), [showMatch, match, narrow]);

  const frame = useMemo(() => {
    if (matchFrame) return matchFrame;
    if (transitioning !== null) return frameFor(transitioning, transitioning === PILOT_PROVINCE_CODE ? 1.5 : 2.2);
    if (provinceCode === null) return null;
    if (isPilotOpen) return frameFor(provinceCode, 1.5);
    const f = frameFor(provinceCode, narrow ? 2.4 : 3.6);
    if (narrow) return [f[0], f[1] + f[3] * 0.22, f[2], f[3]] as typeof f; // sheet at the bottom
    return [f[0] + f[2] * 0.2, f[1], f[2], f[3]] as typeof f; // sheet on the right
  }, [matchFrame, transitioning, provinceCode, isPilotOpen, narrow]);

  const counts = useMemo(() => {
    if (!materialFilter) return null;
    const c = { producer: 0, user: 0 };
    for (const p of PROFILES) {
      const r = roleFor(p.provinceCode, materialFilter);
      if (r === 'producer' || r === 'producer-and-user') c.producer++;
      if (r === 'potential-user' || r === 'producer-and-user') c.user++;
    }
    return c;
  }, [materialFilter]);

  const tipProvince = tip ? PROVINCE_BY_CODE.get(tip.code) : null;
  const tipProfile = tip ? PROFILE_BY_CODE.get(tip.code) : null;
  const tipRole = tip && materialFilter ? roleFor(tip.code, materialFilter) : null;

  const rootRect = root.current?.getBoundingClientRect();

  // On phones the map pans horizontally; start centred on the pilot province.
  const mapBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = mapBox.current;
    if (!el || !narrow || !atlasMode) return;
    const x = SHAPE_BY_CODE.get(PILOT_PROVINCE_CODE)!.centroid[0] / MAP_W;
    el.scrollLeft = x * el.scrollWidth - el.clientWidth / 2;
  }, [narrow, atlasMode]);

  return (
    <div className={`atlas${atlasMode ? '' : ' atlas--away'}`} ref={root}>
      <header className="atlas__brand">
        <h1 className="wordmark">
          DÖNGÜ<span>2053</span>
        </h1>
        <p className="atlas__slogan">Sanayinin atığı, geleceğin ham maddesi.</p>
        <p className="atlas__lede">Türkiye’nin yapay zekâ destekli endüstriyel kaynak ağı</p>
      </header>

      <div className="atlas__search">
        <ProvinceSearch onPick={onSelect} />
      </div>

      <div className="atlas__map" ref={mapBox}>
        <TurkeyMap
          material={materialFilter}
          focusCode={provinceCode ?? transitioning}
          frame={frame}
          dimOthers={provinceCode !== null && !isPilotOpen}
          onHover={(code, xy) => {
            if (!atlasMode || code === null || !xy) return setTip(null);
            setTip({ code, x: xy[0], y: xy[1] });
          }}
          onSelect={onSelect}
          overlay={showMatch && match ? (scale) => <MatchLayer d={match} scale={scale} /> : undefined}
        />
      </div>

      {tip && tipProvince && rootRect && atlasMode && (
        <div
          className="maptip"
          style={{
            left: Math.min(tip.x - rootRect.left + 16, rootRect.width - 250),
            top: Math.max(tip.y - rootRect.top - 12, 8),
          }}
          role="status"
        >
          <div className="maptip__name">
            <span className="mono">{String(tipProvince.code).padStart(2, '0')}</span> {tipProvince.name}
          </div>
          <div className="maptip__sectors">
            {tipProfile ? tipProfile.sectors.map((s) => SECTOR_LABEL[s]).join(' · ') : `${REGION_LABEL[tipProvince.region]} · sektör verisi henüz yok`}
          </div>
          {tipRole && (
            <div className="maptip__role">
              <span className="swatch" style={{ background: MATERIALS.find((m) => m.id === materialFilter)!.color, opacity: tipRole === 'no-data' ? 0.2 : 1 }} />
              {ROLE_LABEL[tipRole]}
            </div>
          )}
          <div className={`maptip__mode mono${tipProvince.code === PILOT_PROVINCE_CODE ? ' is-pilot' : ''}`}>
            {tipProvince.code === PILOT_PROVINCE_CODE ? 'Pilot · aktif analiz' : 'Keşif modu'}
          </div>
        </div>
      )}

      {showMatch && match && <MatchPanel d={match} onHide={() => setHiddenMatch(match.matchId)} />}
      {atlasMode && match && !showMatch && (
        <button className="btn btn--small mpanel__show" onClick={() => setHiddenMatch(null)}>
          Eşleştirme sonuçlarını göster
        </button>
      )}

      <footer className="atlas__dock">
        <div className="filter" role="radiogroup" aria-label="Malzeme filtresi">
          <span className="filter__label mono">Malzeme</span>
          {MATERIALS.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={materialFilter === m.id}
              className="filter__btn"
              onClick={() => setMaterialFilter(materialFilter === m.id ? null : (m.id as MaterialId))}
            >
              <span className="swatch" style={{ background: m.color }} />
              {m.name}
            </button>
          ))}
        </div>
        {materialFilter && counts && (
          <div className="legend" aria-live="polite">
            <span className="legend__item">
              <span className="swatch" style={{ background: MATERIALS.find((m) => m.id === materialFilter)!.color }} /> Üretim profili · {counts.producer} il
            </span>
            <span className="legend__item">
              <span className="swatch swatch--hatch" style={{ color: MATERIALS.find((m) => m.id === materialFilter)!.color }} /> Kaynaklı potansiyel kullanıcı · {counts.user} il
            </span>
            <span className="legend__item">
              <span className="swatch" style={{ background: 'var(--prov-base)', outline: '1px solid var(--line)' }} /> Veri yok — üretim yok anlamına gelmez
            </span>
            <span className="legend__note">{PENDING_USER_SECTORS[materialFilter]}</span>
          </div>
        )}
      </footer>

      <aside className="titleblock" aria-label="Pafta bilgisi">
        <div className="titleblock__row titleblock__row--head">
          <span className="mono">Pafta 01</span>
          <span>Türkiye Endüstriyel Kaynak Atlası</span>
        </div>
        <div className="titleblock__grid">
          <span className="mono">Kapsam</span>
          <span>81 il · 1 pilot · 80 keşif</span>
          <span className="mono">Malzeme</span>
          <span>YF cürufu · Çelikhane cürufu · Tufal</span>
          <span className="mono">Sınırlar</span>
          <span>Natural Earth 1:10m (kamu malı) · Mercator</span>
          <span className="mono">Faz</span>
          <span>04 — Endüstriyel eşleştirme zekâsı · Aralık 2026</span>
        </div>
      </aside>
    </div>
  );
}
