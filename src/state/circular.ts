import { create } from 'zustand';
import type { MaterialPassport } from '../domain/models';
import {
  circularApi,
  toAllocationIn,
  type CapacityMode,
  type CircularOptions,
  type CompareResponse,
  type EconomicsResponse,
  type ImpactResponse,
  type LogisticsResponse,
  type LoopDiscoverResponse,
  type Objective,
  type TransportCriterion,
} from '../services/circular';

/**
 * Phase 05 state, shared by the journey (loop discovery, optimisation, logistics, impact) and the Karabük digital twin.
 * Everything here is the backend's output for one passport; it is dropped when the passport changes. Each request is
 * keyed by its inputs, so moving between stages does not repeat an API call whose inputs did not change.
 */
type Status = 'idle' | 'loading' | 'done' | 'error';

interface Opts {
  ruleset: 'reference' | 'demo';
  buyerSpec: Record<string, number>;
}

interface CircularState {
  passportId: string | null;
  loopsStatus: Status;
  loopsError: string | null;
  loops: LoopDiscoverResponse | null;
  /** Loop shown in the scene. */
  sceneLoopId: string | null;
  /** Loop handed to the optimiser (Stage 4 → 5): allocation is restricted to its candidates. */
  selectedLoopId: string | null;

  objective: Objective;
  capacityMode: CapacityMode;
  capacity: Record<string, number>;
  supply: number | null;
  allowRail: boolean;

  compareStatus: Status;
  compareError: string | null;
  comparison: CompareResponse | null;
  /** Alternative label (A–D) shown in the impact view and in the scene. */
  selectedAlt: string | null;
  /** Show the selected alternative's allocation in the scene. */
  sceneAllocation: boolean;

  transportCriterion: TransportCriterion;
  logisticsStatus: Status;
  logisticsError: string | null;
  logistics: LogisticsResponse | null;

  impactStatus: Status;
  impactError: string | null;
  impact: ImpactResponse | null;
  economics: EconomicsResponse | null;

  runLoops(p: MaterialPassport, o: Opts): Promise<void>;
  runCompare(p: MaterialPassport, o: Opts): Promise<void>;
  runLogistics(p: MaterialPassport, o: Opts): Promise<void>;
  runImpact(p: MaterialPassport, o: Opts): Promise<void>;
  setObjective(o: Objective): void;
  setCapacityMode(m: CapacityMode): void;
  setCapacity(candidateId: string, v: number | null): void;
  setSupply(v: number | null): void;
  setAllowRail(v: boolean): void;
  setTransportCriterion(c: TransportCriterion): void;
  selectAlt(label: string | null): void;
  selectLoop(id: string | null): void;
  showLoop(id: string | null): void;
  showAllocation(on: boolean): void;
  reset(): void;
}

const seq = { loops: 0, cmp: 0, log: 0, imp: 0 };
const keys = { loops: '', cmp: '', log: '', imp: '' };

const OBJ_INDEX: Record<Objective, number> = { min_cost: 0, max_co2_reduction: 1, max_raw_material_saving: 2, balanced: 3 };

/** Candidate ids of the loop handed to the optimiser (null: no restriction). */
export function loopCandidateIds(s: Pick<CircularState, 'loops' | 'selectedLoopId'>): string[] | null {
  const lp = s.selectedLoopId ? s.loops?.loops.find((l) => l.loopId === s.selectedLoopId) : undefined;
  return lp && lp.candidateIds.length ? lp.candidateIds : null;
}

function options(s: CircularState, o: Opts): CircularOptions {
  return { ...o, capacityMode: s.capacityMode, capacity: s.capacity, supply: s.supply, allowRail: s.allowRail, candidateIds: loopCandidateIds(s) };
}

const keyOf = (p: MaterialPassport, ...parts: unknown[]) => JSON.stringify([p.id, p.measurements.length, p.quantity.value, ...parts]);

const EMPTY_DERIVED = {
  logisticsStatus: 'idle' as Status,
  logisticsError: null,
  logistics: null,
  impactStatus: 'idle' as Status,
  impactError: null,
  impact: null,
  economics: null,
};

