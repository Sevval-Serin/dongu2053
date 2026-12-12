import type { CompatibilityResult, MaterialId, MaterialMeasurement, MaterialPassport } from '../domain/models';
import { prov } from '../domain/provenance';
import { API_BASE, ApiError } from './api';

/**
 * Material Passport AI client (Phase 03). All AI calls run on the backend (Google Gemini); the API key never reaches
 * the browser. Types mirror backend/dongu_api/passport_ai.py (MaterialPassportAI).
 */

export type ExtractionStatus =
  | 'verified_in_source_text'
  | 'read_from_image'
  | 'value_not_in_excerpt'
  | 'excerpt_not_found'
  | 'unit_mismatch'
  | 'out_of_range'
  | 'not_numeric'
  | 'unmapped_parameter'
  | 'user_entered'
  | 'user_corrected'
  | 'instruction_text';

export interface AIMeasurement {
  parameter_id: string | null;
  parameter_label: string;
  parameter_as_written: string;
  original_value: string;
  original_unit: string | null;
  normalized_value: number | string | boolean | null;
  normalized_unit: string | null;
  qualifier: '<' | '>' | null;
  measurement_basis: 'DRY' | 'AS_RECEIVED' | 'NOT_STATED';
  measurement_method: string | null;
  source_page: number | null;
  source_excerpt: string | null;
  extraction_status: ExtractionStatus;
  status_note: string | null;
  user_verified: boolean;
  provenance: 'AI_EXTRACTED' | 'USER_PROVIDED';
}

export interface Citation {
  chunkId: string;
  sourceId: string;
  title: string;
  year: number | null;
  page: number | null;
  section: string | null;
  table: string | null;
  url: string | null;
  kind: string;
}

export interface CitedClaim {
  statement: string;
  citations: Citation[];
  supported: boolean;
}

export interface CandidateApplication {
  route_id: string;
  route_name: string;
  target_process: string;
  verdict: CompatibilityResult['verdict'];
  verdict_label: string;
  claims: CitedClaim[];
  conditions: string[];
  graph_relation_ids: string[];
  caveat: string;
}

export interface MissingField {
  parameter_id: string;
  label: string;
  routes: string[];
  critical: boolean;
  why: CitedClaim[];
  recommended_test: string | null;
}

export interface AIPassport {
  passport_id: string;
  created_at: string;
  input_kind: 'pdf' | 'image' | 'text';
  material_type: MaterialId | null;
  material_candidates: { material_id: string; label: string; basis: 'document' | 'photo' | 'user'; note: string }[];
  sample_label: string | null;
  sample_id: string | null;
  batch_id: string | null;
  production_process: string | null;
  quantity: number | null;
  quantity_unit: string | null;
  quantity_as_written: string | null;
  sample_date: string | null;
  laboratory_name: string | null;
  measurements: AIMeasurement[];
  processing_status: 'needs_user_review' | 'validated' | 'unsupported_material' | 'no_measurements';
  missing_critical_fields: MissingField[];
  extraction_warnings: string[];
  candidate_applications: CandidateApplication[];
  evidence_references: Citation[];
  explanation_status: 'not_run' | 'done' | 'insufficient_evidence' | 'failed';
  explanation_limitations: string[];
  retrieval: { method: string; queries: { query: string; chunkIds: string[] }[]; chunksRetrieved: number; corpus: { documents: number; chunks: number } } | null;
  compatibility: CompatibilityResult[];
  provenance: Record<string, unknown>;
  verification_status: 'ai_extracted_unverified' | 'partially_user_verified' | 'user_verified';
  disclaimer: string;
}

export interface AIStatus {
  provider: string;
  configured: boolean;
  mode: 'live' | 'not_configured';
  model: string;
  message: string | null;
  retrieval: { documents: number; chunks: number; documentChunks: number; claimChunks: number; method: string; embeddingsIndexed: boolean };
  limits: { pdfMaxMB: number; pdfMaxPages: number; imageMaxMB: number; textMaxChars: number };
  privacyNotice: string;
}

export type StageId = 'reading' | 'extracting' | 'validating' | 'searching' | 'preparing';
export type StageEvent = { type: 'stage'; stage: StageId; status: 'running' | 'done' | 'failed' | 'skipped'; detail?: string };
export type ResultEvent = { type: 'result'; inputKind: 'pdf' | 'image' | 'text'; passports: AIPassport[]; photo?: unknown; documentKind?: string; elapsedMs: number };
export type ErrorEvent = { type: 'error'; code: string; message: string };
export type ExtractEvent = StageEvent | ResultEvent | ErrorEvent;

export const STAGE_LABEL: Record<StageId, string> = {
  reading: 'Belge okunuyor',
  extracting: 'Teknik ölçümler çıkarılıyor',
  validating: 'Ölçümler doğrulanıyor',
  searching: 'Bilimsel kaynaklar aranıyor',
  preparing: 'Malzeme pasaportu hazırlanıyor',
};

export const STATUS_LABEL: Record<ExtractionStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'user' }> = {
  verified_in_source_text: { label: 'Kaynak metinde doğrulandı', tone: 'ok' },
  read_from_image: { label: 'Görüntüden okundu · onay gerekli', tone: 'warn' },
  value_not_in_excerpt: { label: 'Değer alıntıda yok', tone: 'bad' },
  excerpt_not_found: { label: 'Alıntı belgede bulunamadı', tone: 'bad' },
  unit_mismatch: { label: 'Birim uyumsuz', tone: 'bad' },
  out_of_range: { label: 'Aralık dışı', tone: 'bad' },
  not_numeric: { label: 'Yorumlanamadı', tone: 'bad' },
  unmapped_parameter: { label: 'Tanımsız parametre', tone: 'warn' },
  user_entered: { label: 'Kullanıcı girdi', tone: 'user' },
  user_corrected: { label: 'Kullanıcı düzeltti', tone: 'user' },
  instruction_text: { label: 'Talimat metni · reddedildi', tone: 'bad' },
};

