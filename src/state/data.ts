import { create } from 'zustand';
import type { ResourceNetwork } from '../domain/models';
import { BUNDLED_NETWORK, graphToNetwork } from '../knowledge';
import { api } from '../services/api';

/**
 * Central data layer state. The scene and the journey read the knowledge graph from here: it is the graph served by
 * the API when reachable, otherwise the bundled copy of the same knowledge/graph.json ("offline" mode, clearly badged).
 */
export type DataMode = 'checking' | 'live' | 'offline';

interface DataState {
  mode: DataMode;
  apiVersion: string | null;
  network: ResourceNetwork;
  graphOrigin: 'api' | 'bundled';
  init(): Promise<void>;
}

let started = false;

export const useData = create<DataState>((set) => ({
  mode: 'checking',
  apiVersion: null,
  network: BUNDLED_NETWORK,
  graphOrigin: 'bundled',
  async init() {
    if (started) return;
    started = true;
    try {
      const h = await api.health();
      const graph = await api.knowledgeGraph();
      set({ mode: 'live', apiVersion: h.version, network: graphToNetwork(graph), graphOrigin: 'api' });
    } catch {
      set({ mode: 'offline', apiVersion: null, network: BUNDLED_NETWORK, graphOrigin: 'bundled' });
    }
  },
}));

export const useNetwork = () => useData((s) => s.network);