export const useCircular = create<CircularState>((set, get) => {
  /** A new passport drops every result of the previous one. */
  const adopt = (p: MaterialPassport) => {
    const prev = get().passportId;
    if (prev && prev !== p.id) get().reset();
  };

  return {
    passportId: null,
    loopsStatus: 'idle',
    loopsError: null,
    loops: null,
    sceneLoopId: null,
    selectedLoopId: null,
    objective: 'balanced',
    capacityMode: 'scenario_simulation',
    capacity: {},
    supply: null,
    allowRail: false,
    compareStatus: 'idle',
    compareError: null,
    comparison: null,
    selectedAlt: null,
    sceneAllocation: false,
    transportCriterion: 'cost',
    ...EMPTY_DERIVED,

    async runLoops(p, o) {
      adopt(p);
      const key = keyOf(p, o);
      if (key === keys.loops && get().loops && get().loopsStatus === 'done') return;
      const my = ++seq.loops;
      keys.loops = key;
      set({ loopsStatus: 'loading', loopsError: null, passportId: p.id });
      try {
        const loops = await circularApi.discoverLoops(p, o);
        if (my !== seq.loops) return;
        const has = (id: string | null) => (id && loops.loops.some((l) => l.loopId === id) ? id : null);
        set({ loopsStatus: 'done', loops, sceneLoopId: has(get().sceneLoopId), selectedLoopId: has(get().selectedLoopId) });
      } catch (e) {
        if (my !== seq.loops) return;
        keys.loops = '';
        set({ loopsStatus: 'error', loopsError: (e as Error).message, loops: null });
      }
    },

    async runCompare(p, o) {
      adopt(p);
      const s = get();
      const opts = options(s, o);
      const key = keyOf(p, opts);
      if (key === keys.cmp && s.comparison && s.compareStatus === 'done') return;
      const my = ++seq.cmp;
      keys.cmp = key;
      keys.log = keys.imp = '';
      set({ compareStatus: 'loading', compareError: null, passportId: p.id, ...EMPTY_DERIVED });
      try {
        const comparison = await circularApi.compare(p, opts);
        if (my !== seq.cmp) return;
        const byObjective = comparison.alternatives[OBJ_INDEX[get().objective]]?.label ?? comparison.alternatives[0]?.label ?? null;
        set({ compareStatus: 'done', comparison, selectedAlt: byObjective });
      } catch (e) {
        if (my !== seq.cmp) return;
        keys.cmp = '';
        set({ compareStatus: 'error', compareError: (e as Error).message, comparison: null, sceneAllocation: false });
      }
    },

    async runLogistics(p, o) {
      adopt(p);
      const s = get();
      const alt = selectedAlternative(s);
      const allocations = alt?.result.status === 'optimal' ? toAllocationIn(alt.result.allocations) : undefined;
      const opts = options(s, o);
      const key = keyOf(p, opts, s.transportCriterion, allocations ?? null);
      if (key === keys.log && s.logistics && s.logisticsStatus === 'done') return;
      const my = ++seq.log;
      keys.log = key;
      set({ logisticsStatus: 'loading', logisticsError: null });
      try {
        // With an optimal allocation the mode chosen by the optimiser is not forced: the endpoint compares every mode.
        const logistics = await circularApi.logistics(p, opts, s.transportCriterion, allocations?.map(({ candidateId, tonnes }) => ({ candidateId, tonnes })));
        if (my !== seq.log) return;
        set({ logisticsStatus: 'done', logistics });
      } catch (e) {
        if (my !== seq.log) return;
        keys.log = '';
        set({ logisticsStatus: 'error', logisticsError: (e as Error).message, logistics: null });
      }
    },

    async runImpact(p, o) {
      adopt(p);
      const s = get();
      const alt = selectedAlternative(s);
      const allocations = alt?.result.status === 'optimal' ? toAllocationIn(alt.result.allocations) : [];
      if (!allocations.length) {
        ++seq.imp;
        keys.imp = '';
        set({ impactStatus: 'idle', impactError: null, impact: null, economics: null });
        return;
      }
      const opts = options(s, o);
      const key = keyOf(p, opts, allocations);
      if (key === keys.imp && s.impact && s.impactStatus === 'done') return;
      const my = ++seq.imp;
      keys.imp = key;
      set({ impactStatus: 'loading', impactError: null });
      try {
        const [impact, economics] = await Promise.all([circularApi.impact(p, opts, allocations), circularApi.economics(p, opts, allocations)]);
        if (my !== seq.imp) return;
        set({ impactStatus: 'done', impact, economics });
      } catch (e) {
        if (my !== seq.imp) return;
        keys.imp = '';
        set({ impactStatus: 'error', impactError: (e as Error).message, impact: null, economics: null });
      }
    },

    setObjective: (objective) => {
      const alt = get().comparison?.alternatives.find((a) => a.objective === objective);
      set({ objective, selectedAlt: alt ? alt.label : get().selectedAlt });
    },
    setCapacityMode: (capacityMode) => set({ capacityMode }),
    setCapacity: (id, v) => {
      const next = { ...get().capacity };
      if (v == null || !Number.isFinite(v) || v < 0) delete next[id];
      else next[id] = v;
      set({ capacity: next });
    },
    setSupply: (supply) => set({ supply }),
    setAllowRail: (allowRail) => set({ allowRail }),
    setTransportCriterion: (transportCriterion) => set({ transportCriterion }),
    selectAlt: (selectedAlt) => {
      const alt = get().comparison?.alternatives.find((a) => a.label === selectedAlt);
      set({ selectedAlt, objective: alt ? alt.objective : get().objective });
    },
    selectLoop: (selectedLoopId) => set({ selectedLoopId }),
    showLoop: (sceneLoopId) => set({ sceneLoopId, sceneAllocation: false }),
    showAllocation: (sceneAllocation) => set({ sceneAllocation, sceneLoopId: null }),
    reset: () => {
      seq.loops++;
      seq.cmp++;
      seq.log++;
      seq.imp++;
      keys.loops = keys.cmp = keys.log = keys.imp = '';
      set({
        passportId: null,
        loopsStatus: 'idle',
        loopsError: null,
        loops: null,
        sceneLoopId: null,
        selectedLoopId: null,
        capacity: {},
        supply: null,
        compareStatus: 'idle',
        compareError: null,
        comparison: null,
        selectedAlt: null,
        sceneAllocation: false,
        ...EMPTY_DERIVED,
      });
    },
  };
});

/** The alternative currently selected (or null). */
export function selectedAlternative(s: Pick<CircularState, 'comparison' | 'selectedAlt'>) {
  return s.comparison?.alternatives.find((a) => a.label === s.selectedAlt) ?? null;
}
