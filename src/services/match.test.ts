import { describe, expect, it } from 'vitest';
import { DEMO_PASSPORTS } from '../data/demo';
import { buildMatchGeometry } from '../features/atlas/matchGeometry';
import { SHAPE_BY_CODE, project } from '../features/atlas/geometry';
import { SAMPLES } from '../knowledge';
import { sampleToPassport } from '../knowledge/samples';
import type { DiscoverResponse, MapLink } from './match';
import { passportToMatchInput } from './match';

const link = (over: Partial<MapLink>): MapLink => ({
  candidateId: 'f:bfs-cement',
  facilityId: 'f',
  routeId: 'bfs-cement',
  status: 'conditional',
  rank: 1,
  fromPoint: { lat: 41.18, lon: 32.63 },
  toPoint: { lat: 41.64, lon: 32.31 },
  fromProvinceCode: 78,
  toProvinceCode: 74,
  targetPrecision: 'site',
  schematic: true,
  label: 'Şematik aday bağlantı',
  ...over,
});

const result = (mapLinks: MapLink[]) =>
  ({
    source: { facilityId: 'kardemir', name: 'KARDEMİR', provinceCode: 78, location: { lat: 41.18, lon: 32.63 }, note: null },
    mapLinks,
  }) as unknown as DiscoverResponse;

describe('passport → match engine input', () => {
  it('sends a literature sample by id and keeps its origin', () => {
    const s = SAMPLES.find((x) => x.materialId === 'bfs')!;
    const p = sampleToPassport(s);
    const input = passportToMatchInput(p);
    expect(input.origin).toBe('literature-sample');
    expect('sampleId' in input && input.sampleId).toBe(s.id);
    expect(input.quantity).toBeNull(); // literature samples carry no plant quantity
  });

  it('marks demo passports as demo and passes their (simulated) quantity', () => {
    const input = passportToMatchInput(DEMO_PASSPORTS.bfs);
    expect(input.origin).toBe('demo');
    expect(input.quantity?.unit).toBe('t/ay');
    expect(input.quantity?.provenance).toBe('SIMULATED');
  });
});

describe('map links come only from the match engine output (scenario 12)', () => {
  it('draws nothing without a result or without links', () => {
    expect(buildMatchGeometry(null).links).toHaveLength(0);
    expect(buildMatchGeometry(result([])).links).toHaveLength(0);
    expect(buildMatchGeometry(result([])).provinces).toHaveLength(0);
  });

  it('one geometry per engine link; verified sites are projected, unverified ones fall back to the province centroid', () => {
    const g = buildMatchGeometry(
      result([link({}), link({ candidateId: 'k:bfs-cement', facilityId: 'k', toPoint: null, toProvinceCode: 78, targetPrecision: 'province_only' })]),
    );
    expect(g.links.map((x) => x.link.candidateId)).toEqual(['f:bfs-cement', 'k:bfs-cement']);
    expect(g.links[0].to).toEqual(project(32.31, 41.64));
    expect(g.links[0].approximate).toBe(false);
    expect(g.links[1].to).toEqual(SHAPE_BY_CODE.get(78)!.centroid);
    expect(g.links[1].approximate).toBe(true);
    expect(g.provinces.sort()).toEqual([74, 78]);
    expect(g.links.every((x) => x.link.schematic)).toBe(true);
  });

  it('updates when the engine output changes', () => {
    const a = buildMatchGeometry(result([link({})]));
    const b = buildMatchGeometry(result([link({ candidateId: 'o:bfs-cement', facilityId: 'o', toPoint: { lat: 40.76, lon: 31.78 }, toProvinceCode: 14 })]));
    expect(a.links[0].link.facilityId).toBe('f');
    expect(b.links[0].link.facilityId).toBe('o');
    expect(b.provinces).toEqual([14]);
  });
});
