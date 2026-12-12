import type { CompatibilityResult, MaterialPassport, ResourceDemand, ResourceMatch } from '../domain/models';
import { evaluatePassport } from '../engine/compatibility';
import { matchPassport } from '../engine/matching';

/**
 * Service boundary between UI and intelligence.
 * Phase 01: `LocalIntelligenceService` (rule engine in the browser, no AI).
 * Phase 02: `RemoteIntelligenceService` → Python/FastAPI (multimodal extraction, RAG over the knowledge base).
 * Secrets live only on the server; the frontend only knows a public base URL.
 */
export type ExtractionResult =
  | { status: 'unavailable'; reason: string }
  | { status: 'done'; passport: MaterialPassport };

export interface IntelligenceService {
  readonly mode: 'local-rules' | 'remote';
  extractPassport(file: File, materialHint: string): Promise<ExtractionResult>;
  evaluate(passport: MaterialPassport, routeIds: string[]): Promise<CompatibilityResult[]>;
  match(passport: MaterialPassport, demands: ResourceDemand[]): Promise<ResourceMatch[]>;
}

export class LocalIntelligenceService implements IntelligenceService {
  readonly mode = 'local-rules' as const;

  async extractPassport(): Promise<ExtractionResult> {
    // Deliberately NOT producing any values from an uploaded file.
    return {
      status: 'unavailable',
      reason: 'Belge ve fotoğraftan teknik veri çıkarımı (multimodal AI) Faz 2’de etkinleşecek. Bu dosyadan hiçbir değer üretilmedi.',
    };
  }

  async evaluate(passport: MaterialPassport, routeIds: string[]) {
    return evaluatePassport(passport, routeIds);
  }

  async match(passport: MaterialPassport, demands: ResourceDemand[]) {
    return matchPassport(passport, demands);
  }
}

/** Phase 02 adapter — contract only. Endpoints mirror the domain model. */
export class RemoteIntelligenceService implements IntelligenceService {
  readonly mode = 'remote' as const;
  constructor(private readonly baseUrl: string) {}

  private async post<T>(path: string, body: BodyInit, json = true): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      body,
      headers: json ? { 'Content-Type': 'application/json' } : undefined,
    });
    if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
    return res.json() as Promise<T>;
  }

  extractPassport(file: File, materialHint: string) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('material', materialHint);
    return this.post<ExtractionResult>('/v1/passports/extract', fd, false);
  }
  evaluate(passport: MaterialPassport, routeIds: string[]) {
    return this.post<CompatibilityResult[]>('/v1/compatibility', JSON.stringify({ passport, routeIds }));
  }
  match(passport: MaterialPassport, demands: ResourceDemand[]) {
    return this.post<ResourceMatch[]>('/v1/matches', JSON.stringify({ passport, demands }));
  }
}

const apiUrl = import.meta.env.VITE_INTELLIGENCE_API_URL as string | undefined;
export const intelligence: IntelligenceService = apiUrl ? new RemoteIntelligenceService(apiUrl) : new LocalIntelligenceService();
