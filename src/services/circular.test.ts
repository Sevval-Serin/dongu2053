import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_PASSPORTS } from '../data/demo';
import { KARABUK_NETWORK } from '../data/karabuk-network';
import { loopsToFlows } from '../features/karabuk/flowPlan';
import { useCircular, selectedAlternative } from '../state/circular';
import { circularApi, circularBody, fmtQ, sceneAllocation, type Allocation, type CompareResponse, type DiscoveredLoop, type Q } from './circular';

const passport = DEMO_PASSPORTS.bfs;
const opts = { ruleset: 'reference' as const, buyerSpec: {} };
const q = (value: number | null, unit = 't/ay', dataClass: Q['dataClass'] = 'SIMULATED'): Q => ({ value, unit, dataClass });

// Two consecutive edges of the bundled Karabük scene, so the scene mapping is tested against the real graph.
const e1 = KARABUK_NETWORK.edges[0];
const e2 = KARABUK_NETWORK.edges.find((e) => e.from === e1.to) ?? KARABUK_NETWORK.edges[1];

const loop = (over: Partial<DiscoveredLoop> = {}): DiscoveredLoop =>
  ({
    loopId: 'L1',
    kind: 'chain',
    loopClass: 'open_chain',
    length: 2,
    nodes: [{ id: 'n0', sceneNodeId: e1.from }, { id: 'n1', sceneNodeId: e1.to }, { id: 'n2', sceneNodeId: e2.to }],
    steps: [],
    routeIds: ['bfs-cement'],
    candidateIds: ['cimko:bfs-cement'],
    sceneEdgeIds: [e1.id, e2.id],
    sceneNodeIds: [e1.from, e1.to, e2.to],
    ...over,
  }) as unknown as DiscoveredLoop;

const alloc = (candidateId: string, t: number | null): Allocation => ({ candidateId, tonnes: q(t) }) as unknown as Allocation;

const comparison = (): CompareResponse =>
  ({
    alternatives: (['min_cost', 'max_co2_reduction', 'max_raw_material_saving', 'balanced'] as const).map((objective, i) => ({
      label: 'ABCD'[i],
      objective,
      status: 'optimal',
      result: { status: 'optimal', allocations: [], material: { id: 'bfs' } },
    })),
  }) as unknown as CompareResponse;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('request body', () => {
  it('sends capacity mode, valid capacities, supply override and rail flag; simulated buyers are always evaluated', () => {
    const b = circularBody(passport, { ...opts, capacityMode: 'user_override', capacity: { a: 300, bad: Number.NaN, neg: -1 }, supply: 900, allowRail: true }, { objective: 'min_cost' });
    expect(b.capacityMode).toBe('user_override');
    expect(b.parameters).toEqual({ capacity: { a: 300 }, supplyTonnesPerMonth: 900 });
    expect(b.allowRail).toBe(true);
    expect(b.options.includeSimulated).toBe(true);
    expect((b as Record<string, unknown>).objective).toBe('min_cost');
  });

  it('sends no invented parameters when the user gave none', () => {
    const b = circularBody(passport, { ...opts, capacityMode: 'strict_verified' });
    expect(b.parameters).toEqual({});
    expect(b.allowRail).toBe(false);
  });
});

describe('API errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('surfaces the backend error message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { message: 'Bilinmeyen aday' } }, 404)));
    await expect(circularApi.compare(passport, { ...opts, capacityMode: 'strict_verified' })).rejects.toThrow('Bilinmeyen aday');
  });

  it('reports a non-JSON answer (no backend) and a network failure as unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })));
    await expect(circularApi.discoverLoops(passport, opts)).rejects.toThrow(/ulaşılamadı/);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(circularApi.discoverLoops(passport, opts)).rejects.toThrow(/erişilemedi/);
  });

  it('reports a timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))),
    );
    const p = circularApi.discoverLoops(passport, opts);
    const check = expect(p).rejects.toThrow(/zamanında yanıt vermedi/);
    await vi.advanceTimersByTimeAsync(26000);
    await check;
    vi.useRealTimers();
  });
});

describe('store', () => {
  beforeEach(() => {
    useCircular.getState().reset();
    useCircular.setState({ objective: 'balanced', capacityMode: 'scenario_simulation', allowRail: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts the chosen capacity mode and selects the alternative of the chosen objective', async () => {
    const fetch = vi.fn(async () => json(comparison()));
    vi.stubGlobal('fetch', fetch);
    useCircular.getState().setCapacityMode('user_override');
    useCircular.getState().setCapacity('x', 250);
    await useCircular.getState().runCompare(passport, opts);
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.capacityMode).toBe('user_override');
    expect(body.parameters.capacity).toEqual({ x: 250 });
    expect(useCircular.getState().selectedAlt).toBe('D'); // balanced
    useCircular.getState().setObjective('max_co2_reduction');
    expect(useCircular.getState().selectedAlt).toBe('B');
    useCircular.getState().selectAlt('A');
    expect(useCircular.getState().objective).toBe('min_cost');
    expect(selectedAlternative(useCircular.getState())?.objective).toBe('min_cost');
  });

  it('on failure keeps no stale result, so the stage shows the labelled offline fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await useCircular.getState().runCompare(passport, opts);
    const s = useCircular.getState();
    expect(s.compareStatus).toBe('error');
    expect(s.comparison).toBeNull();
    expect(s.compareError).toMatch(/erişilemedi/);
  });

  it('drops an answer that arrives after the passport changed', async () => {
    let resolve!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (resolve = r))));
    const p = useCircular.getState().runCompare(passport, opts);
    useCircular.getState().reset();
    resolve(json(comparison()));
    await p;
    expect(useCircular.getState().comparison).toBeNull();
  });

  it('shows either one loop or one allocation in the scene, never both', () => {
    useCircular.getState().showLoop('L1');
    useCircular.getState().showAllocation(true);
    expect(useCircular.getState().sceneLoopId).toBeNull();
    useCircular.getState().showLoop('L1');
    expect(useCircular.getState().sceneAllocation).toBe(false);
  });
});

describe('scene mapping', () => {
  it('maps a backend loop onto scene edges and nodes of the Karabük graph', () => {
    const flows = loopsToFlows([loop(), loop({ loopId: 'L2', sceneEdgeIds: [] })], 'bfs', KARABUK_NETWORK);
    expect(flows).toHaveLength(1); // a loop with no scene edge is not drawn
    expect(flows[0].id).toBe('api:L1');
    expect(flows[0].edgeIds).toEqual([e1.id, e2.id]);
    expect(flows[0].nodeIds[0]).toBe(e1.from);
  });

  it('puts allocated tonnes on the edges of the loop that serves each candidate', () => {
    const m = sceneAllocation([loop()], [alloc('cimko:bfs-cement', 400), alloc('other', 100), alloc('zero', 0)]);
    expect(m.total).toBe(500);
    expect(m.edgeTonnes.get(e1.id)).toBe(400);
    expect(m.edgeTonnes.get(e2.id)).toBe(400);
    expect(m.nodeTonnes.get(e2.to)).toBe(400);
  });

  it('never shows an unknown quantity as zero', () => {
    expect(fmtQ(q(null))).toBe('Bilinmiyor');
    expect(fmtQ(null)).toBe('Bilinmiyor');
  });
});