export const BASIS_LABEL = { DRY: 'kuru baz', AS_RECEIVED: 'teslim alındığı hâliyle', NOT_STATED: 'baz belirtilmemiş' } as const;

/** Same rule as backend passport_ai.usable(): only these values reach the rule engine. */
export function usable(m: AIMeasurement): boolean {
  if (m.parameter_id == null || m.normalized_value == null) return false;
  if (['unit_mismatch', 'out_of_range', 'not_numeric', 'unmapped_parameter', 'instruction_text'].includes(m.extraction_status)) return false;
  return m.user_verified || ['verified_in_source_text', 'user_entered', 'user_corrected'].includes(m.extraction_status);
}

async function json<T>(res: Response): Promise<T> {
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new ApiError(res.status, `Sunucudan JSON yanıt alınamadı (HTTP ${res.status}).`);
  const body = await res.json();
  if (!res.ok) throw new ApiError(res.status, body?.error?.message ?? `HTTP ${res.status}`);
  return body as T;
}

export async function aiStatus(): Promise<AIStatus> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    return await json<AIStatus>(await fetch(`${API_BASE}/ai/status`, { signal: ctrl.signal }));
  } finally {
    clearTimeout(t);
  }
}

export interface ExtractInput {
  file?: File;
  text?: string;
  materialHint?: MaterialId | null;
  consent: boolean;
}

/** Streams the real processing stages (NDJSON) of POST /passports/extract. */
export async function extract(input: ExtractInput, onEvent: (e: ExtractEvent) => void, signal?: AbortSignal): Promise<void> {
  const fd = new FormData();
  if (input.file) fd.append('file', input.file);
  if (input.text) fd.append('text', input.text);
  if (input.materialHint) fd.append('materialHint', input.materialHint);
  fd.append('consent', String(input.consent));
  const res = await fetch(`${API_BASE}/passports/extract`, { method: 'POST', body: fd, signal });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('ndjson')) {
    await json(res); // throws ApiError with the server's message
    throw new ApiError(res.status, `Beklenmeyen yanıt (HTTP ${res.status}).`);
  }
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let ended = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: !done });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const ev = JSON.parse(line) as ExtractEvent;
      if (ev.type !== 'stage') ended = true;
      onEvent(ev);
    }
    if (done) break;
  }
  if (!ended) onEvent({ type: 'error', code: 'stream_closed', message: 'Bağlantı analiz bitmeden kapandı.' });
}

export async function validate(passport: AIPassport, ruleset: 'reference' | 'demo', buyerSpec: Record<string, number>): Promise<AIPassport> {
  const res = await fetch(`${API_BASE}/passports/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passport, ruleset, buyerSpec }),
  });
  return json<AIPassport>(res);
}

export async function explain(passport: AIPassport, ruleset: 'reference' | 'demo', buyerSpec: Record<string, number>): Promise<AIPassport> {
  const res = await fetch(`${API_BASE}/passports/explain`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passport, ruleset, buyerSpec }),
  });
  return json<AIPassport>(res);
}

/** Converts a validated AI passport into the app's MaterialPassport (only engine-usable values). */
export function toAppPassport(p: AIPassport): MaterialPassport {
  if (!p.material_type) throw new Error('Desteklenmeyen malzeme pasaportu uygulamaya aktarılamaz.');
  const sampleId = `${p.passport_id}-s1`;
  const measurements: MaterialMeasurement[] = [];
  const seen = new Set<string>();
  for (const m of p.measurements) {
    if (!usable(m) || seen.has(m.parameter_id!)) continue;
    seen.add(m.parameter_id!);
    const user = m.user_verified || m.provenance === 'USER_PROVIDED';
    measurements.push({
      key: m.parameter_id!,
      value: m.normalized_value as number | string | boolean,
      unit: m.normalized_unit ?? '',
      method: m.measurement_method ?? undefined,
      sampleId,
      basis: m.measurement_basis,
      locator: m.source_page ? `s. ${m.source_page}` : undefined,
      qualifier: m.qualifier ?? undefined,
      provenance: prov(user ? 'USER_PROVIDED' : 'AI_EXTRACTED', [], user ? 'Kullanıcı doğruladı / girdi' : 'Yapay zekâ çıkardı; alıntı kaynak metinde doğrulandı'),
    });
  }
  return {
    id: p.passport_id,
    isDemo: false,
    sample: { id: sampleId, materialId: p.material_type, label: p.sample_label || p.sample_id || 'Yapay zekâ ile analiz edilen numune', provenance: prov('AI_EXTRACTED') },
    quantity:
      p.quantity != null
        ? { value: p.quantity, unit: p.quantity_unit ?? '', provenance: prov('AI_EXTRACTED', [], `Belgede: ${p.quantity_as_written ?? ''}`) }
        : { value: null, unit: 't/ay', provenance: prov('UNKNOWN') },
    measurements,
    attachments: [],
    createdAt: p.created_at,
    ai: p,
  };
}

export function downloadJson(p: AIPassport) {
  const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `malzeme-pasaportu-${p.passport_id}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
