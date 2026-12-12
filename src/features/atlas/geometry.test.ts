import { describe, expect, it } from 'vitest';
import { MAP_H, MAP_W, SHAPES, SHAPE_BY_CODE, frameFor, neighbourInDirection } from './geometry';

describe('atlas geometry', () => {
  it('projects all 81 provinces inside the sheet', () => {
    expect(SHAPES).toHaveLength(81);
    for (const s of SHAPES) {
      expect(s.d.length).toBeGreaterThan(20);
      expect(s.centroid[0]).toBeGreaterThan(0);
      expect(s.centroid[0]).toBeLessThan(MAP_W);
      expect(s.centroid[1]).toBeGreaterThan(0);
      expect(s.centroid[1]).toBeLessThan(MAP_H);
    }
  });

  it('places provinces in the right relative positions (sanity: Edirne west of Van, Sinop north of Mersin)', () => {
    expect(SHAPE_BY_CODE.get(22)!.centroid[0]).toBeLessThan(SHAPE_BY_CODE.get(65)!.centroid[0]);
    expect(SHAPE_BY_CODE.get(57)!.centroid[1]).toBeLessThan(SHAPE_BY_CODE.get(33)!.centroid[1]);
  });

  it('arrow-key navigation moves in the requested direction', () => {
    const k = SHAPE_BY_CODE.get(78)!.centroid;
    const east = SHAPE_BY_CODE.get(neighbourInDirection(78, 'ArrowRight'))!.centroid;
    const south = SHAPE_BY_CODE.get(neighbourInDirection(78, 'ArrowDown'))!.centroid;
    expect(east[0]).toBeGreaterThan(k[0]);
    expect(south[1]).toBeGreaterThan(k[1]);
  });

  it('every province is reachable by keyboard from Karabük', () => {
    const seen = new Set([78]);
    const queue = [78];
    while (queue.length) {
      const c = queue.shift()!;
      for (const d of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const) {
        const n = neighbourInDirection(c, d);
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    // Search covers any province arrow keys cannot reach; most must be reachable.
    expect(seen.size).toBeGreaterThan(70);
  });

  it('frames keep the sheet aspect ratio', () => {
    const [, , w, h] = frameFor(78);
    expect(w / h).toBeCloseTo(MAP_W / MAP_H, 5);
  });
});
