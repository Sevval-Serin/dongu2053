import type { CompatibilityResult, MaterialId } from '../domain/models';
import type { KnowledgeGraphJson } from '../knowledge';

/**
 * Client for the DÖNGÜ2053 FastAPI (backend/dongu_api). Same origin by default (`/api/v1`, served by the Vercel
 * function or the Vite dev proxy). Only a public base URL is configured here — no secrets live in the frontend.
 */
export const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) || '/api/v1').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 4000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE}${path}`, { ...init, signal: ctrl.signal });
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw new ApiError(res.status, `${path}: JSON yanıt alınamadı (HTTP ${res.status})`);
    const body = await res.json();
    if (!res.ok) throw new ApiError(res.status, body?.error?.message ?? `HTTP ${res.status}`);
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  version: string;
  storage: string;
  ruleset: string;
  counts: Record<string, number>;
  integrityErrors: string[];
}

export interface CompatibilityRequest {
  materialId: MaterialId;
  routeId?: string;
  sampleId?: string;
  measurements: { key: string; value: number | string | boolean; unit?: string; method?: string; qualifier?: '<' | '>'; provenance?: string }[];
  ruleset: 'reference' | 'demo';
  buyerSpec: Record<string, number>;
}

export interface CompatibilityResponse {
  materialId: MaterialId;
  sampleId: string | null;
  results: CompatibilityResult[];
  disclaimer: string;
}

export const api = {
  health: () => request<HealthResponse>('/health', {}, 2500),
  knowledgeGraph: () => request<KnowledgeGraphJson>('/knowledge-graph'),
  checkCompatibility: (req: CompatibilityRequest) =>
    request<CompatibilityResponse>('/compatibility/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) }),
  /** Phase 03 integration point — answers 501 in Phase 02. */
  extractPassport: (file: File, material: string) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('material', material);
    return request<unknown>('/passports/extract', { method: 'POST', body: fd });
  },
};
