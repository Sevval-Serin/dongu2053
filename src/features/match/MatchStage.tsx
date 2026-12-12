import { useEffect, useMemo, useState } from 'react';
import type { MaterialPassport } from '../../domain/models';
import { MATERIAL_BY_ID } from '../../data/materials';
import { SOURCE_BY_ID } from '../../data/sources';
import { discoverFlows } from '../../engine/graph';
import {
  CRITERIA,
  CRITERION_LABEL,
  DEFAULT_WEIGHTS,
  STATUS_META,
  fmtKm,
  fmtPts,
  matchApi,
  type Candidate,
  type CompareResponse,
  type DiscoverResponse,
  type ExplainResponse,
  type Pathway,
  type Weights,
} from '../../services/match';
import { useNetwork } from '../../state/data';
import { useMatch } from '../../state/match';
import { useCircular } from '../../state/circular';
import { useApp } from '../../state/store';
import { LegacyDemoMatch } from '../journey/Stages';
import './match.css';

const ORIGIN_LABEL: Record<string, string> = {
  manual: 'Manuel pasaport · kullanıcı verisi',
  ai: 'Yapay zekâ pasaportu',
  'literature-sample': 'Literatür numunesi · KARDEMİR değil',
  demo: 'Demo pasaportu · simülasyon',
};

const PRE_LABEL = { done: 'yapılmış', required: 'gerekli', not_stated: 'belirtilmedi → gerekli sayıldı' } as const;
const HC_MARK = { pass: '✓', fail: '✕', unknown: '?' } as const;

