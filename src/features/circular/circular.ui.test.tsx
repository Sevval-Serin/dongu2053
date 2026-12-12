/**
 * Phase 05 / Part 6 — frontend integration tests. Fixtures in __fixtures__ are real responses of the FastAPI backend
 * (generated with its TestClient), so the TypeScript contracts are checked against what the server actually returns.
 * Components are rendered with react-dom/server (no DOM dependency is added to the project).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_PASSPORTS } from '../../data/demo';
import { KARABUK_NETWORK } from '../../data/karabuk-network';
import type { CompareResponse, EconomicsResponse, ImpactResponse, LogisticsResponse, LoopDiscoverResponse } from '../../services/circular';
import { useCircular } from '../../state/circular';
import { useMatch } from '../../state/match';
import { useApp } from '../../state/store';
import { sceneStatus } from '../karabuk/flowPlan';
import { LoopStage } from './LoopStage';
import { ImpactPanels, LogisticsTable, OptimizationStage } from './OptimizationStage';
import loopsSmsJson from './__fixtures__/loops-sms.json';
import loopsMsJson from './__fixtures__/loops-ms.json';
import compareMsJson from './__fixtures__/compare-ms.json';
import compareStrictJson from './__fixtures__/compare-strict.json';
import logisticsMsJson from './__fixtures__/logistics-ms.json';
import logisticsUnknownJson from './__fixtures__/logistics-unknown.json';
import impactMsJson from './__fixtures__/impact-ms.json';
import economicsMsJson from './__fixtures__/economics-ms.json';
import impactVerifiedJson from './__fixtures__/impact-verified.json';

const clone = <T,>(x: unknown) => structuredClone(x) as T;
const loopsSms = () => clone<LoopDiscoverResponse>(loopsSmsJson);
const loopsMs = () => clone<LoopDiscoverResponse>(loopsMsJson);
const compareMs = () => clone<CompareResponse>(compareMsJson);
const logisticsMs = () => clone<LogisticsResponse>(logisticsMsJson);
const impactMs = () => clone<ImpactResponse>(impactMsJson);
const economicsMs = () => clone<EconomicsResponse>(economicsMsJson);

const sms = DEMO_PASSPORTS.sms;
const ms = DEMO_PASSPORTS['mill-scale'];
const opts = { ruleset: 'reference' as const, buyerSpec: {} };

// zustand renders the server snapshot (getInitialState(), always the same object): copy the live state into it first.
const stores = [useCircular, useApp, useMatch] as unknown as { getInitialState(): object; getState(): object }[];
function render(el: React.ReactElement) {
  for (const st of stores) Object.assign(st.getInitialState(), st.getState());
  return renderToStaticMarkup(el);
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const bodyOf = (f: ReturnType<typeof vi.fn>, i = 0) => JSON.parse(((f.mock.calls[i] as unknown[])[1] as RequestInit).body as string);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  useCircular.getState().reset();
  useCircular.setState({ objective: 'balanced', capacityMode: 'scenario_simulation', allowRail: false, transportCriterion: 'cost' });
});
afterEach(() => vi.unstubAllGlobals());

describe('Stage 4 · loop discovery (backend result)', () => {
  it('1 · lists the loops returned by /loops/discover', () => {
    const loops = loopsSms();
    useCircular.setState({ passportId: sms.id, loops, loopsStatus: 'done' });
    const html = render(<LoopStage passport={sms} />);
    expect(html.match(/class="circ__loop[ "]/g)).toHaveLength(loops.loops.length);
    for (const lp of loops.loops) expect(html).toContain(`data-loop="${lp.loopId}"`);
    expect(html).not.toContain('Çevrimdışı · yerel graf');
  });

  it('2 · shows the classification exactly as the backend sent it (never recomputed in the browser)', () => {
    const loops = loopsSms();
    loops.loops[0].loopClass = 'verified_production_loop'; // even if its steps are not verified
    useCircular.setState({ passportId: sms.id, loops, loopsStatus: 'done' });
    const html = render(<LoopStage passport={sms} />);
    expect(html).toContain('data-class="verified_production_loop"');
    expect(text(html)).toContain('Doğrulanmış üretim döngüsü');
    for (const lp of loops.loops.slice(1)) expect(html).toContain(`data-class="${lp.loopClass}"`);
  });

  it('3 · separates simulated buyers from verified facilities', () => {
    const loops = loopsSms();
    useCircular.setState({ passportId: sms.id, loops, loopsStatus: 'done' });
    const html = render(<LoopStage passport={sms} />);
    const simulated = loops.loops.filter((l) => l.simulated).length;
    expect(simulated).toBeGreaterThan(0);
    expect(html.match(/Simüle alıcı/g)?.length).toBeGreaterThanOrEqual(simulated);
    expect(html).toContain('circ__node--SIMULATED');
    expect(html).toContain('data-flow="simulated"');
    expect(html).toContain('circ__node--VERIFIED_FACILITY');
  });

  it('4 · a loop handed to the optimiser restricts the allocation to its candidates', async () => {
    const loops = loopsMs();
    const lp = loops.loops.find((l) => l.candidateIds.length > 0)!;
    useCircular.setState({ passportId: ms.id, loops, loopsStatus: 'done' });
    useCircular.getState().selectLoop(lp.loopId);
    expect(render(<LoopStage passport={ms} />)).toContain('Optimizasyonda');
    const fetch = vi.fn(async () => json(compareMs()));
    vi.stubGlobal('fetch', fetch);
    await useCircular.getState().runCompare(ms, opts);
    expect(bodyOf(fetch).candidateIds).toEqual(lp.candidateIds);
  });

  it('5 · warns when a backend step has no counterpart in the 3D scene, without drawing it', () => {
    const loops = loopsSms();
    const lp = loops.loops.find((l) => l.sceneEdgeIds.length > 0 && l.steps.some((s) => !s.sceneEdgeId))!;
    expect(lp).toBeTruthy();
    useCircular.setState({ passportId: sms.id, loops: { ...loops, loops: [lp] }, loopsStatus: 'done' });
    expect(text(render(<LoopStage passport={sms} />))).toContain('Sahne uyarısı');
    const { edgeStatus, sceneMismatch } = sceneStatus([lp], KARABUK_NETWORK);
    expect(sceneMismatch.length).toBe(lp.steps.filter((s) => !s.sceneEdgeId).length);
    expect([...edgeStatus.keys()].every((id) => lp.sceneEdgeIds.includes(id))); // no invented edge
  });

  it('6 · maps blocked and simulated steps onto scene edges by their backend flow status', () => {
    const loops = loopsSms();
    const lp = structuredClone(loops.loops.find((l) => l.steps.filter((s) => s.sceneEdgeId).length >= 2)!);
    const [a, b] = lp.steps.filter((s) => s.sceneEdgeId);
    a.flowStatus = 'blocked';
    b.flowStatus = 'simulated';
    const { edgeStatus } = sceneStatus([lp], KARABUK_NETWORK);
    expect(edgeStatus.get(a.sceneEdgeId!)).toBe('blocked');
    expect(edgeStatus.get(b.sceneEdgeId!)).toBe('simulated');
  });
});

describe('Stage 5 · optimisation and logistics', () => {
  const showCompare = (cmp = compareMs()) => useCircular.setState({ passportId: ms.id, comparison: cmp, compareStatus: 'done', selectedAlt: 'D', loops: loopsMs(), loopsStatus: 'done' });

  it('7 · objective selection picks the matching alternative', () => {
    showCompare();
    useCircular.getState().setObjective('max_raw_material_saving');
    expect(useCircular.getState().selectedAlt).toBe('C');
    const html = render(<OptimizationStage passport={ms} />);
    expect(html).toMatch(/circ__alt is-selected[^>]*>\s*<span class="circ__altlabel mono">C/);
  });

  it('8 · capacity policy is sent to the backend and its meaning is shown', async () => {
    const fetch = vi.fn(async () => json(compareStrictJson));
    vi.stubGlobal('fetch', fetch);
    useCircular.getState().setCapacityMode('strict_verified');
    await useCircular.getState().runCompare(ms, opts);
    expect(bodyOf(fetch).capacityMode).toBe('strict_verified');
    useCircular.setState({ passportId: ms.id });
    const html = text(render(<OptimizationStage passport={ms} />));
    expect(html).toContain('Yalnızca kaynakla doğrulanmış kapasite');
    expect(html).toContain('Tahsis yapılabilecek bağlantı yok');
  });

  it('9 · user override: unknown capacity is flagged, entered capacity is sent as a user value', async () => {
    showCompare();
    useCircular.setState({ capacityMode: 'user_override' });
    expect(text(render(<OptimizationStage passport={ms} />))).toContain('Kapasite bilinmiyor');
    const cid = compareMs().alternatives[0].result.allocations[0].candidateId;
    useCircular.getState().setCapacity(cid, 320);
    const fetch = vi.fn(async () => json(compareMs()));
    vi.stubGlobal('fetch', fetch);
    await useCircular.getState().runCompare(ms, opts);
    expect(bodyOf(fetch).parameters.capacity).toEqual({ [cid]: 320 });
    expect(bodyOf(fetch).capacityMode).toBe('user_override');
  });

  it('10 · transport criterion goes to /logistics/optimize; every mode is compared and the recommended one marked', async () => {
    showCompare();
    useCircular.getState().setTransportCriterion('co2');
    const fetch = vi.fn(async () => json(logisticsMs()));
    vi.stubGlobal('fetch', fetch);
    await useCircular.getState().runLogistics(ms, opts);
    expect(((fetch.mock.calls[0] as unknown[])[0] as string).endsWith('/logistics/optimize')).toBe(true);
    expect(bodyOf(fetch).criterion).toBe('co2');
    expect(bodyOf(fetch).allocations.length).toBeGreaterThan(0);
    const html = render(<LogisticsTable l={logisticsMs()} />);
    expect(html).toContain('data-mode="road_hgv"');
    expect(html).toContain('önerilen');
  });

  it('11 · an unknown distance stays unknown: no zero cost, emission or trips', () => {
    const l = clone<LogisticsResponse>(logisticsUnknownJson);
    expect(l.links.every((ln) => ln.modes.every((m) => m.distance.value === null))).toBe(true);
    const t = text(render(<LogisticsTable l={l} />));
    expect(t).toContain('Bilinmiyor');
    expect(t).not.toMatch(/(^|\s)0 (TL|t CO₂e|t·km)/);
  });

  it('12 · the four objectives are compared side by side on the same assumptions', () => {
    showCompare();
    const html = render(<OptimizationStage passport={ms} />);
    expect(html.match(/class="circ__alt[ "]/g)).toHaveLength(4);
    expect(html).toContain('circ__cmp');
    expect(compareMs().recommendation.single).toBeNull();
    expect(text(html)).toContain(compareMs().sameAssumptions.note.slice(0, 20));
  });
});

describe('Stage 5 · environmental and economic impact', () => {
  it('13 · environmental indicators come from /impact/calculate with unit and data class', () => {
    const i = impactMs();
    const t = render(<ImpactPanels impact={i.impact} economics={economicsMs().economics} source={i} warnings={[]} />);
    expect(text(t)).toContain('Net CO₂e etkisi');
    expect(text(t)).toContain('t CO₂e/ay');
    expect(t).toContain('data-class="SIMULATED"');
    expect(text(t)).toContain('Tahmini değerler');
    expect(text(t)).toContain('demo-v1');
  });

  it('14 · economic indicators come from /economics/calculate, labelled as potential, with the double-counting check', () => {
    const e = economicsMs();
    const t = text(render(<ImpactPanels impact={impactMs().impact} economics={e.economics} source={e} warnings={[]} />));
    expect(t).toContain('Net potansiyel fayda');
    expect(t).toContain('Çift sayım kontrolü');
    expect(t).not.toMatch(/kesin kazanç(?! veya)/);
  });

  it('15 · null values are never rendered as zero', () => {
    const iv = clone<ImpactResponse>(impactVerifiedJson);
    expect(iv.impact.totals.netCo2e.value).toBeNull();
    expect(iv.impact.totals.water.value).toBeNull();
    const t = text(render(<ImpactPanels impact={iv.impact} economics={economicsMs().economics} source={iv} warnings={[]} />));
    expect(t.match(/Bilinmiyor/g)!.length).toBeGreaterThanOrEqual(7);
    expect(t).not.toMatch(/(^|\s)0 t CO₂e/);
    expect(t).not.toMatch(/(^|\s)0 m³/);
  });

  it('16 · impact is requested with the allocation of the selected alternative and the optimiser’s modes', async () => {
    useCircular.setState({ passportId: ms.id, comparison: compareMs(), compareStatus: 'done', selectedAlt: 'C' });
    const fetch = vi.fn(async (url: string) => json(url.endsWith('/impact/calculate') ? impactMs() : economicsMs()));
    vi.stubGlobal('fetch', fetch);
    await useCircular.getState().runImpact(ms, opts);
    const urls = fetch.mock.calls.map((c) => (c as unknown[])[0] as string);
    expect(urls.some((u) => u.endsWith('/impact/calculate')) && urls.some((u) => u.endsWith('/economics/calculate'))).toBe(true);
    const sent = bodyOf(fetch).allocations;
    const expected = compareMs().alternatives[2].result.allocations.filter((a) => (a.tonnes.value ?? 0) > 0);
    expect(sent.map((a: { candidateId: string }) => a.candidateId).sort()).toEqual(expected.map((a) => a.candidateId).sort());
    expect(useCircular.getState().impactStatus).toBe('done');
  });
});

describe('errors, caching and passport change', () => {
  it('17 · API failure and connection loss are reported, with no stale or fabricated result', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { message: 'Bilinmeyen aday: x' } }, 400)));
    useCircular.setState({ passportId: ms.id, comparison: compareMs(), compareStatus: 'done', selectedAlt: 'A' });
    await useCircular.getState().runImpact(ms, opts);
    expect(useCircular.getState().impactStatus).toBe('error');
    expect(useCircular.getState().impactError).toContain('Bilinmeyen aday');
    expect(useCircular.getState().impact).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await useCircular.getState().runCompare(ms, { ...opts, buyerSpec: { x: 1 } });
    expect(useCircular.getState().comparison).toBeNull();
    const html = text(render(<OptimizationStage passport={ms} />));
    expect(html).toContain('Optimizasyon motoruna ulaşılamadı');
    expect(html).toContain('Çevrimdışı');
  });

  it('18 · moving between stages does not repeat a request whose inputs did not change', async () => {
    const fetch = vi.fn(async () => json(compareMs()));
    vi.stubGlobal('fetch', fetch);
    await useCircular.getState().runCompare(ms, opts);
    await useCircular.getState().runCompare(ms, opts);
    expect(fetch).toHaveBeenCalledTimes(1);
    useCircular.getState().setSupply(700);
    await useCircular.getState().runCompare(ms, opts);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('19 · a new material passport clears loops, optimisation, logistics and impact of the previous one', () => {
    useCircular.setState({
      passportId: ms.id,
      loops: loopsMs(),
      loopsStatus: 'done',
      selectedLoopId: loopsMs().loops[0].loopId,
      comparison: compareMs(),
      compareStatus: 'done',
      selectedAlt: 'A',
      logistics: logisticsMs(),
      logisticsStatus: 'done',
      impact: impactMs(),
      economics: economicsMs(),
      impactStatus: 'done',
      sceneAllocation: true,
    });
    useApp.getState().setPassport(sms);
    const s = useCircular.getState();
    expect([s.loops, s.selectedLoopId, s.comparison, s.selectedAlt, s.logistics, s.impact, s.economics]).toEqual([null, null, null, null, null, null, null]);
    expect(s.sceneAllocation).toBe(false);
  });
});
