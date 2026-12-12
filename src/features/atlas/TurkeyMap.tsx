import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MaterialId, MaterialRoleKind } from '../../domain/models';
import { PROFILE_BY_CODE } from '../../data/facilities';
import { MATERIALS } from '../../data/materials';
import { PILOT_PROVINCE_CODE, PROVINCE_BY_CODE } from '../../data/provinces';
import { useReducedMotion } from '../../ui/useMedia';
import { BORDERS, COUNTRY, GRATICULE, MAP_H, MAP_W, SHAPES, SHAPE_BY_CODE, TICKS, neighbourInDirection } from './geometry';

type VB = [number, number, number, number];
const FULL: VB = [0, 0, MAP_W, MAP_H];

export function roleFor(code: number, m: MaterialId | null): MaterialRoleKind | null {
  if (!m) return null;
  return PROFILE_BY_CODE.get(code)?.materialRoles[m]?.role ?? 'no-data';
}

function useAnimatedViewBox(target: VB, duration: number) {
  const [vb, setVb] = useState<VB>(target);
  const current = useRef<VB>(target);
  useEffect(() => {
    const from = current.current;
    if (duration <= 0) {
      current.current = target;
      setVb(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const k = ease(t);
      const next = from.map((v, i) => v + (target[i] - v) * k) as VB;
      current.current = next;
      setVb(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.join(','), duration]);
  return vb;
}

interface Props {
  material: MaterialId | null;
  focusCode: number | null;
  /** viewBox to frame (null = whole country). */
  frame: VB | null;
  dimOthers: boolean;
  onHover(code: number | null, clientXY?: [number, number]): void;
  onSelect(code: number): void;
  /** Phase 04: match-result layer drawn in map coordinates (receives the marker scale of the current zoom). */
  overlay?: (markerScale: number) => ReactNode;
}

export function TurkeyMap({ material, focusCode, frame, dimOthers, onHover, onSelect, overlay }: Props) {
  const reduced = useReducedMotion();
  const vb = useAnimatedViewBox(frame ?? FULL, reduced ? 0 : 1100);
  const [kbFocus, setKbFocus] = useState<number>(PILOT_PROVINCE_CODE);
  const [hover, setHover] = useState<number | null>(null);
  const refs = useRef(new Map<number, SVGPathElement>());
  const zoomed = frame !== null;
  const mat = material ? MATERIALS.find((m) => m.id === material)! : null;

  const handleKey = useCallback(
    (e: React.KeyboardEvent, code: number) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(code);
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const next = neighbourInDirection(code, e.key);
        setKbFocus(next);
        refs.current.get(next)?.focus();
      }
    },
    [onSelect],
  );

  // The lifted highlight is drawn as a separate, non-interactive overlay: province paths keep a fixed DOM order
  // (re-ordering nodes under the pointer would swallow clicks).
  const lifted = useMemo(() => {
    const code = hover ?? (focusCode && !zoomed ? focusCode : null);
    return code ? SHAPE_BY_CODE.get(code)! : null;
  }, [hover, focusCode, zoomed]);

  const pilot = SHAPE_BY_CODE.get(PILOT_PROVINCE_CODE)!;
  const markerScale = vb[2] / MAP_W;

  return (
    <svg
      className={`map${zoomed ? ' map--zoomed' : ''}${material ? ' map--filtered' : ''}`}
      viewBox={vb.join(' ')}
      preserveAspectRatio="xMidYMid meet"
      role="group"
      aria-label="Türkiye il haritası. Ok tuşları ile iller arasında gezinin, Enter ile açın."
    >
      <defs>
        <pattern id="dots" width="5" height="5" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.45" fill="#ece5d6" opacity="0.16" />
        </pattern>
        {MATERIALS.map((m) => (
          <pattern key={m.id} id={`hatch-${m.id}`} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" fill="#1e1c19" />
            <line x1="0" y1="0" x2="0" y2="4" stroke={m.color} strokeWidth="1.6" />
          </pattern>
        ))}
        <linearGradient id="plinth" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#2b2824" />
          <stop offset="1" stopColor="#0b0a09" />
        </linearGradient>
        <radialGradient id="pilot-glow">
          <stop offset="0" stopColor="#ff6b2c" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ff6b2c" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Sheet: graticule and coordinate ticks */}
      <path d={GRATICULE} className="map__graticule" />
      {!zoomed && (
        <g className="map__ticks" aria-hidden>
          {TICKS.lon.map((t) => (
            <text key={t.label} x={t.x} y={MAP_H - 10} textAnchor="middle">
              {t.label}
            </text>
          ))}
          {TICKS.lat.map((t) => (
            <text key={t.label} x={8} y={t.y + 3}>
              {t.label}
            </text>
          ))}
        </g>
      )}

      {/* Maquette plinth: stacked offsets give the plate its thickness */}
      <g aria-hidden>
        {[7, 6, 5, 4, 3, 2, 1].map((i) => (
          <path key={i} d={COUNTRY} transform={`translate(0 ${i * 1.05})`} fill={i > 5 ? '#090807' : 'url(#plinth)'} />
        ))}
      </g>

      <g className="map__provinces">
        {SHAPES.map((s) => {
          const role = roleFor(s.code, material);
          const isPilot = s.code === PILOT_PROVINCE_CODE;
          const isHover = hover === s.code;
          const isFocus = focusCode === s.code;
          const name = PROVINCE_BY_CODE.get(s.code)!.name;
          let fill = isPilot && !material ? 'var(--prov-pilot)' : 'var(--prov-base)';
          if (role === 'producer' || role === 'producer-and-user') fill = mat!.color;
          else if (role === 'potential-user') fill = `url(#hatch-${material})`;
          const cls = [
            'prov',
            isPilot && 'prov--pilot',
            isHover && 'prov--hover',
            isFocus && 'prov--focus',
            role && `prov--${role}`,
            dimOthers && !isFocus && 'prov--dim',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <path
              key={s.code}
              ref={(el) => {
                if (el) refs.current.set(s.code, el);
              }}
              d={s.d}
              className={cls}
              style={{ fill }}
              tabIndex={s.code === kbFocus ? 0 : -1}
              role="button"
              aria-label={`${name}${isPilot ? ' — pilot il' : ' — keşif modu'}`}
              onPointerEnter={(e) => {
                setHover(s.code);
                onHover(s.code, [e.clientX, e.clientY]);
              }}
              onPointerMove={(e) => onHover(s.code, [e.clientX, e.clientY])}
              onPointerLeave={() => {
                setHover(null);
                onHover(null);
              }}
              onFocus={() => {
                setKbFocus(s.code);
                setHover(s.code);
                const r = refs.current.get(s.code)?.getBoundingClientRect();
                onHover(s.code, r ? [r.left + r.width / 2, r.top + r.height / 2] : undefined);
              }}
              onBlur={() => {
                setHover(null);
                onHover(null);
              }}
              onClick={() => onSelect(s.code)}
              onKeyDown={(e) => handleKey(e, s.code)}
            />
          );
        })}
        {material &&
          SHAPES.filter((s) => roleFor(s.code, material) === 'producer-and-user').map((s) => (
            <path key={`pu-${s.code}`} d={s.d} fill={`url(#hatch-${material})`} opacity={0.55} pointerEvents="none" />
          ))}
      </g>

      <path d={COUNTRY} fill="url(#dots)" pointerEvents="none" />
      {/* Province borders: a dark groove under a light hairline keeps each boundary legible on dark and coloured fills. */}
      <path d={BORDERS} className="map__borders" />
      <path d={BORDERS} className="map__borders-hl" />
      <path d={COUNTRY} className="map__coast" />

      {lifted && (
        <g pointerEvents="none" aria-hidden>
          <path d={lifted.d} className="map__lift-shadow" />
          <path d={lifted.d} className="map__lift" />
        </g>
      )}

      {overlay?.(markerScale)}

      {/* Pilot marker */}
      <g className="map__pilot" transform={`translate(${pilot.centroid[0]} ${pilot.centroid[1]}) scale(${markerScale})`} pointerEvents="none" aria-hidden>
        <circle r="26" fill="url(#pilot-glow)" />
        <circle r="9" className="map__pilot-ring" />
        <circle r="3.2" fill="#ff6b2c" />
        {!zoomed && (
          <g className="map__pilot-label">
            <line x1="4" y1="-4" x2="34" y2="-34" />
            <line x1="34" y1="-34" x2="118" y2="-34" />
            <text x="36" y="-40">KARABÜK</text>
            <text x="36" y="-23" className="sub">PİLOT · 78</text>
          </g>
        )}
      </g>
    </svg>
  );
}
