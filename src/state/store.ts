import { create } from 'zustand';
import type { MaterialId, MaterialPassport } from '../domain/models';
import { useMatch } from './match';
import { useCircular } from './circular';

export type JourneyStage = 0 | 1 | 2 | 3 | 4;
export const STAGES = ['Malzeme Pasaportu', 'Uygunluk', 'Tesis Eşleştirme', 'Kaynak Akışı', 'Optimizasyon ve Etki'] as const;

export type View = { name: 'atlas' } | { name: 'province'; code: number };

interface AppState {
  view: View;
  /** Province code currently zooming in (for the cinematic transition). */
  transitioning: number | null;
  materialFilter: MaterialId | null;
  hovered: number | null;

  // Karabük pilot
  panel: 'none' | 'journey' | 'journey-min' | 'network';
  stage: JourneyStage;
  passport: MaterialPassport | null;
  flowMaterial: MaterialId | null;
  activeFlowId: string | null;
  selectedNode: string | null;
  render: '3d' | '2d';
  /** Rule set for the compatibility stage: verified reference rules, or demo (assumed) thresholds. */
  ruleset: 'reference' | 'demo';
  /** Buyer specification entered by the user for configurable rules (requirementId → threshold). */
  buyerSpec: Record<string, number>;

  openProvince(code: number): void;
  backToAtlas(): void;
  setTransitioning(code: number | null): void;
  setMaterialFilter(m: MaterialId | null): void;
  setHovered(code: number | null): void;
  setPanel(p: AppState['panel']): void;
  setStage(s: JourneyStage): void;
  setPassport(p: MaterialPassport | null): void;
  setFlowMaterial(m: MaterialId | null): void;
  setActiveFlow(id: string | null): void;
  selectNode(id: string | null): void;
  setRender(r: '3d' | '2d'): void;
  setRuleset(r: 'reference' | 'demo'): void;
  setBuyerSpec(spec: Record<string, number>): void;
}

export const useApp = create<AppState>((set) => ({
  view: { name: 'atlas' },
  transitioning: null,
  materialFilter: null,
  hovered: null,
  panel: 'none',
  stage: 0,
  passport: null,
  flowMaterial: null,
  activeFlowId: null,
  selectedNode: null,
  render: '3d',
  ruleset: 'reference',
  buyerSpec: {},

  openProvince: (code) => set({ view: { name: 'province', code }, transitioning: null, selectedNode: null }),
  backToAtlas: () => set({ view: { name: 'atlas' }, panel: 'none', selectedNode: null, flowMaterial: null, activeFlowId: null }),
  setTransitioning: (code) => set({ transitioning: code }),
  setMaterialFilter: (m) => set({ materialFilter: m }),
  setHovered: (code) => set({ hovered: code }),
  setPanel: (panel) => set({ panel }),
  setStage: (stage) => set({ stage }),
  setPassport: (passport) => {
    // A match result belongs to one passport: drop it (and its map links) when the passport changes.
    if (!passport || passport.id !== useMatch.getState().passportId) useMatch.getState().reset();
    if (!passport || passport.id !== useCircular.getState().passportId) useCircular.getState().reset();
    set({ passport });
  },
  setFlowMaterial: (flowMaterial) => set({ flowMaterial, activeFlowId: null }),
  setActiveFlow: (activeFlowId) => set({ activeFlowId }),
  selectNode: (selectedNode) => set({ selectedNode }),
  setRender: (render) => set({ render }),
  setRuleset: (ruleset) => set({ ruleset }),
  setBuyerSpec: (buyerSpec) => set({ buyerSpec }),
}));
