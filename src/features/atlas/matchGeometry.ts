import type { DiscoverResponse, MapLink } from '../../services/match';
import { SHAPE_BY_CODE, project } from './geometry';

/**
 * Map geometry for a match result. Built ONLY from `mapLinks` returned by the match engine: no link, marker or
 * province highlight exists without an engine candidate behind it. Simulated buyers have no map links (no location).
 */
export interface MapLinkGeom {
  link: MapLink;
  from: [number, number];
  to: [number, number];
  /** quadratic control point (schematic arc, not a route) */
  ctrl: [number, number];
  /** target placed at the province centroid because the site coordinate is not verified */
  approximate: boolean;
  sameSite: boolean;
}

export interface MatchMapGeom {
  source: [number, number] | null;
  sourceProvince: number | null;
  links: MapLinkGeom[];
  provinces: number[];
}

export function buildMatchGeometry(d: DiscoverResponse | null): MatchMapGeom {
  if (!d) return { source: null, sourceProvince: null, links: [], provinces: [] };
  const srcLoc = d.source.location;
  const srcProv = d.source.provinceCode;
  const source = srcLoc ? project(srcLoc.lon, srcLoc.lat) : srcProv ? (SHAPE_BY_CODE.get(srcProv)?.centroid ?? null) : null;
  const links: MapLinkGeom[] = [];
  for (const l of d.mapLinks) {
    const from = l.fromPoint ? project(l.fromPoint.lon, l.fromPoint.lat) : source;
    let to: [number, number] | null = null;
    let approximate = false;
    if (l.toPoint) to = project(l.toPoint.lon, l.toPoint.lat);
    else if (l.toProvinceCode) {
      to = SHAPE_BY_CODE.get(l.toProvinceCode)?.centroid ?? null;
      approximate = true;
    }
    if (!from || !to) continue;
    const sameSite = l.targetPrecision === 'same_site';
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(60, len * 0.28);
    const ctrl: [number, number] = [(from[0] + to[0]) / 2 - (dy / len) * bend, (from[1] + to[1]) / 2 + (dx / len) * bend];
    links.push({ link: l, from, to, ctrl, approximate, sameSite });
  }
  const provinces = [...new Set(d.mapLinks.map((l) => l.toProvinceCode).filter((c): c is number => c != null))];
  return { source, sourceProvince: srcProv, links, provinces };
}

/** viewBox framing the source and every candidate of a match (keeps the sheet aspect ratio); null = whole country. */
export function frameForMatch(g: MatchMapGeom, mapW: number, mapH: number, narrow = false): [number, number, number, number] | null {
  const pts = [g.source, ...g.links.map((l) => l.to)].filter((p): p is [number, number] => p !== null);
  if (pts.length < 2) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  let w = Math.max(Math.max(...xs) - Math.min(...xs), 90) * 2.2;
  let h = Math.max(Math.max(...ys) - Math.min(...ys), 60) * 2.2;
  if (w / h > mapW / mapH) h = w / (mapW / mapH);
  else w = h * (mapW / mapH);
  if (w >= mapW) return null;
  // leave room for the result panel on the right (desktop) or the bottom sheet (phones)
  return narrow ? [cx - w / 2, cy - h * 0.3, w, h] : [cx - w * 0.38, cy - h / 2, w, h];
}
