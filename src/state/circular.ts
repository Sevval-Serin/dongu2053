import { create } from 'zustand';
import type { MaterialPassport } from '../domain/models';
import { circularApi, type CapacityMode, type CompareResponse, type LoopDiscoverResponse, type Objective } from '../services/circular';

/**
 * Phase 05 state, shared by the journey (loop discovery, optimisation, impact) and the Karabük digital twin.
 * Everything here is the backend's output for one passport; it is dropped when the passport changes.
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
  /** Loop shown in the scene (Stage 4). */
  sceneLoopId: string | null;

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

  runLoops(p: MaterialPassport, o: Opts): Promise<void>;
  runCompare(p: MaterialPassport, o: Opts): Promise<void>;
  setObjective(o: Objective): void;
  setCapacityMode(m: CapacityMode): void;
  setCapacity(candidateId: string, v: number | null): void;
  setSupply(v: number | null): void;
  setAllowRail(v: boolean): void;
  selectAlt(label: string | null): void;
  showLoop(id: string | null): void;
  showAllocation(on: boolean): void;
  reset(): void;
}

let loopSeq = 0;
let cmpSeq = 0;

const OBJ_INDEX: Record<Objective, number> = { min_cost: 0, max_co2_reduction: 1, max_raw_material_saving: 2, balanced: 3 };

export const useCircular = create<CircularState>((set, get) => ({
  passportId: null,
  loopsStatus: 'idle',
  loopsError: null,
  loops: null,
  sceneLoopId: null,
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

  async runLoops(p, o) {
    const prev = get().passportId;
    if (prev && prev !== p.id) get().reset();
    const my = ++loopSeq;
    set({ loopsStatus: 'loading', loopsError: null, passportId: p.id });
    try {
      const loops = await circularApi.discoverLoops(p, o);
      if (my !== loopSeq) return;
      const keep = get().sceneLoopId && loops.loops.some((l) => l.loopId === get().sceneLoopId) ? get().sceneLoopId : null;
      set({ loopsStatus: 'done', loops, sceneLoopId: keep });
    } catch (e) {
      if (my !== loopSeq) return;
      set({ loopsStatus: 'error', loopsError: (e as Error).message, loops: null });
    }
  },

  async runCompare(p, o) {
    const prev = get().passportId;
    if (prev && prev !== p.id) get().reset();
    const my = ++cmpSeq;
    const s = get();
    set({ compareStatus: 'loading', compareError: null, passportId: p.id });
    try {
      const comparison = await circularApi.compare(p, { ...o, capacityMode: s.capacityMode, capacity: s.capacity, supply: s.supply, allowRail: s.allowRail });
      if (my !== cmpSeq) return;
      const byObjective = comparison.alternatives[OBJ_INDEX[get().objective]]?.label ?? comparison.alternatives[0]?.label ?? null;
      set({ compareStatus: 'done', comparison, selectedAlt: byObjective });
    } catch (e) {
      if (my !== cmpSeq) return;
      set({ compareStatus: 'error', compareError: (e as Error).message, comparison: null });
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
  selectAlt: (selectedAlt) => {
    const alt = get().comparison?.alternatives.find((a) => a.label === selectedAlt);
    set({ selectedAlt, objective: alt ? alt.objective : get().objective });
  },
  showLoop: (sceneLoopId) => set({ sceneLoopId, sceneAllocation: false }),
  showAllocation: (sceneAllocation) => set({ sceneAllocation, sceneLoopId: null }),
  reset: () => {
    loopSeq++;
    cmpSeq++;
    set({
      passportId: null,
      loopsStatus: 'idle',
      loopsError: null,
      loops: null,
      sceneLoopId: null,
      capacity: {},
      supply: null,
      compareStatus: 'idle',
      compareError: null,
      comparison: null,
      selectedAlt: null,
      sceneAllocation: false,
    });
  },
}));

/** The alternative currently selected (or null). */
export function selectedAlternative(s: Pick<CircularState, 'comparison' | 'selectedAlt'>) {
  return s.comparison?.alternatives.find((a) => a.label === s.selectedAlt) ?? null;
}
