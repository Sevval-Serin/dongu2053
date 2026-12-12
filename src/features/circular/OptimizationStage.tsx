import { useEffect, useMemo, useState } from 'react';
import type { MaterialPassport } from '../../domain/models';
import {
  CAPACITY_MODES,
  DATA_CLASS_META,
  fmtNum,
  fmtQ,
  OBJECTIVES,
  type Alternative,
  type CompareResponse,
  type EconomicResult,
  type ImpactResult,
  type LogisticsResponse,
} from '../../services/circular';
import { loopCandidateIds, selectedAlternative, useCircular } from '../../state/circular';
import { useMatch } from '../../state/match';
import { useApp } from '../../state/store';
import { LegacyImpactStage } from '../journey/Stages';
import { DataClassTag, Kpi } from './DataClass';
import './circular.css';

const ROLE_LABEL = { producer: 'Atık üreticisi', buyer: 'Atığı kullanan işletme', producer_and_buyer: 'Üretici ve kullanıcı (aynı işletme)' } as const;
const STATUS_TONE: Record<string, 'ok' | 'warn' | 'unknown' | 'bad'> = { eligible: 'ok', conditional: 'warn', insufficient_data: 'unknown', excluded: 'bad' };
const BAR_TONES = ['var(--molten)', '#c98a3e', '#9c6b3f', '#7d5a43', '#5f4d44'];

