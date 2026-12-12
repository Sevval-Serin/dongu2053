import { create } from 'zustand';
import type { MaterialPassport } from '../domain/models';
import { DEFAULT_WEIGHTS, matchApi, type DiscoverResponse, type Weights } from '../services/match';

/**
 * Phase 04 match state, shared by the journey (match screen), the Turkey map (candidate links) and the Karabük scene
 * (selected conversion pathway). Everything shown on the map comes from `result` — the engine's real output.
 */
interface MatchState {
  status: 'idle' | 'loading' | 'done' | 'error';
  error: string | null;
  result: DiscoverResponse | null;
  /** passport id the result belongs to */
  passportId: string | null;
  weights: Weights;
  selected: string | null;
  compare: string[];
  /** Candidate whose pathway is being shown in the Karabük scene. */
  scenePathway: string | null;
  run(p: MaterialPassport, opts: { ruleset: 'reference' | 'demo'; buyerSpec: Record<string, number> }): Promise<void>;
  setWeights(w: Weights): void;
  select(id: string | null): void;
  toggleCompare(id: string): void;
  clearCompare(): void;
  showInScene(id: string | null): void;
  reset(): void;
}

let seq = 0;

export const useMatch = create<MatchState>((set, get) => ({
  status: 'idle',
  error: null,
  result: null,
  passportId: null,
  weights: DEFAULT_WEIGHTS,
  selected: null,
  compare: [],
  scenePathway: null,
  async run(p, opts) {
    const my = ++seq;
    set({ status: 'loading', error: null, passportId: p.id });
    try {
      const result = await matchApi.discover(p, { ...opts, weights: get().weights });
      if (my !== seq) return;
      const ids = new Set([...result.candidates, ...result.simulated, ...result.excluded].map((c) => c.candidateId));
      const keep = get().selected && ids.has(get().selected!) ? get().selected : (result.candidates[0]?.candidateId ?? null);
      set({ status: 'done', result, selected: keep, compare: get().compare.filter((c) => ids.has(c)) });
    } catch (e) {
      if (my !== seq) return;
      set({ status: 'error', error: (e as Error).message, result: null });
    }
  },
  setWeights: (weights) => set({ weights }),
  select: (selected) => set({ selected }),
  toggleCompare: (id) => {
    const c = get().compare;
    set({ compare: c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-3) });
  },
  clearCompare: () => set({ compare: [] }),
  showInScene: (scenePathway) => set({ scenePathway }),
  reset: () => {
    seq++;
    set({ status: 'idle', error: null, result: null, passportId: null, selected: null, compare: [], scenePathway: null });
  },
}));
