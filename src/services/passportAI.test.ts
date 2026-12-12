import { afterEach, describe, expect, it, vi } from 'vitest';
import { extract, toAppPassport, usable, type AIMeasurement, type AIPassport, type ExtractEvent } from './passportAI';

const m = (over: Partial<AIMeasurement>): AIMeasurement => ({
  parameter_id: 'CaO',
  parameter_label: 'CaO',
  parameter_as_written: 'CaO',
  original_value: '39,51',
  original_unit: '%',
  normalized_value: 39.51,
  normalized_unit: '%',
  qualifier: null,
  measurement_basis: 'NOT_STATED',
  measurement_method: 'XRF',
  source_page: 1,
  source_excerpt: '| CaO | 39,51 | % |',
  extraction_status: 'verified_in_source_text',
  status_note: null,
  user_verified: false,
  provenance: 'AI_EXTRACTED',
  ...over,
});

const passport = (ms: AIMeasurement[]): AIPassport => ({
  passport_id: 'pp-1',
  created_at: '2026-12-12T00:00:00+00:00',
  input_kind: 'pdf',
  material_type: 'bfs',
  material_candidates: [],
  sample_label: 'SYN-BFS-001',
  sample_id: null,
  batch_id: null,
  production_process: null,
  quantity: 500,
  quantity_unit: 't',
  quantity_as_written: '500',
  sample_date: null,
  laboratory_name: null,
  measurements: ms,
  processing_status: 'needs_user_review',
  missing_critical_fields: [],
  extraction_warnings: [],
  candidate_applications: [],
  evidence_references: [],
  explanation_status: 'not_run',
  explanation_limitations: [],
  retrieval: null,
  compatibility: [],
  provenance: {},
  verification_status: 'ai_extracted_unverified',
  disclaimer: '',
});

describe('usable / toAppPassport', () => {
  it('only verified or user-confirmed values reach the app passport', () => {
    const ms = [
      m({}),
      m({ parameter_id: 'SiO2', extraction_status: 'read_from_image' }),
      m({ parameter_id: 'MgO', extraction_status: 'read_from_image', user_verified: true }),
      m({ parameter_id: 'Al2O3', extraction_status: 'out_of_range', user_verified: true }),
      m({ parameter_id: 'TiO2', extraction_status: 'instruction_text' }),
    ];
    expect(ms.map(usable)).toEqual([true, false, true, false, false]);
    const app = toAppPassport(passport(ms));
    expect(app.measurements.map((x) => x.key)).toEqual(['CaO', 'MgO']);
    expect(app.measurements[0].provenance.category).toBe('AI_EXTRACTED');
    expect(app.measurements[1].provenance.category).toBe('USER_PROVIDED');
    expect(app.ai?.passport_id).toBe('pp-1');
    expect(app.quantity.value).toBe(500);
  });

  it('refuses unsupported material', () => {
    expect(() => toAppPassport({ ...passport([]), material_type: null })).toThrow();
  });
});

describe('extract stream', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('parses NDJSON events split across chunks', async () => {
    const lines = [
      { type: 'stage', stage: 'reading', status: 'done', detail: '2 sayfa' },
      { type: 'error', code: 'ai_quota', message: 'Kota doldu.' },
    ]
      .map((e) => JSON.stringify(e) + '\n')
      .join('');
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(lines.slice(0, 20)));
        c.enqueue(enc.encode(lines.slice(20)));
        c.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers: { 'content-type': 'application/x-ndjson' } })));
    const got: ExtractEvent[] = [];
    await extract({ text: 'CaO %40', consent: true }, (e) => got.push(e));
    expect(got.map((e) => e.type)).toEqual(['stage', 'error']);
  });

  it('surfaces the server message for a 503 not-configured answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'ai_not_configured', message: 'Yapılandırma gerekli' } }), { status: 503, headers: { 'content-type': 'application/json' } })),
    );
    await expect(extract({ text: 'CaO %40', consent: true }, () => {})).rejects.toThrow('Yapılandırma gerekli');
  });
});