export function MatchStage({ passport }: { passport: MaterialPassport }) {
  const { ruleset, buyerSpec } = useApp();
  const m = useMatch();
  const key = JSON.stringify([passport.id, passport.measurements.length, ruleset, buyerSpec, m.weights]);

  useEffect(() => {
    const t = window.setTimeout(() => void useMatch.getState().run(passport, { ruleset, buyerSpec }), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const result = m.passportId === passport.id ? m.result : null;

  if (m.status === 'error' && !result) {
    return (
      <div className="match">
        <p className="notice">
          <strong>Eşleştirme motoruna ulaşılamadı.</strong> {m.error} Eşleştirme motoru sunucuda çalışır; tarayıcıda aday tesis, skor veya mesafe üretilmez.
        </p>
        <button className="btn btn--small" onClick={() => void m.run(passport, { ruleset, buyerSpec })}>
          Tekrar dene
        </button>
        <details className="section match__legacy">
          <summary>Faz 01 çevrimdışı demosu (yalnızca simüle alıcılar)</summary>
          <LegacyDemoMatch passport={passport} />
        </details>
      </div>
    );
  }
  if (!result) {
    return (
      <div className="match">
        <div className="match__loading" role="status">
          <span className="match__spinner" aria-hidden /> Teknik filtreler uygulanıyor, adaylar sıralanıyor…
        </div>
      </div>
    );
  }
  return <MatchView passport={passport} d={result} busy={m.status === 'loading'} />;
}

function MatchView({ passport, d, busy }: { passport: MaterialPassport; d: DiscoverResponse; busy: boolean }) {
  const { selected, select, compare, toggleCompare } = useMatch();
  const mat = MATERIAL_BY_ID[d.material.id];
  const all = [...d.candidates, ...d.simulated, ...d.excluded];
  const sel = all.find((c) => c.candidateId === selected) ?? null;
  const conditional = d.candidates.filter((c) => c.status !== 'insufficient_data').length;

  return (
    <div className={`match${busy ? ' is-busy' : ''}`} style={{ ['--mat' as string]: mat.color }}>
      <section className="match__material">
        <span className="mono match__kicker">Analiz edilen malzeme</span>
        <h3>{d.material.name}</h3>
        <p className="match__sub">
          {d.passport.label} · {ORIGIN_LABEL[d.passport.origin] ?? d.passport.origin}
        </p>
        <dl className="match__facts">
          <div>
            <dt>Kullanılan ölçüm</dt>
            <dd>{d.passport.measurementsUsed}</dd>
          </div>
          <div>
            <dt>Arz miktarı</dt>
            <dd>{d.passport.quantity ? `${d.passport.quantity.value.toLocaleString('tr-TR')} ${d.passport.quantity.unit}` : 'bilinmiyor'}</dd>
          </div>
          <div>
            <dt>Kaynak tesis</dt>
            <dd>{d.source.name}</dd>
          </div>
        </dl>
        {d.passport.measurementsIgnored.length > 0 && (
          <p className="match__warn">Onay bekleyen {d.passport.measurementsIgnored.length} yapay zekâ değeri kullanılmadı: {d.passport.measurementsIgnored.join(', ')}.</p>
        )}
      </section>

      <div className="match__tally" aria-live="polite">
        <span>
          <strong>{d.candidates.length}</strong> gerçek tesis adayı
        </span>
        <span>
          <strong>{conditional}</strong> teknik olarak değerlendirilebilir
        </span>
        <span>
          <strong>{d.excluded.length}</strong> elendi
        </span>
        <span>
          <strong>{d.simulated.length}</strong> simüle alıcı
        </span>
      </div>

      <section className="section">
        <h3 className="section__title">Aday tesisler</h3>
        {d.candidates.length === 0 && <p className="notice notice--plain">Bu pasaport için teknik filtreleri geçen gerçek tesis adayı yok. Alternatif dönüşüm yollarına bakın.</p>}
        <ol className="cands">
          {d.candidates.map((c) => (
            <CandidateCard key={c.candidateId} c={c} active={c.candidateId === selected} onSelect={() => select(c.candidateId)} compared={compare.includes(c.candidateId)} onCompare={() => toggleCompare(c.candidateId)} />
          ))}
        </ol>
        {d.rankingNotes.length > 0 && (
          <details className="match__notes">
            <summary>Sıralama neden kesin değil? ({d.rankingNotes.length})</summary>
            <ul>
              {d.rankingNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {compare.length >= 2 && <ComparePanel passport={passport} ids={compare} />}

      {sel && <PathwayView d={d} c={sel} />}

      <AlternativePathways d={d} />

      {d.simulated.length > 0 && (
        <section className="section">
          <h3 className="section__title">Simülasyon alıcıları</h3>
          <p className="notice notice--plain">
            <strong>Gerçek değildir.</strong> Kaynakla doğrulanmış gerçek alıcı bulunamayan rotaların motor tarafından nasıl değerlendirildiğini gösteren temsili profiller.
            Ayrı veri kümesindedir; haritada gösterilmez ve gerçek aday sıralamasına girmez.
          </p>
          <ol className="cands cands--sim">
            {d.simulated.map((c) => (
              <CandidateCard key={c.candidateId} c={c} active={c.candidateId === selected} onSelect={() => select(c.candidateId)} compared={compare.includes(c.candidateId)} onCompare={() => toggleCompare(c.candidateId)} />
            ))}
          </ol>
        </section>
      )}

      {d.excluded.length > 0 && (
        <details className="section match__excluded">
          <summary>
            Elenen adaylar ({d.excluded.length}) <span className="muted">· teknik filtre skordan önce gelir</span>
          </summary>
          <ul>
            {d.excluded.map((c) => (
              <li key={c.candidateId}>
                <strong>{c.facility.name}</strong> — {c.route.name}
                <span className="match__sub">{c.hardConstraints.filter((h) => h.blocking && h.status === 'fail').map((h) => h.detail).join(' ')}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <WeightsEditor />

      <details className="section match__limits">
        <summary>Sınırlamalar ve yöntem</summary>
        <ul>
          {d.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
          <li>{d.evidence.note}</li>
          <li>{d.ai.role}</li>
        </ul>
      </details>
      <p className="journey__hint">{d.disclaimer}</p>
    </div>
  );
}

// ───────────────────────────── Candidate card ─────────────────────────────

function ScoreBar({ c }: { c: Candidate }) {
  if (!c.score) return null;
  const s = c.score;
  return (
    <div className="scorebar" title={s.interpretation}>
      <div className="scorebar__track">
        <span className="scorebar__fill" style={{ width: `${s.score}%` }} />
        <span className="scorebar__pot" style={{ left: `${s.score}%`, width: `${Math.max(0, s.upperBound - s.score)}%` }} />
      </div>
      <div className="scorebar__legend mono">
        <span>
          <strong>{fmtPts(s.score, 0)}</strong>/100
        </span>
        <span>veri kapsamı %{Math.round(s.coverage * 100)}</span>
        {s.upperBound > s.score + 0.5 && <span>en fazla {fmtPts(s.upperBound, 0)}</span>}
      </div>
    </div>
  );
}

function CandidateCard({ c, active, onSelect, compared, onCompare }: { c: Candidate; active: boolean; onSelect(): void; compared: boolean; onCompare(): void }) {
  const [open, setOpen] = useState(false);
  const meta = STATUS_META[c.status];
  const pre = c.pretreatment.filter((p) => p.status !== 'done');
  const where = c.facility.provinceName ?? c.facility.region ?? '—';
  const dist =
    c.logistics.distanceStatus === 'computed'
      ? c.logistics.distanceBasis === 'same_site'
        ? 'aynı saha'
        : `${fmtKm(c.logistics.distanceKm)} kuş uçuşu`
      : c.kind === 'simulated_buyer'
        ? 'konum yok (simüle)'
        : 'konum doğrulanmadı';
  return (
    <li className={`cand${active ? ' is-active' : ''} cand--${c.status}`}>
      <button className="cand__main" onClick={onSelect} aria-pressed={active}>
        <span className="cand__rank mono">{c.rank != null ? String(c.rank).padStart(2, '0') : '—'}</span>
        <span className="cand__body">
          <span className="cand__name">{c.facility.name}</span>
          <span className="cand__meta">
            {where} · {c.route.name}
          </span>
        </span>
        <span className="stamp" data-tone={meta.tone}>
          {meta.label}
        </span>
      </button>
      <ScoreBar c={c} />
      <div className="cand__chips">
        <span className="chip mono" title={c.logistics.note}>
          ⟷ {dist}
        </span>
        <span className={`chip mono chip--acc-${c.facility.acceptance}`} title={c.facility.acceptanceBasis ?? ''}>
          {c.facility.acceptanceLabel}
        </span>
        {pre.map((p) => (
          <span key={p.step} className={`chip chip--pre chip--${p.status}`} title={p.reason}>
            {p.step}
          </span>
        ))}
      </div>
      <p className="cand__why">{c.explanation.whyRecommended}</p>
      <div className="cand__actions">
        <button className="btn btn--ghost btn--small" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Ayrıntıları gizle' : 'Teknik ayrıntılar'}
        </button>
        <label className="cand__cmp">
          <input type="checkbox" checked={compared} onChange={onCompare} /> Karşılaştır
        </label>
      </div>
      {open && <CandidateDetails c={c} />}
    </li>
  );
}

function CandidateDetails({ c }: { c: Candidate }) {
  const { passport, ruleset, buyerSpec } = useApp();
  const weights = useMatch((s) => s.weights);
  const [ex, setEx] = useState<{ state: 'idle' | 'loading' | 'done' | 'error'; data?: ExplainResponse; error?: string }>({ state: 'idle' });
  const runExplain = async () => {
    if (!passport) return;
    setEx({ state: 'loading' });
    try {
      setEx({ state: 'done', data: await matchApi.explain(passport, { ruleset, buyerSpec, weights }, c.candidateId, true) });
    } catch (e) {
      setEx({ state: 'error', error: (e as Error).message });
    }
  };
  const e = c.explanation;
  return (
    <div className="cand__details">
      <h4>Zorunlu koşullar (Aşama A)</h4>
      <ul className="hc">
        {c.hardConstraints.map((h) => (
          <li key={h.id} className={`hc__item is-${h.status}`}>
            <span className="hc__mark mono" aria-hidden>
              {HC_MARK[h.status]}
            </span>
            <span>
              <strong>{h.label}</strong>
              {h.blocking && h.status === 'fail' ? ' · eleyici' : ''}
              <span className="hc__detail">{h.detail}</span>
            </span>
          </li>
        ))}
      </ul>

      <h4>Skor katkıları (Aşama B)</h4>
      <ul className="contrib">
        {c.criteria.map((x) => (
          <li key={x.id} className={x.assessed ? '' : 'is-na'}>
            <span className="contrib__label">
              {x.label} <span className="mono muted">%{Math.round(x.weight * 100)}</span>
            </span>
            <span className="contrib__bar" aria-hidden>
              <span style={{ width: `${x.maxPoints ? ((x.points ?? 0) / x.maxPoints) * 100 : 0}%` }} />
            </span>
            <span className="contrib__pts mono">{x.assessed ? `${fmtPts(x.points)} / ${fmtPts(x.maxPoints)}` : 'değerlendirilmedi'}</span>
            <span className="contrib__basis">{x.basis}</span>
          </li>
        ))}
      </ul>
      {c.score && <p className="journey__hint">{c.score.interpretation}</p>}

      <div className="cand__cols">
        <div>
          <h4>Karşılanan gereksinimler</h4>
          {e.requirementsMet.length ? (
            <ul className="tick">
              {e.requirementsMet.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">Karar üretebilen bir gereksinim karşılanmadı veya değerlendirilemedi.</p>
          )}
          {e.requirementsNotMet.length > 0 && (
            <>
              <h4>Karşılanmayan</h4>
              <ul className="cross">
                {e.requirementsNotMet.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div>
          <h4>Eksik bilgiler</h4>
          <ul className="missing">
            {c.missingInformation.map((mi) => (
              <li key={mi.key + mi.kind}>
                <strong>{mi.label}</strong>
                {mi.critical && <span className="criteria__crit mono">kritik</span>}
                <span className="hc__detail">{mi.why}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <h4>Değerlendirilen özellikler</h4>
      <p className="cand__props">{e.propertiesEvaluated.join(' · ') || '—'}</p>

      <h4>Lojistik</h4>
      <p className="cand__props">
        {c.logistics.note} {c.logistics.rail.note} Maliyet ve emisyon: doğrulanmış katsayı yok, bu fazda hesaplanmadı.
      </p>

      <h4>Alım kapasitesi</h4>
      <p className="cand__props">{e.capacity}</p>

      {c.risks.length > 0 && (
        <>
          <h4>Riskler</h4>
          <ul className="cross">
            {c.risks.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      )}

      <h4>Bilimsel kaynaklar</h4>
      {c.evidence.length ? (
        <ul className="refs">
          {c.evidence.map((r) => (
            <li key={r.chunkId}>
              {r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer">
                  {r.title}
                </a>
              ) : (
                r.title
              )}{' '}
              <span className="muted mono">
                {r.year ?? 's.d.'}
                {r.page ? ` · s. ${r.page}` : ''} · {r.matchedBy}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Bilgi tabanında bu rota için kaynak parçası bulunamadı.</p>
      )}
      <p className="journey__hint">Diğer: {e.sourcesUsed.slice(0, 6).join(' · ')}</p>

      <h4>Neden diğerlerinden önde?</h4>
      <p className="cand__props">{e.advantage}</p>

      <div className="ai-explain">
        {ex.state === 'idle' && (
          <button className="btn btn--small" onClick={() => void runExplain()}>
            Yapay zekâ ile kaynaklı açıklama
          </button>
        )}
        {ex.state === 'loading' && <p className="muted">Kaynaklar getiriliyor ve açıklama hazırlanıyor…</p>}
        {ex.state === 'error' && <p className="match__warn">{ex.error}</p>}
        {ex.state === 'done' && ex.data && <AIExplanation x={ex.data} />}
      </div>
    </div>
  );
}

function AIExplanation({ x }: { x: ExplainResponse }) {
  const ai = x.ai;
  if (ai.status === 'not_configured')
    return (
      <p className="notice notice--plain">
        <strong>Yapay zekâ açıklaması üretilmedi.</strong> {ai.limitations[0]} Yukarıdaki açıklama deterministik motordan gelir ve geçerlidir; sahte yapay zekâ metni üretilmez.
      </p>
    );
  if (ai.status === 'failed')
    return (
      <p className="notice notice--plain">
        <strong>Yapay zekâ açıklaması alınamadı.</strong> {ai.error?.message} Deterministik açıklama geçerlidir.
      </p>
    );
  return (
    <div className="ai-explain__body">
      <span className="mono match__kicker">Yapay zekâ açıklaması · yalnızca getirilen kaynaklar · {ai.retrieval?.method}</span>
      {ai.narrative && <p>{ai.narrative}</p>}
      {ai.claims.length > 0 && (
        <ul className="claims">
          {ai.claims.map((cl) => (
            <li key={cl.statement}>
              {cl.statement}
              <blockquote>“{cl.quote}”</blockquote>
              <span className="muted mono">
                {cl.citations.map((ci) => `${ci.title} (${ci.year ?? 's.d.'}${ci.page ? `, s. ${ci.page}` : ''})`).join('; ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {ai.missingWhy.length > 0 && (
        <>
          <h4>Eksik veriler neden önemli?</h4>
          <ul>
            {ai.missingWhy.map((m) => (
              <li key={m.key}>
                <strong>{m.key}</strong>: {m.why}
              </li>
            ))}
          </ul>
        </>
      )}
      {ai.alternativePathways.length > 0 && (
        <>
          <h4>Alternatif dönüşüm yolları</h4>
          <ul>
            {ai.alternativePathways.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </>
      )}
      {ai.limitations.length > 0 && <p className="journey__hint">{ai.limitations.join(' ')}</p>}
    </div>
  );
}

// ───────────────────────────── Compare ─────────────────────────────

function ComparePanel({ passport, ids }: { passport: MaterialPassport; ids: string[] }) {
  const { ruleset, buyerSpec } = useApp();
  const { weights, clearCompare } = useMatch();
  const [res, setRes] = useState<{ key: string; data?: CompareResponse; error?: string } | null>(null);
  const key = JSON.stringify([ids, weights, ruleset, buyerSpec, passport.id]);
  useEffect(() => {
    let alive = true;
    matchApi
      .compare(passport, { ruleset, buyerSpec, weights }, ids)
      .then((data) => alive && setRes({ key, data }))
      .catch((e: Error) => alive && setRes({ key, error: e.message }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const data = res?.key === key ? res.data : undefined;
  return (
    <section className="section compare">
      <header className="compare__head">
        <h3 className="section__title">Karşılaştırma</h3>
        <button className="btn btn--ghost btn--small" onClick={clearCompare}>
          Temizle
        </button>
      </header>
      {res?.error && <p className="match__warn">{res.error}</p>}
      {!data && !res?.error && <p className="muted">Karşılaştırılıyor…</p>}
      {data && (
        <>
          <div className="compare__grid" style={{ gridTemplateColumns: `minmax(110px, 1fr) repeat(${data.candidates.length}, minmax(0, 1fr))` }}>
            <span />
            {data.candidates.map((c) => (
              <span key={c.candidateId} className="compare__col">
                <strong>{c.facility.name}</strong>
                <span className="stamp" data-tone={STATUS_META[c.status].tone}>
                  {STATUS_META[c.status].label}
                </span>
              </span>
            ))}
            {data.criteria.map((row) => (
              <CompareRow key={row.criterion} row={row} />
            ))}
            <span className="compare__label">Toplam / kapsam</span>
            {data.candidates.map((c) => (
              <span key={c.candidateId} className="mono compare__cell">
                {c.score ? `${fmtPts(c.score.score, 0)} · %${Math.round(c.score.coverage * 100)}` : 'elendi'}
              </span>
            ))}
            <span className="compare__label">Mesafe</span>
            {data.candidates.map((c) => (
              <span key={c.candidateId} className="mono compare__cell">
                {fmtKm(c.logistics.distanceKm)}
              </span>
            ))}
          </div>
          {data.pairwise.map((p) => (
            <p key={p} className="cand__props">
              {p}
            </p>
          ))}
          {data.warnings.map((w) => (
            <p key={w} className="match__warn">
              {w}
            </p>
          ))}
        </>
      )}
    </section>
  );
}

function CompareRow({ row }: { row: CompareResponse['criteria'][number] }) {
  return (
    <>
      <span className="compare__label">
        {row.label}
        {!row.comparable && <span className="muted"> · karşılaştırılamaz</span>}
      </span>
      {row.values.map((v) => (
        <span key={v.candidateId} className={`compare__cell${row.leader === v.candidateId ? ' is-lead' : ''}`} title={v.basis}>
          {v.assessed ? (
            <>
              <span className="compare__bar" aria-hidden>
                <span style={{ width: `${(v.score ?? 0) * 100}%` }} />
              </span>
              <span className="mono">{fmtPts(v.points)}</span>
            </>
          ) : (
            <span className="muted mono">veri yok</span>
          )}
        </span>
      ))}
    </>
  );
}

// ───────────────────────────── Pathway visualisation ─────────────────────────────

function PathwayView({ d, c }: { d: DiscoverResponse; c: Candidate }) {
  const { setFlowMaterial, setActiveFlow, setPanel } = useApp();
  const showInScene = useMatch((s) => s.showInScene);
  const network = useNetwork();
  const flow = useMemo(() => {
    const flows = discoverFlows(network, d.material.id).filter((f) => f.routeId === c.route.id);
    return flows.sort((a, b) => b.edgeIds.length - a.edgeIds.length)[0];
  }, [network, d.material.id, c.route.id]);
  const pw = d.pathways.find((p) => p.routeId === c.route.id);
  const material = c.pathway.filter((s) => s.carrier !== 'mainline');
  const stepState = (pre: string[]) => {
    const st = pre.map((p) => c.pretreatment.find((x) => x.step === p)?.status ?? 'not_stated');
    return st.includes('required') ? 'required' : st.length && st.every((s) => s === 'done') ? 'done' : st.length ? 'not_stated' : 'none';
  };
  const goScene = () => {
    if (!flow) return;
    useCircular.getState().showAllocation(false);
    showInScene(c.candidateId);
    setFlowMaterial(d.material.id);
    setActiveFlow(flow.id);
    setPanel('journey-min');
  };
  const goMap = () => {
    showInScene(null);
    window.location.hash = '';
  };
  return (
    <section className="section pathway">
      <h3 className="section__title">Dönüşüm yolu · {c.facility.name}</h3>
      <ol className="pathway__chain">
        <li className="pathway__node pathway__node--src">
          <span className="mono">Kaynak</span>
          <strong>{d.source.name}</strong>
        </li>
        {material.map((s, i) => (
          <li key={s.relationId} className={`pathway__node pathway__node--${stepState(s.pretreatment)}`} style={{ animationDelay: `${(i + 1) * 120}ms` }}>
            <span className="mono">{s.process || s.carrier}</span>
            <strong>{s.toLabel}</strong>
            {s.pretreatment.length > 0 && <span className="pathway__pre">{s.pretreatment.join(' · ')}</span>}
            <span className="pathway__ev mono">{s.evidence.toLowerCase()}</span>
          </li>
        ))}
        <li className="pathway__node pathway__node--dst" style={{ animationDelay: `${(material.length + 1) * 120}ms` }}>
          <span className="mono">{c.kind === 'simulated_buyer' ? 'Simüle hedef' : 'Aday hedef'}</span>
          <strong>{c.facility.name}</strong>
          <span className="pathway__pre">{c.facility.acceptanceLabel}</span>
        </li>
      </ol>
      <div className="pathway__legend mono">
        <span className="pathway__key pathway__key--done">yapılmış</span>
        <span className="pathway__key pathway__key--required">gerekli</span>
        <span className="pathway__key pathway__key--not_stated">durumu belirtilmedi</span>
      </div>
      <ul className="pathway__pre-list">
        {c.pretreatment.map((p) => (
          <li key={p.step}>
            <strong>{p.step}</strong> — {PRE_LABEL[p.status]}. <span className="muted">{p.reason}</span>
          </li>
        ))}
      </ul>
      {pw && <p className="journey__hint">{pw.patternNote}</p>}
      <div className="cand__actions">
        <button className="btn btn--primary btn--small" disabled={!flow} onClick={goScene} title={flow ? '' : 'Bu rota Karabük sahnesinde tanımlı değil'}>
          Karabük 3B sahnesinde göster
        </button>
        {c.kind === 'facility' && (
          <button className="btn btn--small" onClick={goMap}>
            Türkiye haritasında göster
          </button>
        )}
      </div>
    </section>
  );
}

// ───────────────────────────── Alternative pathways ─────────────────────────────

function AlternativePathways({ d }: { d: DiscoverResponse }) {
  return (
    <section className="section">
      <h3 className="section__title">Alternatif dönüşüm yolları</h3>
      <ul className="alts">
        {d.pathways.map((p) => (
          <AltPathway key={p.routeId} p={p} />
        ))}
      </ul>
    </section>
  );
}

const VERDICT_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'unknown'> = { suitable: 'ok', conditional: 'warn', unsuitable: 'bad', insufficient: 'unknown' };

function AltPathway({ p }: { p: Pathway }) {
  return (
    <li className="alt">
      <header className="alt__head">
        <strong>{p.routeName}</strong>
        <span className="stamp" data-tone={VERDICT_TONE[p.technicalVerdict] ?? 'unknown'}>
          {p.technicalLabel}
        </span>
      </header>
      <p className="alt__chain mono">{p.steps.filter((s) => s.carrier !== 'mainline').map((s) => s.toLabel).join(' → ')}</p>
      {p.blockers.length > 0 && <p className="match__warn">Engel: {p.blockers.join(' ')}</p>}
      {p.resolvableByPretreatment.length > 0 && (
        <p className="cand__props">
          Ön işlem sonrası değerlendirilebilir: {p.resolvableByPretreatment.map((r) => `${r.label} → ${r.pretreatment}`).join('; ')}
        </p>
      )}
      {p.missingTests.length > 0 && <p className="cand__props">Gerekli testler: {p.missingTests.join(', ')}</p>}
      <details>
        <summary>Koşullar, riskler ve kaynaklar</summary>
        <ul>
          {p.conditions.map((c) => (
            <li key={c.requirementId}>
              {c.label} — <span className="mono">{c.status}</span>
              {c.critical ? ' · kritik' : ''}
              {c.pretreatment ? ` · ön işlem: ${c.pretreatment}` : ''}
            </li>
          ))}
        </ul>
        {p.risks.length > 0 && <p className="cand__props">Riskler: {p.risks.join(' · ')}</p>}
        <p className="cand__props">Kaynaklar: {p.sourceIds.map((s) => SOURCE_BY_ID.get(s)?.title.split(' — ')[0] ?? s).join(' · ') || '—'}</p>
        <p className="journey__hint">{p.patternNote}</p>
      </details>
      <p className="journey__hint">
        {p.realCandidates ? `${p.realCandidates} gerçek tesis adayı.` : 'Gerçek tesis adayı yok (yalnızca simüle alıcı).'} {p.caveat}
      </p>
    </li>
  );
}

// ───────────────────────────── Weights ─────────────────────────────

function WeightsEditor() {
  const { weights, setWeights } = useMatch();
  const [draft, setDraft] = useState<Weights>(weights);
  useEffect(() => setDraft(weights), [weights]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (JSON.stringify(draft) !== JSON.stringify(weights) && CRITERIA.some((c) => draft[c] > 0)) setWeights(draft);
    }, 400);
    return () => window.clearTimeout(t);
  }, [draft, weights, setWeights]);
  const total = CRITERIA.reduce((s, c) => s + draft[c], 0) || 1;
  return (
    <details className="section weights">
      <summary>
        Skor ağırlıkları <span className="muted">· prototip varsayımı, kalibre edilmedi</span>
      </summary>
      {CRITERIA.map((c) => (
        <label key={c} className="weights__row">
          <span>{CRITERION_LABEL[c]}</span>
          <input type="range" min={0} max={100} step={5} value={Math.round(draft[c] * 100)} onChange={(e) => setDraft({ ...draft, [c]: Number(e.target.value) / 100 })} />
          <span className="mono">%{Math.round((draft[c] / total) * 100)}</span>
        </label>
      ))}
      <button className="btn btn--ghost btn--small" onClick={() => setDraft(DEFAULT_WEIGHTS)}>
        Varsayılana dön
      </button>
      <p className="journey__hint">
        Ağırlıklar toplamı 1’e normalize edilir. Ağırlık değişikliği yalnızca Aşama B sıralamasını etkiler; teknik filtreler ve durum katmanları değişmez.
      </p>
    </details>
  );
}
