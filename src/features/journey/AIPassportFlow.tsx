import { useEffect, useRef, useState } from 'react';
import type { MaterialId } from '../../domain/models';
import { MATERIAL_BY_ID } from '../../data/materials';
import { VERDICT_META } from '../../engine/compatibility';
import {
  aiStatus,
  BASIS_LABEL,
  explain,
  extract,
  STAGE_LABEL,
  STATUS_LABEL,
  toAppPassport,
  usable,
  validate,
  type AIMeasurement,
  type AIPassport,
  type AIStatus,
  type Citation,
  type CitedClaim,
  type StageEvent,
  type StageId,
} from '../../services/passportAI';
import { useApp } from '../../state/store';

type Step = 'upload' | 'review';
type InputMode = 'file' | 'text';

const STAGE_ORDER: StageId[] = ['reading', 'extracting', 'validating', 'searching', 'preparing'];

/**
 * Material Passport AI — 3 steps: (1) upload a lab report / photo / text, (2) review and verify the AI extraction,
 * (3) create the passport (handed to the existing PassportCard + journey). Stage indicators reflect real server events.
 */
export function AIPassportFlow({ material }: { material: MaterialId }) {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('upload');
  const [passports, setPassports] = useState<AIPassport[]>([]);
  const [chosen, setChosen] = useState(0);

  useEffect(() => {
    aiStatus()
      .then(setStatus)
      .catch(() => setStatusError('Analiz sunucusuna ulaşılamadı. Yapay zekâ analizi için çevrimiçi arka uç gerekir; sahte sonuç üretilmez.'));
  }, []);

  if (statusError) return <p className="notice">{statusError}</p>;
  if (!status) return <p className="journey__hint">Yapay zekâ durumu denetleniyor…</p>;
  if (!status.configured)
    return (
      <div className="aip">
        <p className="notice">
          <strong>Yapılandırma gerekli.</strong> {status.message}
        </p>
        <p className="journey__hint">
          Yönetici, sunucu ortamına <code>GEMINI_API_KEY</code> eklemelidir (bkz. <code>.env.example</code>). Bu arada literatür numunelerini, demo
          pasaportu veya manuel girişi kullanabilirsiniz.
        </p>
      </div>
    );

  return (
    <div className="aip">
      <ol className="aip__steps" aria-label="Adımlar">
        {['Yükle', 'İncele ve doğrula', 'Pasaport'].map((s, i) => (
          <li key={s} className={(step === 'upload' ? 0 : 1) === i ? 'is-on' : ''}>
            <span className="mono">{i + 1}</span> {s}
          </li>
        ))}
      </ol>
      {step === 'upload' && (
        <UploadStep
          material={material}
          status={status}
          onResult={(ps) => {
            setPassports(ps);
            setChosen(0);
            setStep('review');
          }}
        />
      )}
      {step === 'review' && passports.length > 0 && (
        <ReviewStep
          key={passports[chosen].passport_id}
          passports={passports}
          chosen={chosen}
          onChoose={setChosen}
          onUpdate={(p) => setPassports(passports.map((x, i) => (i === chosen ? p : x)))}
          onRestart={() => {
            setPassports([]);
            setStep('upload');
          }}
        />
      )}
    </div>
  );
}