const parseNum = (s: string) => {
  const n = Number(s.replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Stage 5 — Resource optimisation (MILP on the backend) and environmental / economic impact.
 * The four objectives are solved with the same supply, parameters and link set; no single winner is imposed.
 */
export function OptimizationStage({ passport }: { passport: MaterialPassport }) {
  const { ruleset, buyerSpec } = useApp();
  const c = useCircular();
  const [view, setView] = useState<'alloc' | 'logistics' | 'impact'>('alloc');
  const key = JSON.stringify([passport.id, passport.measurements.length, ruleset, buyerSpec, c.capacityMode, c.capacity, c.supply, c.allowRail, c.selectedLoopId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      const st = useCircular.getState();
      if (st.passportId !== passport.id || !st.loops) void st.runLoops(passport, { ruleset, buyerSpec });
      void st.runCompare(passport, { ruleset, buyerSpec });
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const cmp = c.passportId === passport.id ? c.comparison : null;
  const alt = selectedAlternative(c);
  const altKey = `${c.compareStatus}|${c.selectedAlt}|${cmp ? cmp.comparisonId : ''}`;

  // Logistics and impact are fetched only for the view that shows them, and only when their inputs changed.
  useEffect(() => {
    if (!cmp || c.compareStatus !== 'done') return;
    const st = useCircular.getState();
    if (view === 'logistics') void st.runLogistics(passport, { ruleset, buyerSpec });
    if (view === 'impact') void st.runImpact(passport, { ruleset, buyerSpec });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, altKey, c.transportCriterion]);

  return (
    <div className={`circ${c.compareStatus === 'loading' ? ' is-busy' : ''}`}>
      <Controls passport={passport} />
      {c.compareStatus === 'error' && !cmp ? (
        <Offline passport={passport} error={c.compareError} retry={() => void c.runCompare(passport, { ruleset, buyerSpec })} />
      ) : !cmp ? (
        <div className="match__loading" role="status">
          <span className="match__spinner" aria-hidden /> Dört hedef aynı varsayımlarla çözülüyor (MILP · HiGHS). Bu işlem birkaç saniye sürebilir…
        </div>
      ) : (
        <>
          {c.compareStatus === 'loading' && (
            <p className="match__loading circ__rerun" role="status">
              <span className="match__spinner" aria-hidden /> Yeni varsayımlarla yeniden çözülüyor…
            </p>
          )}
          <Alternatives cmp={cmp} />
          {alt && (
            <>
              <div className="seg circ__view" role="tablist" aria-label="Görünüm">
                <button role="tab" aria-selected={view === 'alloc'} aria-checked={view === 'alloc'} onClick={() => setView('alloc')}>
                  Kaynak tahsisi
                </button>
                <button role="tab" aria-selected={view === 'logistics'} aria-checked={view === 'logistics'} onClick={() => setView('logistics')}>
                  Lojistik
                </button>
                <button role="tab" aria-selected={view === 'impact'} aria-checked={view === 'impact'} onClick={() => setView('impact')}>
                  Etki
                </button>
              </div>
              {view === 'alloc' && <AllocationView alt={alt} cmp={cmp} />}
              {view === 'logistics' && <LogisticsView passport={passport} alt={alt} />}
              {view === 'impact' && <ImpactView passport={passport} alt={alt} />}
            </>
          )}
          <p className="journey__hint">{cmp.disclaimer}</p>
        </>
      )}
    </div>
  );
}

function Controls({ passport }: { passport: MaterialPassport }) {
  const c = useCircular();
  const loops = c.passportId === passport.id ? c.loops : null;
  const candidates = useMemo(() => {
    const out = new Map<string, { id: string; label: string; status: string | null }>();
    for (const lp of loops?.loops ?? [])
      for (const s of lp.steps) if (s.candidateId && !out.has(s.candidateId)) out.set(s.candidateId, { id: s.candidateId, label: s.toLabel, status: s.technicalStatusLabel });
    return [...out.values()];
  }, [loops]);
  const hasQty = passport.quantity.value != null && passport.quantity.value > 0;
  const mode = CAPACITY_MODES.find((m) => m.id === c.capacityMode)!;
  const [supplyText, setSupplyText] = useState(c.supply != null ? String(c.supply) : '');
  const restricted = loopCandidateIds(c);
  const chosenLoop = c.selectedLoopId ? loops?.loops.find((l) => l.loopId === c.selectedLoopId) : undefined;
  const missingCaps = c.capacityMode === 'user_override' ? candidates.filter((k) => c.capacity[k.id] == null) : [];
  return (
    <section className="section circ__controls">
      {chosenLoop && restricted && (
        <p className="circ__looptag">
          <span className="mono circ__chosen">Seçilen döngü</span>
          <span>
            {chosenLoop.classLabel} · {chosenLoop.nodes.map((n) => n.label).join(' → ')} — tahsis yalnızca bu yolun {restricted.length} adayıyla yapılır.
          </span>
          <button className="btn btn--small" onClick={() => c.selectLoop(null)}>
            Tüm adaylar
          </button>
        </p>
      )}
      <h3 className="section__title">Veri varsayımları</h3>
      <div className="seg seg--wide" role="radiogroup" aria-label="Kapasite modu">
        {CAPACITY_MODES.map((m) => (
          <button key={m.id} role="radio" aria-checked={c.capacityMode === m.id} onClick={() => c.setCapacityMode(m.id)}>
            {m.label}
          </button>
        ))}
      </div>
      <p className={`journey__hint${c.capacityMode === 'scenario_simulation' ? ' circ__simnote' : ''}`}>{mode.note}</p>
      {missingCaps.length > 0 && (
        <p className="notice circ__capwarn">
          Kapasite bilinmiyor: {missingCaps.map((k) => k.label).join(', ')}. Bu adaylara kapasite girilmeden tahsis yapılmaz (bilinmeyen kapasite sınırsız veya sıfır sayılmaz).
        </p>
      )}
      <div className="circ__fields">
        <div className="manual__row">
          <label htmlFor="c-supply">Arz miktarı</label>
          <div className="manual__unit">
            <input
              id="c-supply"
              inputMode="decimal"
              value={supplyText}
              placeholder={hasQty ? `${passport.quantity.value} (pasaport)` : 'girin'}
              onChange={(e) => {
                setSupplyText(e.target.value);
                c.setSupply(parseNum(e.target.value));
              }}
            />
            <span>t/ay</span>
          </div>
        </div>
        <label className="circ__check">
          <input type="checkbox" checked={c.allowRail} onChange={(e) => c.setAllowRail(e.target.checked)} /> Demiryolu senaryosunu dahil et (bağlantı doğrulanmadı · simülasyon)
        </label>
      </div>
      {c.capacityMode !== 'strict_verified' && candidates.length > 0 && (
        <details className="circ__caps" open={c.capacityMode === 'user_override'}>
          <summary>Kapasite gir (kullanıcı girdisi, t/ay)</summary>
          {candidates.map((k) => (
            <div key={k.id} className="manual__row">
              <label htmlFor={`cap-${k.id}`}>
                {k.label} {k.status && <span className="muted small">· {k.status}</span>}
              </label>
              <div className="manual__unit">
                <input
                  id={`cap-${k.id}`}
                  inputMode="decimal"
                  defaultValue={c.capacity[k.id] != null ? String(c.capacity[k.id]) : ''}
                  placeholder={c.capacityMode === 'scenario_simulation' ? 'senaryo değeri' : 'bilinmiyor'}
                  onChange={(e) => c.setCapacity(k.id, parseNum(e.target.value))}
                />
                <span>t/ay</span>
              </div>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function Alternatives({ cmp }: { cmp: CompareResponse }) {
  const { selectedAlt, selectAlt, objective, setObjective } = useCircular();
  return (
    <section className="section">
      <h3 className="section__title">Optimizasyon hedefi · alternatifler</h3>
      <div className="seg seg--wide" role="radiogroup" aria-label="Optimizasyon hedefi">
        {OBJECTIVES.map((o) => (
          <button key={o.id} role="radio" aria-checked={objective === o.id} onClick={() => setObjective(o.id)}>
            {o.short}
          </button>
        ))}
      </div>
      <div className="circ__alts" role="list">
        {cmp.alternatives.map((a) => (
          <button key={a.label} role="listitem" className={`circ__alt${a.label === selectedAlt ? ' is-selected' : ''}`} onClick={() => selectAlt(a.label)} aria-pressed={a.label === selectedAlt}>
            <span className="circ__altlabel mono">
              {a.label} · {OBJECTIVES.find((o) => o.id === a.objective)?.short}
            </span>
            {a.status === 'optimal' ? (
              <>
                <span>{fmtQ(a.result.indicators.netBenefit)}</span>
                <span>{fmtQ(a.result.indicators.netCo2e)}</span>
                <span>{fmtQ(a.result.indicators.primarySaved)} hammadde</span>
                {a.result.simulationShare != null && <span className="circ__sim">%{fmtNum(a.result.simulationShare * 100)} simülasyon</span>}
              </>
            ) : (
              <span className="circ__altstatus">{a.statusLabel}</span>
            )}
          </button>
        ))}
      </div>
      <p className="journey__hint">{cmp.recommendation.note}</p>
    </section>
  );
}

function AllocationView({ alt, cmp }: { alt: Alternative; cmp: CompareResponse }) {
  const r = alt.result;
  const { setFlowMaterial, setActiveFlow, setPanel } = useApp();
  const { showAllocation, sceneAllocation } = useCircular();
  const used = r.allocations.filter((a) => (a.tonnes.value ?? 0) > 0);
  const total = r.supply.value ?? 0;
  const goScene = () => {
    useMatch.getState().showInScene(null);
    setFlowMaterial(r.material.id as MaterialPassport['sample']['materialId']);
    setActiveFlow(null);
    showAllocation(true);
    setPanel('journey-min');
  };
  return (
    <section className="section">
      <h3 className="section__title">
        {alt.label} · {alt.objectiveLabel}
      </h3>
      <p className="circ__status">
        <span className="stamp" data-tone={r.status === 'optimal' ? 'ok' : r.status === 'infeasible' || r.status === 'solver_error' ? 'bad' : 'unknown'}>
          {r.statusLabel}
        </span>
        <span>
          Veri sınıfı: <DataClassTag c={r.dataClass} />
        </span>
        {r.solver && <span className="mono circ__solver">{r.solver.name} · {r.solver.model} · {fmtNum(r.solver.runtimeMs, 1)} ms</span>}
      </p>
      {r.status !== 'optimal' && (
        <>
          <p className="notice">
            Tahsis gösterilmiyor: {r.statusLabel.toLowerCase()}. {r.status === 'no_admissible_links' && r.capacityMode === 'strict_verified'
              ? 'Gerçek tesislerin alım kapasitesi kaynakla doğrulanmadığı için doğrulanmış kapasite modunda gerçek tahsis yapılmaz.'
              : ''}
          </p>
          {r.requiredData.length > 0 && (
            <>
              <h4 className="circ__h4">Sonuç için gereken veri</h4>
              <ul className="circ__list">
                {r.requiredData.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {r.status === 'optimal' && (
        <>
          <div className="allocbar" role="img" aria-label="Tahsis dağılımı">
            {used.map((a, i) => (
              <span key={a.candidateId} style={{ flexGrow: a.tonnes.value ?? 0, background: BAR_TONES[i % BAR_TONES.length] }} title={`${a.facilityName}: ${fmtQ(a.tonnes)}`} />
            ))}
            {(r.unallocated.value ?? 0) > 0 && <span className="allocbar__rest" style={{ flexGrow: r.unallocated.value ?? 0 }} title="Tahsis edilmeyen" />}
          </div>
          <table className="ledger circ__alloc">
            <thead>
              <tr>
                <th>Alıcı</th>
                <th>Tahsis</th>
                <th>Lojistik</th>
              </tr>
            </thead>
            <tbody>
              {used.map((a, i) => {
                const s = a.shipments[0];
                return (
                  <tr key={a.candidateId}>
                    <td>
                      <span className="circ__swatch" style={{ background: BAR_TONES[i % BAR_TONES.length] }} aria-hidden />
                      {a.facilityName}
                      {a.kind === 'simulated_buyer' && (
                        <span className="ptag" data-cat="SIMULATED">
                          Simüle alıcı
                        </span>
                      )}
                      <span className="circ__sub">
                        <span className="stamp" data-tone={STATUS_TONE[a.status]}>
                          {a.statusLabel}
                        </span>{' '}
                        {a.routeName}
                      </span>
                    </td>
                    <td className="num">
                      {fmtQ(a.tonnes)}
                      <span className="circ__sub">
                        {total > 0 && `%${fmtNum(((a.tonnes.value ?? 0) / total) * 100)} · `}kapasite {fmtQ(a.capacity)} <DataClassTag c={a.capacity.dataClass} note={a.capacity.note} />
                      </span>
                    </td>
                    <td>
                      {s ? (
                        <>
                          {s.modeLabel} · {fmtQ(s.distance)} <DataClassTag c={s.distance.dataClass} note={s.distance.note} />
                          <span className="circ__sub">
                            {s.trips != null ? `${s.trips} sefer/ay` : 'sefer: bilinmiyor'} · {fmtQ(s.cost)}
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td>Tahsis edilmeyen (stok / bertaraf)</td>
                <td className="num">{fmtQ(r.unallocated)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <p className="circ__why">{alt.whyItStandsOut}</p>
          {alt.tradeOffs.length > 0 && (
            <ul className="circ__list circ__trade">
              {alt.tradeOffs.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
          <button className="btn btn--small" onClick={goScene}>
            {sceneAllocation ? 'Sahnede gösteriliyor' : 'Tahsisi 3B sahnede göster'}
          </button>
        </>
      )}
      <CompareTable cmp={cmp} />
      {r.notAdmitted.length > 0 && (
        <details className="section">
          <summary>Tahsis yapılmayan adaylar ({r.notAdmitted.length})</summary>
          <ul className="circ__list">
            {r.notAdmitted.map((n) => (
              <li key={n.candidateId}>
                <strong>{n.facilityName}</strong> — {n.reasons.join(' ')}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="section">
        <summary>Model, kısıtlar ve sınırlamalar</summary>
        <ul className="circ__list">
          {r.constraintsApplied.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        {r.solver && (
          <p className="journey__hint">
            Çözücü: {r.solver.name} ({r.solver.interface}) · {r.solver.variables} değişken ({r.solver.binaries} ikili) · {r.solver.constraints} kısıt · {r.solver.message}
          </p>
        )}
        <ul className="circ__list">
          {r.limitations.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function CompareTable({ cmp }: { cmp: CompareResponse }) {
  const ok = cmp.alternatives.some((a) => a.status === 'optimal');
  if (!ok) return null;
  return (
    <details className="section" open>
      <summary>Alternatiflerin karşılaştırması (aynı arz, aynı parametreler)</summary>
      <table className="ledger circ__cmp">
        <thead>
          <tr>
            <th>Gösterge</th>
            {cmp.alternatives.map((a) => (
              <th key={a.label}>{a.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cmp.table.map((row) => (
            <tr key={row.key}>
              <td>{row.label}</td>
              {row.values.map((v) => (
                <td key={v.label} className={`num${v.best ? ' is-best' : ''}`}>
                  {v.text ?? (v.value == null ? '—' : `${fmtNum(v.value, row.unit === '%' || row.unit.startsWith('TL') ? 0 : 1)}${row.unit === '%' ? '%' : ''}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="journey__hint">
        {cmp.sameAssumptions.note} Kapasite: {CAPACITY_MODES.find((m) => m.id === cmp.sameAssumptions.capacityMode)?.label} · katsayılar:{' '}
        {cmp.sameAssumptions.factorSet === 'scenario' ? `${cmp.sameAssumptions.scenarioId} (simülasyon)` : 'yalnızca doğrulanmış + kullanıcı'}.
      </p>
      {cmp.excludedFromComparison.length > 0 && (
        <p className="journey__hint">Karşılaştırma dışı: {cmp.excludedFromComparison.map((e) => e.facilityName).join(', ')} (ayrıntı: “Tahsis yapılmayan adaylar”).</p>
      )}
    </details>
  );
}

function Pending({ status, error, retry, what }: { status: string; error: string | null; retry(): void; what: string }) {
  if (status === 'error')
    return (
      <div>
        <p className="notice">
          {what} hesaplanamadı: {error}
        </p>
        <button className="btn btn--small" onClick={retry}>
          Tekrar dene
        </button>
      </div>
    );
  return (
    <div className="match__loading" role="status">
      <span className="match__spinner" aria-hidden /> {what} sunucuda hesaplanıyor…
    </div>
  );
}

function factorLine(r: { factorSet: string; scenarioId: string | null }) {
  return r.factorSet === 'scenario'
    ? `Katsayı kaynağı: ${r.scenarioId ?? 'demo-v1'} gösterim senaryosu (SİMÜLASYON) — kaynaklı ölçüm veya piyasa verisi değildir.`
    : 'Katsayı kaynağı: yalnızca kaynakla doğrulanmış katalog ve kullanıcı girdileri; bilinmeyenler “Bilinmiyor” kalır.';
}

/** Transport-mode comparison for the selected alternative (/logistics/optimize). */
function LogisticsView({ passport, alt }: { passport: MaterialPassport; alt: Alternative }) {
  const { ruleset, buyerSpec } = useApp();
  const c = useCircular();
  const l = c.logistics;
  return (
    <section className="section">
      <h3 className="section__title">Taşıma modlarının karşılaştırması</h3>
      <div className="seg" role="radiogroup" aria-label="Önerilen mod ölçütü">
        <button role="radio" aria-checked={c.transportCriterion === 'cost'} onClick={() => c.setTransportCriterion('cost')}>
          Maliyete göre
        </button>
        <button role="radio" aria-checked={c.transportCriterion === 'co2'} onClick={() => c.setTransportCriterion('co2')}>
          CO₂e'ye göre
        </button>
      </div>
      <p className="journey__hint">
        {alt.result.status === 'optimal'
          ? `${alt.label} alternatifinin tonajları her taşıma modu için ayrı ayrı değerlendirilir.`
          : 'Bu alternatifte tahsis yok: her aday için arzın tamamı (kapasiteyle sınırlı) ayrı ayrı değerlendirilir; bu bir tahsis planı değildir.'}
      </p>
      {!l || c.logisticsStatus === 'loading' || c.logisticsStatus === 'error' ? (
        <Pending status={c.logisticsStatus} error={c.logisticsError} what="Lojistik" retry={() => void c.runLogistics(passport, { ruleset, buyerSpec })} />
      ) : (
        <LogisticsTable l={l} />
      )}
    </section>
  );
}

export function LogisticsTable({ l }: { l: LogisticsResponse }) {
  return (
    <>
      {l.links.map((ln) => (
        <div key={ln.candidateId} className="circ__linklog">
          <h4 className="circ__h4">
            {ln.facilityName} · {ln.tonnes ? fmtQ(ln.tonnes) : 'tonaj bilinmiyor'} {ln.tonnes && <DataClassTag c={ln.tonnes.dataClass} note={ln.tonnes.note} />}
          </h4>
          <table className="ledger circ__modes">
            <thead>
              <tr>
                <th>Mod</th>
                <th>Mesafe</th>
                <th>Sefer</th>
                <th>Maliyet</th>
                <th>CO₂e</th>
              </tr>
            </thead>
            <tbody>
              {ln.modes.map((m) => {
                const sh = ln.shipments.find((x) => x.mode === m.mode);
                const rec = ln.recommendedMode === m.mode;
                return (
                  <tr key={m.mode} className={m.applicable ? undefined : 'is-na'} data-mode={m.mode}>
                    <td className={rec ? 'is-rec' : undefined}>
                      {m.label}
                      {rec && <span className="circ__sub">önerilen</span>}
                      {m.scenarioOnly && (
                        <span className="ptag" data-cat="SIMULATED">
                          Senaryo
                        </span>
                      )}
                      {!m.applicable && m.reason && <span className="circ__sub">{m.reason}</span>}
                    </td>
                    <td>
                      {fmtQ(m.distance)} <DataClassTag c={m.distance.dataClass} note={m.distanceNote} />
                    </td>
                    <td className="num">{sh ? (sh.trips != null ? fmtNum(sh.trips) : 'Bilinmiyor') : '—'}</td>
                    <td className="num">{sh ? fmtQ(sh.cost) : '—'}</td>
                    <td className="num">{sh ? fmtQ(sh.co2e, 2) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {ln.issues.length > 0 && (
            <ul className="circ__list">
              {ln.issues.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <div className="indicators">
        <Kpi label="Toplam taşıma maliyeti (önerilen modlar)" q={l.totals.cost} />
        <Kpi label="Toplam taşıma emisyonu" q={l.totals.co2e} digits={2} />
        <Kpi label="Toplam taşıma işi" q={l.totals.tonneKm} />
      </div>
      <p className="journey__hint">{factorLine(l)}</p>
      <details className="section">
        <summary>Yöntem ve sınırlamalar</summary>
        <ul className="circ__list">
          {[...l.method, ...l.limitations].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </details>
      <p className="journey__hint">{l.disclaimer}</p>
    </>
  );
}

/** Environmental and economic impact of the selected alternative (/impact/calculate + /economics/calculate). */
function ImpactView({ passport, alt }: { passport: MaterialPassport; alt: Alternative }) {
  const { ruleset, buyerSpec } = useApp();
  const c = useCircular();
  const r = alt.result;
  if (r.status !== 'optimal') {
    return <p className="notice">Etki hesaplanmadı: {r.statusLabel.toLowerCase()}. Çözülemeyen veya tahsis yapılmayan bir senaryo için etki değeri üretilmez.</p>;
  }
  if (!c.impact || !c.economics || c.impactStatus !== 'done') {
    return <Pending status={c.impactStatus} error={c.impactError} what="Çevresel ve ekonomik etki" retry={() => void c.runImpact(passport, { ruleset, buyerSpec })} />;
  }
  return <ImpactPanels impact={c.impact.impact} economics={c.economics.economics} source={c.impact} warnings={[...c.impact.warnings, ...c.economics.warnings]} />;
}

export function ImpactPanels({ impact, economics: e, source, warnings }: { impact: ImpactResult; economics: EconomicResult; source: { factorSet: string; scenarioId: string | null }; warnings: string[] }) {
  const i = impact.totals;
  return (
    <section className="section">
      {(impact.estimated || e.estimated) && (
        <p className="notice circ__estimate">
          Tahmini değerler: aşağıdaki sonuçlar {DATA_CLASS_META[impact.dataClass].label.toLowerCase()} veriye dayanan planlama tahminleridir; kesin kazanç veya ölçülmüş saha sonucu
          değildir.
        </p>
      )}
      <h3 className="section__title">Çevresel etki · aylık</h3>
      <div className="indicators">
        <Kpi label="Geri kazanılan atık" q={i.recovered} />
        <Kpi label="Birincil hammadde tasarrufu" q={i.primarySaved} />
        <Kpi label="Brüt CO₂e azaltımı" q={i.grossCo2e} digits={1} />
        <Kpi label="İşleme emisyonu" q={i.processingCo2e} digits={2} />
        <Kpi label="Taşıma emisyonu" q={i.transportCo2e} digits={2} />
        <Kpi label="Net CO₂e etkisi" q={i.netCo2e} digits={1} />
        <Kpi label="Potansiyel su tasarrufu" q={i.water} />
      </div>
      <h3 className="section__title circ__gap">Ekonomik etki · aylık (potansiyel)</h3>
      <div className="indicators">
        <Kpi label="Kaçınılan hammadde alımı" q={e.totals.avoidedPurchase} />
        <Kpi label="Kaçınılan bertaraf" q={e.totals.avoidedDisposal} />
        <Kpi label="İşleme maliyeti" q={e.totals.processingCost} />
        <Kpi label="Taşıma maliyeti" q={e.totals.transportCost} />
        <Kpi label="Kurulum maliyeti" q={e.totals.setupCost} />
        <Kpi label="Net potansiyel fayda" q={e.totals.netBenefit} />
      </div>
      <p className="journey__hint">{factorLine(source)} Her değerin veri sınıfı yanındaki etikette, hesaplama notu üzerine gelindiğinde görünür.</p>
      <h4 className="circ__h4">İşletme bazında potansiyel fayda</h4>
      {e.perCompany ? (
        <table className="ledger">
          <thead>
            <tr>
              <th>İşletme</th>
              <th>Rol</th>
              <th>Potansiyel net fayda</th>
            </tr>
          </thead>
          <tbody>
            {e.perCompany.map((p) => (
              <tr key={p.companyId}>
                <td>{p.name}</td>
                <td>{ROLE_LABEL[p.role]}</td>
                <td className="num">
                  {fmtQ(p.benefit)} <DataClassTag c={p.benefit.dataClass} />
                </td>
              </tr>
            ))}
            <tr>
              <td>Toplam sistem faydası</td>
              <td />
              <td className="num">{fmtQ(e.totals.netBenefit)}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <p className="journey__hint">
          İşletme bazında dağılım hesaplanmadı:{' '}
          {e.perCompanyStatus === 'needs_cost_bearer'
            ? 'maliyetleri hangi işletmenin üstlendiği ve transfer fiyatı bilinmiyor.'
            : e.perCompanyStatus === 'needs_transfer_price'
              ? 'transfer fiyatı bilinmiyor.'
              : 'eksik veri.'}{' '}
          Yalnızca toplam sistem faydası gösterilir.
        </p>
      )}
      {e.doubleCountingCheck && (
        <p className="journey__hint">
          Çift sayım kontrolü: işletmelerin toplamı {fmtNum(e.doubleCountingCheck.sumOfCompanies)} TL = sistem faydası {fmtNum(e.doubleCountingCheck.systemNetBenefit)} TL
          {e.doubleCountingCheck.consistent ? ' ✓' : ' ✗'}. {e.doubleCountingCheck.note} Maliyet üstlenme bilgisi: {DATA_CLASS_META[e.costBearerClass].label.toLowerCase()}.
        </p>
      )}
      {warnings.length > 0 && (
        <ul className="circ__list">
          {[...new Set(warnings)].map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {(impact.missing.length > 0 || e.missing.length > 0) && (
        <details className="section">
          <summary>Bilinmeyen değerler ({impact.missing.length + e.missing.length})</summary>
          <ul className="circ__list">
            {[...impact.missing, ...e.missing].map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      <details className="section">
        <summary>Hesaplama yöntemi</summary>
        <ul className="circ__list">
          {[...impact.method, ...e.method].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </details>
      <p className="journey__hint">
        {impact.disclaimer} {e.disclaimer}
      </p>
    </section>
  );
}

function Offline({ passport, error, retry }: { passport: MaterialPassport; error: string | null; retry(): void }) {
  return (
    <div>
      <p className="notice">
        <strong>Optimizasyon motoruna ulaşılamadı.</strong> {error} Kaynak tahsisi ve etki hesapları sunucuda çalışır. Aşağıdaki Faz 01 ekranı çevrimdışı yedektir: yalnızca simüle
        alıcılarla tek kaynaklı açgözlü tahsis yapar.
      </p>
      <button className="btn btn--small" onClick={retry}>
        Tekrar dene
      </button>
      <details className="section">
        <summary>Çevrimdışı · Faz 01 demo tahsisi (simülasyon)</summary>
        <LegacyImpactStage passport={passport} />
      </details>
    </div>
  );
}
