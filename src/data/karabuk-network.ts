/**
 * Karabük industrial ecosystem graph — derived from knowledge/graph.json. When the API is reachable the scene uses the
 * graph served by /api/v1/knowledge-graph instead (see state/data.ts); both come from the same file.
 */
import { BUNDLED_NETWORK } from '../knowledge';

export const KARABUK_NETWORK = BUNDLED_NETWORK;
export const KARABUK_NODES = BUNDLED_NETWORK.nodes;
export const KARABUK_EDGES = BUNDLED_NETWORK.edges;