function UploadStep({ material, status, onResult }: { material: MaterialId; status: AIStatus; onResult(ps: AIPassport[]): void }) {
  const [mode, setMode] = useState<InputMode>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [useHint, setUseHint] = useState(true);
  const [consent, setConsent] = useState(false);
  const [stages, setStages] = useState<Partial<Record<StageId, StageEvent>>>({});
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const canRun = consent && !running && (mode === 'file' ? !!file : text.trim().length >= 10);

  const run = async () => {
    setRunning(true);
    setError(null);
    setStages({});
    abort.current = new AbortController();
    try {
      await extract(
        { file: mode === 'file' ? file! : undefined, text: mode === 'text' ? text : undefined, materialHint: useHint ? material : null, consent },
        (ev) => {
          if (ev.type === 'stage') setStages((s) => ({ ...s, [ev.stage]: ev }));
          else if (ev.type === 'error') setError(ev.message);
          else onResult(ev.passports);
        },
        abort.current.signal,
      );
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="source">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={mode === 'file'} onClick={() => setMode('file')}>
          PDF rapor / fotoğraf
        </button>
        <button role="tab" aria-selected={mode === 'text'} onClick={() => setMode('text')}>
          Metin
        </button>
      </div>
      {mode === 'file' ? (
        <label className="dropzone">
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <span className="dropzone__title">{file ? `${file.name} · ${(file.size / 1024).toFixed(0)} KB` : 'Laboratuvar raporu (PDF) veya malzeme fotoğrafı seçin'}</span>
          <span className="dropzone__hint">
            PDF ≤ {status.limits.pdfMaxMB} MB ve ≤ {status.limits.pdfMaxPages} sayfa · PNG/JPEG/WEBP ≤ {status.limits.imageMaxMB} MB. Fotoğraftan yalnızca görsel
            gözlem yapılır; bileşim çıkarılmaz.
          </span>
        </label>
      ) : (
        <textarea
          className="aip__text"
          rows={6}
          maxLength={status.limits.textMaxChars}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Örn. Granüle yüksek fırın cürufu, XRF: CaO %39,5; SiO2 %32,1; MgO %6,0; camsı faz %98 …"
        />
      )}
      <label className="aip__check">
        <input type="checkbox" checked={useHint} onChange={(e) => setUseHint(e.target.checked)} />
        Malzeme ipucu olarak «{MATERIAL_BY_ID[material].name}» gönder (belge başka bir malzeme diyorsa belge esas alınır)
      </label>
      <label className="aip__check aip__consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>{status.privacyNotice} Onaylıyorum.</span>
      </label>
      <button className="btn btn--primary" disabled={!canRun} onClick={() => void run()}>
        {running ? 'Analiz ediliyor…' : 'Yapay zekâ ile analiz et'}
      </button>
      <span className="journey__hint aip__model mono">
        {status.provider} · {status.model} · bilgi tabanı: {status.retrieval.documents} belge / {status.retrieval.chunks} parça · {status.retrieval.method}
      </span>
      {(running || Object.keys(stages).length > 0) && (
        <ol className="aip__stages" aria-live="polite">
          {STAGE_ORDER.filter((s) => stages[s] || running).map((s) => {
            const ev = stages[s];
            return (
              <li key={s} data-status={ev?.status ?? 'waiting'}>
                <span className="aip__dot" aria-hidden />
                <span>{STAGE_LABEL[s]}</span>
                {ev?.detail && <span className="aip__detail">{ev.detail}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {error && <p className="notice">{error}</p>}
    </div>
  );
}

function ReviewStep({
  passports,
  chosen,
  onChoose,
  onUpdate,
  onRestart,
}: {
  passports: AIPassport[];
  chosen: number;
  onChoose(i: number): void;
  onUpdate(p: AIPassport): void;
  onRestart(): void;
}) {
  const { setPassport, ruleset, buyerSpec } = useApp();
  const p = passports[chosen];
  const [busy, setBusy] = useState<'validate' | 'explain' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const call = async (kind: 'validate' | 'explain') => {
    setBusy(kind);
    setError(null);
    try {
      const next = kind === 'validate' ? await validate(p, ruleset, buyerSpec) : await explain(p, ruleset, buyerSpec);
      onUpdate(next);
      setDirty(false);
      return next;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const edit = (i: number, patch: Partial<AIMeasurement>) => {
    const ms = p.measurements.map((m, j) => (j === i ? { ...m, ...patch } : m));
    onUpdate({ ...p, measurements: ms });
    setDirty(true);
  };

  const create = async () => {
    const final = dirty ? await call('validate') : p;
    if (final) setPassport(toAppPassport(final));
  };

  const unsupported = p.processing_status === 'unsupported_material' || !p.material_type;
  const pending = p.measurements.filter((m) => m.parameter_id && !usable(m)).length;

  return (
    <div className="source aip__review">
      {passports.length > 1 && (
        <div className="aip__samples">
          <p>
            Belgede <strong>{passports.length} ayrı numune</strong> bulundu. Değerler birleştirilmez; pasaport için bir numune seçin.
          </p>
          <div className="seg seg--wide" role="radiogroup" aria-label="Numune">
            {passports.map((x, i) => (
              <button key={x.passport_id} role="radio" aria-checked={i === chosen} onClick={() => onChoose(i)}>
                {x.sample_label || x.sample_id || `Numune ${i + 1}`}
              </button>
            ))}
          </div>
        </div>
      )}

      <dl className="aip__summary">
        <div>
          <dt>Malzeme</dt>
          <dd>{p.material_type ? MATERIAL_BY_ID[p.material_type].name : 'Desteklenmiyor / belirlenemedi'}</dd>
        </div>
        <div>
          <dt>Numune</dt>
          <dd>{[p.sample_label, p.sample_id, p.batch_id && `parti ${p.batch_id}`].filter(Boolean).join(' · ') || '—'}</dd>
        </div>
        <div>
          <dt>Miktar</dt>
          <dd>{p.quantity != null ? `${String(p.quantity).replace('.', ',')} ${p.quantity_unit ?? ''}` : 'Belgede yok'}</dd>
        </div>
        <div>
          <dt>Ölçüm</dt>
          <dd>
            {p.measurements.length} çıkarıldı · {p.measurements.length - pending} kurallarda kullanılabilir
          </dd>
        </div>
      </dl>

      {p.material_candidates.length > 0 && p.input_kind === 'image' && (
        <div className="aip__block">
          <h4>Aday malzeme kategorileri (yalnızca görsel)</h4>
          <ul>
            {p.material_candidates.map((c) => (
              <li key={c.material_id}>
                <strong>{c.label}</strong> — {c.note}
              </li>
            ))}
          </ul>
        </div>
      )}

      {p.extraction_warnings.length > 0 && (
        <ul className="aip__warnings">
          {p.extraction_warnings.map((w) => (
            <li key={w}>{w.replace(/^\[doğrulama\] /, '')}</li>
          ))}
        </ul>
      )}

      {p.measurements.length > 0 && (
        <div className="aip__block">
          <h4>Çıkarılan ölçümler — inceleyin, düzeltin, onaylayın</h4>
          <p className="journey__hint">
            Yapay zekâ değerleri belgede yazıldığı gibi okur; birim dönüşümü ve doğrulama Python’da yapılır. Yalnızca kaynak metinde doğrulanan veya sizin
            onayladığınız değerler kurallarda kullanılır. Eksik değerler tahminle doldurulmaz.
          </p>
          <div className="aip__tablewrap">
            <table className="ledger aip__table">
              <thead>
                <tr>
                  <th>Parametre</th>
                  <th>Belgedeki değer</th>
                  <th>Normalize</th>
                  <th>Kaynak</th>
                  <th>Durum</th>
                  <th>Onay</th>
                </tr>
              </thead>
              <tbody>
                {p.measurements.map((m, i) => (
                  <tr key={`${m.parameter_as_written}-${i}`} data-usable={usable(m)}>
                    <td>
                      {m.parameter_label}
                      {m.parameter_as_written !== m.parameter_label && <span className="muted"> ({m.parameter_as_written})</span>}
                    </td>
                    <td>
                      <input
                        className="aip__val"
                        value={m.original_value}
                        aria-label={`${m.parameter_label} değeri`}
                        onChange={(e) => edit(i, { original_value: e.target.value, provenance: 'USER_PROVIDED' })}
                      />
                      <input
                        className="aip__unit"
                        value={m.original_unit ?? ''}
                        aria-label={`${m.parameter_label} birimi`}
                        onChange={(e) => edit(i, { original_unit: e.target.value || null, provenance: 'USER_PROVIDED' })}
                      />
                    </td>
                    <td className="num">
                      {m.normalized_value == null ? '—' : `${m.qualifier ?? ''}${fmt(m.normalized_value)} ${m.normalized_unit ?? ''}`}
                      <div className="muted">{BASIS_LABEL[m.measurement_basis]}</div>
                    </td>
                    <td className="aip__src">
                      {m.source_page != null && <span className="mono">s. {m.source_page} </span>}
                      {m.source_excerpt && <q>{m.source_excerpt}</q>}
                      {m.measurement_method && <div className="muted">{m.measurement_method}</div>}
                    </td>
                    <td>
                      <span className="stamp" data-tone={toneOf(m)}>
                        {STATUS_LABEL[m.extraction_status].label}
                      </span>
                      {m.status_note && <div className="muted">{m.status_note}</div>}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={m.user_verified}
                        disabled={!m.parameter_id || ['instruction_text', 'unit_mismatch', 'out_of_range', 'not_numeric'].includes(m.extraction_status)}
                        aria-label={`${m.parameter_label} değerini onayla`}
                        onChange={(e) => edit(i, { user_verified: e.target.checked })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!unsupported && (
        <>
          <div className="aip__block">
            <h4>Eksik kritik bilgiler</h4>
            {p.missing_critical_fields.length === 0 ? (
              <p>Değerlendirilen rotalar için kritik eksik yok.</p>
            ) : (
              <ul className="aip__missing">
                {p.missing_critical_fields.map((m) => (
                  <li key={m.parameter_id}>
                    <strong>{m.label}</strong> <span className="muted">— {m.routes.join(', ')}</span>
                    {m.recommended_test && <div>Önerilen test: {m.recommended_test}</div>}
                    <Claims claims={m.why} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="aip__block">
            <h4>Aday kullanım alanları (kural motoru)</h4>
            <ul className="passport__uses">
              {p.candidate_applications.map((a) => (
                <li key={a.route_id}>
                  <span>{a.route_name}</span>
                  <span className="stamp" data-tone={VERDICT_META[a.verdict].tone}>
                    {VERDICT_META[a.verdict].label}
                  </span>
                </li>
              ))}
            </ul>
            <p className="passport__fine">Kararları yapay zekâ değil, deterministik kural motoru verir. Sertifikasyon değildir.</p>
          </div>
          <ExplanationBlock p={p} />
        </>
      )}

      {error && <p className="notice">{error}</p>}
      <div className="passport__actions">
        {!unsupported && (
          <>
            <button className="btn btn--small" disabled={!!busy} onClick={() => void call('validate')}>
              {busy === 'validate' ? 'Doğrulanıyor…' : dirty ? 'Düzeltmeleri doğrula ●' : 'Yeniden doğrula'}
            </button>
            <button className="btn btn--small" disabled={!!busy} onClick={() => void call('explain')} title="Bilimsel kaynaklar aranır ve yapay zekâ kaynaklı açıklama üretir">
              {busy === 'explain' ? 'Bilimsel kaynaklar aranıyor…' : p.explanation_status === 'not_run' ? 'Kaynaklı açıklama üret' : 'Açıklamayı yenile'}
            </button>
            <button className="btn btn--primary btn--small" disabled={!!busy} onClick={() => void create()}>
              Pasaportu oluştur →
            </button>
          </>
        )}
        <button className="btn btn--ghost btn--small" onClick={onRestart}>
          Yeni analiz
        </button>
      </div>
    </div>
  );
}

export function ExplanationBlock({ p }: { p: AIPassport }) {
  if (p.explanation_status === 'not_run') return null;
  const withClaims = p.candidate_applications.filter((a) => a.claims.length || a.conditions.length);
  return (
    <div className="aip__block">
      <h4>Kaynaklı açıklama</h4>
      {p.explanation_status === 'insufficient_evidence' && <p className="notice notice--plain">Bilgi tabanında yeterli kanıt bulunamadı; desteklenmeyen ifade gösterilmiyor.</p>}
      {p.explanation_status === 'failed' && <p className="notice">Açıklama üretilemedi.</p>}
      {withClaims.map((a) => (
        <div key={a.route_id} className="aip__route">
          <strong>{a.route_name}</strong>
          {a.conditions.length > 0 && <div className="muted">Koşullar: {a.conditions.join(' · ')}</div>}
          <Claims claims={a.claims} />
          <div className="passport__fine">{a.caveat}</div>
        </div>
      ))}
      {p.explanation_limitations.length > 0 && (
        <ul className="aip__limits">
          {p.explanation_limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {p.retrieval && (
        <details className="passport__details">
          <summary>
            Erişim: {p.retrieval.method} · {p.retrieval.chunksRetrieved} parça · {p.evidence_references.length} kaynak atfı doğrulandı
          </summary>
          <ul className="aip__refs">
            {p.evidence_references.map((c) => (
              <li key={c.chunkId}>
                <Cite c={c} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Claims({ claims }: { claims: CitedClaim[] }) {
  if (!claims.length) return null;
  return (
    <ul className="aip__claims">
      {claims.map((c) => (
        <li key={c.statement}>
          {c.statement}{' '}
          {c.citations.map((x) => (
            <Cite key={x.chunkId} c={x} short />
          ))}
        </li>
      ))}
    </ul>
  );
}

function Cite({ c, short = false }: { c: Citation; short?: boolean }) {
  const where = [c.page != null && `s. ${c.page}`, c.section && `§ ${c.section}`, c.table].filter(Boolean).join(', ');
  const label = short ? `[${c.title.split(/[\s:—-]+/).slice(0, 3).join(' ')}… ${c.year ?? ''}${where ? `, ${where}` : ''}]` : `${c.title} (${c.year ?? 's.d.'})${where ? ` — ${where}` : ''}`;
  return c.url ? (
    <a className="aip__cite" href={c.url} target="_blank" rel="noreferrer" title={`${c.title} · ${c.kind === 'claim' ? 'kaynak kataloğu kaydı' : 'belge parçası'}`}>
      {label}
    </a>
  ) : (
    <span className="aip__cite">{label}</span>
  );
}

function toneOf(m: AIMeasurement): string {
  if (m.user_verified) return 'ok';
  const t = STATUS_LABEL[m.extraction_status].tone;
  return t === 'user' ? 'ok' : t;
}

function fmt(v: number | string | boolean) {
  if (typeof v === 'boolean') return v ? 'Evet' : 'Hayır';
  return String(v).replace('.', ',');
}
