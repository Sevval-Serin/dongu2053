import { geoMercator, geoPath, geoGraticule } from 'd3-geo';
import { feature, mesh, merge } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import topoJson from '../../data/geo/turkey-provinces.topo.json';

export const MAP_W = 1000;
export const MAP_H = 470;

type Props = { code: number };
const topo = topoJson as unknown as Topology<{ provinces: GeometryCollection<Props> }>;
const fc = feature(topo, topo.objects.provinces);

const projection = geoMercator().fitExtent(
  [
    [36, 46],
    [MAP_W - 36, MAP_H - 46],
  ],
  fc,
);
const path = geoPath(projection);

export interface ProvinceShape {
  code: number;
  d: string;
  centroid: [number, number];
  bounds: [[number, number], [number, number]];
  area: number;
}

export const SHAPES: ProvinceShape[] = fc.features.map((f) => ({
  code: f.properties!.code,
  d: path(f) ?? '',
  centroid: path.centroid(f) as [number, number],
  bounds: path.bounds(f) as [[number, number], [number, number]],
  area: path.area(f),
}));

export const SHAPE_BY_CODE = new Map(SHAPES.map((s) => [s.code, s]));

export const BORDERS = path(mesh(topo, topo.objects.provinces, (a, b) => a !== b)) ?? '';
export const COUNTRY = path(merge(topo, topo.objects.provinces.geometries as Parameters<typeof merge>[1])) ?? '';

/** Meridians / parallels every 2°, clipped to the sheet. */
export const GRATICULE = path(geoGraticule().step([2, 2]).extent([[24, 34], [46, 44]])()) ?? '';

export const TICKS = {
  lon: [26, 28, 30, 32, 34, 36, 38, 40, 42, 44].map((lon) => ({ label: `${lon}°D`, x: projection([lon, 40])![0] })),
  lat: [36, 38, 40, 42].map((lat) => ({ label: `${lat}°K`, y: projection([30, lat])![1] })),
};

/** Nearest province in an arrow-key direction, for keyboard navigation. */
export function neighbourInDirection(code: number, dir: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'): number {
  const from = SHAPE_BY_CODE.get(code);
  if (!from) return code;
  const [fx, fy] = from.centroid;
  const v = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[dir];
  let best = code;
  let bestScore = Infinity;
  for (const s of SHAPES) {
    if (s.code === code) continue;
    const dx = s.centroid[0] - fx;
    const dy = s.centroid[1] - fy;
    const along = dx * v[0] + dy * v[1];
    if (along <= 2) continue;
    const across = Math.abs(dx * v[1] - dy * v[0]);
    const score = along + across * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = s.code;
    }
  }
  return best;
}

/** viewBox that frames a province with breathing room, keeping the sheet aspect ratio. */
export function frameFor(code: number, padding = 2.6): [number, number, number, number] {
  const s = SHAPE_BY_CODE.get(code);
  if (!s) return [0, 0, MAP_W, MAP_H];
  const [[x0, y0], [x1, y1]] = s.bounds;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let w = Math.max(x1 - x0, 40) * padding;
  let h = Math.max(y1 - y0, 30) * padding;
  if (w / h > MAP_W / MAP_H) h = w / (MAP_W / MAP_H);
  else w = h * (MAP_W / MAP_H);
  return [cx - w / 2, cy - h / 2, w, h];
}

/** Project a WGS84 coordinate onto the map sheet (same Mercator fit as the province shapes). */
export function project(lon: number, lat: number): [number, number] | null {
  return (projection([lon, lat]) as [number, number] | null) ?? null;
}
