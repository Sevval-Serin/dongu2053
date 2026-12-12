import { useMemo } from 'react';
import { MATERIAL_BY_ID } from '../../data/materials';
import { PILOT_PROVINCE_CODE } from '../../data/provinces';
import { STATUS_META, fmtKm, fmtPts, type DiscoverResponse } from '../../services/match';
import { useMatch } from '../../state/match';
import { useApp } from '../../state/store';
import { SHAPE_BY_CODE } from './geometry';
import { buildMatchGeometry } from './matchGeometry';

const STATUS_COLOR = { eligible: 'var(--ok)', conditional: 'var(--warn)', insufficient_data: 'var(--unknown)', excluded: 'var(--bad)' } as const;

/** SVG layer inside the Turkey map: source pulse, candidate provinces, verified facility markers, schematic arcs. */
export function MatchLayer({ d, scale }: { d: DiscoverResponse; scale: number }) {
  const { selected, select } = useMatch();
  const geom = useMemo(() => buildMatchGeometry(d), [d]);
  const color = MATERIAL_BY_ID[d.material.id].color;
  return (
    <g className="mlayer" aria-label="Eşleştirme sonuçları: şematik aday bağlantılar">
      {geom.provinces.map((code) => {
        const s = SHAPE_BY_CODE.get(code);
        return s ? <path key={`p-${code}`} d={s.d} className="mlayer__prov" style={{ stroke: color }} /> : null;
      })}
      {geom.links
        .filter((g) => !g.sameSite)
        .map((g) => {
          const active = selected === g.link.candidateId;
          const path = `M${g.from[0]},${g.from[1]} Q${g.ctrl[0]},${g.ctrl[1]} ${g.to[0]},${g.to[1]}`;
          return (
            <g key={`l-${g.link.candidateId}`} className={`mlayer__link mlayer__link--${g.link.status}${active ? ' is-active' : ''}`}>
              <path d={path} className="mlayer__arc-under" />
              <path d={path} className="mlayer__arc" style={{ stroke: STATUS_COLOR[g.link.status] }} />
            </g>
          );
        })}
      {geom.source && (
        <g transform={`translate(${geom.source[0]} ${geom.source[1]}) scale(${scale})`} className="mlayer__src" pointerEvents="none">
          <circle r="16" className="mlayer__pulse" style={{ stroke: color }} />
          <circle r="5" fill={color} stroke="#0f0e0d" strokeWidth="1.5" />
        </g>
      )}
      {geom.links.map((g) => {
        const active = selected === g.link.candidateId;
        const label = d.candidates.find((c) => c.candidateId === g.link.candidateId)?.facility.name ?? g.link.facilityId;
        return (
          <g
            key={`m-${g.link.candidateId}`}
            className={`mlayer__marker${active ? ' is-active' : ''}${g.approximate ? ' is-approx' : ''}`}
            transform={`translate(${g.to[0]} ${g.to[1]}) scale(${scale})`}
            role="button"
            tabIndex={0}
            aria-label={`${label} — ${STATUS_META[g.link.status].label}. ${g.link.label}`}
            onClick={(e) => {
              e.stopPropagation();
              select(g.link.candidateId);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                select(g.link.candidateId);
              }
            }}
          >
            <circle r="12" className="mlayer__hit" />
            {g.sameSite ? (
              <circle r="9" className="mlayer__same" style={{ stroke: STATUS_COLOR[g.link.status] }} />
            ) : g.approximate ? (
              <circle r="6" className="mlayer__ring" style={{ stroke: STATUS_COLOR[g.link.status] }} />
            ) : (
              <rect x="-4.5" y="-4.5" width="9" height="9" transform="rotate(45)" style={{ fill: STATUS_COLOR[g.link.status] }} className="mlayer__site" />
            )}
            <text x="10" y={g.sameSite ? 18 : -8} className="mlayer__label">
              {g.link.rank != null ? `${g.link.rank} · ` : ''}
              {label.split(' — ')[0].replace(/ Çimento Fabrikası| Entegre Demir-Çelik Tesisi/, '')}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** HTML banner + selected-candidate card over the atlas. */
export function MatchPanel({ d, onHide }: { d: DiscoverResponse; onHide(): void }) {
  const { selected, select } = useMatch();
  const { setPanel, setStage } = useApp();
  const mat = MATERIAL_BY_ID[d.material.id];
  const c = d.candidates.find((x) => x.candidateId === selected);
  const back = () => {
    setPanel('journey');
    setStage(2);
    window.location.hash = `#/il/${PILOT_PROVINCE_CODE}`;
  };
  return (
    <div className="mpanel" role="region" aria-label="Eşleştirme sonuçları">
      <header className="mpanel__head">
        <span className="swatch" style={{ background: mat.color }} />
        <div>
          <strong>{d.material.name}</strong>
          <span className="mono mpanel__sub">
            {d.candidates.length} gerçek aday · kaynak {d.source.name.split(' ')[0]}
          </span>
        </div>
        <button className="drawer__close" onClick={onHide} aria-label="Eşleştirme katmanını gizle">
          ×
        </button>
      </header>
      <p className="mpanel__note">Çizgiler şematik aday ilişkileridir; gerçek rota veya gerçekleşmiş malzeme transferi değildir. ◇ doğrulanmış saha · ○ yalnızca il.</p>
      {c ? (
        <div className="mpanel__card">
          <div className="mpanel__row">
            <span className="mono">{String(c.rank ?? '—').padStart(2, '0')}</span>
            <strong>{c.facility.name}</strong>
            <span className="stamp" data-tone={STATUS_META[c.status].tone}>
              {STATUS_META[c.status].label}
            </span>
          </div>
          <p className="mpanel__why">{c.explanation.whyRecommended}</p>
          <dl className="mpanel__facts">
            <div>
              <dt>Skor</dt>
              <dd>
                {c.score ? `${fmtPts(c.score.score, 0)}/100` : '—'} <span className="muted">· kapsam %{c.score ? Math.round(c.score.coverage * 100) : 0}</span>
              </dd>
            </div>
            <div>
              <dt>Kuş uçuşu</dt>
              <dd>{c.logistics.distanceBasis === 'same_site' ? 'aynı saha' : fmtKm(c.logistics.distanceKm)}</dd>
            </div>
            <div>
              <dt>Kapasite</dt>
              <dd>{c.explanation.capacityKnown ? 'biliniyor' : 'bilinmiyor'}</dd>
            </div>
          </dl>
          {c.pretreatment.some((p) => p.status !== 'done') && (
            <p className="mpanel__pre">Ön işlem: {c.pretreatment.filter((p) => p.status !== 'done').map((p) => p.step).join(', ')}</p>
          )}
        </div>
      ) : (
        <p className="mpanel__note">Gerekçesini görmek için haritadaki bir tesise tıklayın.</p>
      )}
      <div className="mpanel__list">
        {d.candidates.map((x) => (
          <button key={x.candidateId} className={`mpanel__item${x.candidateId === selected ? ' is-active' : ''}`} onClick={() => select(x.candidateId)}>
            <span className="mono">{x.rank}</span> {x.facility.name.split(' — ')[0]}
          </button>
        ))}
      </div>
      <button className="btn btn--primary btn--small" onClick={back}>
        Karabük’te analize dön
      </button>
    </div>
  );
}
