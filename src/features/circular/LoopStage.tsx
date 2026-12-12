import { useEffect, useState } from 'react';
import type { MaterialPassport } from '../../domain/models';
import { MATERIAL_BY_ID } from '../../data/materials';
import { SOURCE_BY_ID } from '../../data/sources';
import { FLOW_STATUS_META, LOOP_CLASS_META, type DiscoveredLoop, type LoopClass } from '../../services/circular';
import { useCircular } from '../../state/circular';
import { useMatch } from '../../state/match';
import { useApp } from '../../state/store';
import { LocalFlowStage } from '../journey/Stages';
import './circular.css';

const STEP_TONE: Record<string, 'ok' | 'warn' | 'unknown' | 'bad'> = { eligible: 'ok', conditional: 'warn', insufficient_data: 'unknown', excluded: 'bad' };

/** Steps of a loop that the stylised Karabük scene does not represent (shown as a warning, never drawn). */
export function unrepresentedSteps(lp: DiscoveredLoop) {
  return lp.steps.filter((s) => !s.sceneEdgeId || !s.sceneFromNodeId || !s.sceneToNodeId);
}
const KIND_LABEL: Record<string, string> = { byproduct: 'yan ürün', treatment: 'işleme', supply: 'tedarik', return: 'üretime dönüş', mainline: 'ana hat' };

/**
 * Stage 4 — Loop discovery from the backend (/api/v1/loops/discover). The local graph engine is only an offline
 * fallback, clearly labelled. A graph cycle is never shown as a physically operating industrial loop.
 */
export function LoopStage({ passport }: { passport: MaterialPassport }) {
  const { ruleset, buyerSpec, setFlowMaterial, flowMaterial } = useApp();
  const c = useCircular();
  const m = passport.sample.materialId;
  const key = JSON.stringify([passport.id, passport.measurements.length, ruleset, buyerSpec]);

  useEffect(() => {
    if (flowMaterial !== m) setFlowMaterial(m);
  }, [m, flowMaterial, setFlowMaterial]);

  useEffect(() => {
    const t = window.setTimeout(() => void useCircular.getState().runLoops(passport, { ruleset, buyerSpec }), 200);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const result = c.passportId === passport.id ? c.loops : null;

  if (c.loopsStatus === 'error' && !result) {
    return (
      <div className="circ">
        <p className="notice">
          <strong>Döngü keşif motoruna ulaşılamadı.</strong> {c.loopsError} Aşağıdaki liste çevrimdışı yedektir: paketli bilgi grafı üzerinde tarayıcıda hesaplanır, aday tesisleri ve
          teknik durumlarını içermez.
        </p>
        <button className="btn btn--small" onClick={() => void c.runLoops(passport, { ruleset, buyerSpec })}>
          Tekrar dene
        </button>
        <div className="section">
          <span className="circ__offline mono">Çevrimdışı · yerel graf · doğrulanmamış</span>
          <LocalFlowStage passport={passport} />
        </div>
      </div>
    );
  }
  if (!result) {
    return (
      <div className="circ">
        <div className="match__loading" role="status">
          <span className="match__spinner" aria-hidden /> Tesis düzeyindeki graf kuruluyor, çok aşamalı döngüler aranıyor…
        </div>
      </div>
    );
  }
  const counts = result.counts;
  const tiles: { k: LoopClass; label: string }[] = [
    { k: 'verified_production_loop', label: 'Doğrulanmış üretim döngüsü' },
    { k: 'candidate_loop', label: 'Aday döngü (graf)' },
    { k: 'open_chain', label: 'Açık zincir' },
  ];
  return (
    <div className={`circ${c.loopsStatus === 'loading' ? ' is-busy' : ''}`}>
      <p className="journey__lead">
        {MATERIAL_BY_ID[m].name} için gerçek aday tesisler (Faz 04) bilgi grafına eklendi ve 3–6 adımlı döngüler ile açık dönüşüm zincirleri arandı. Sonuçlar sunucu motorundan
        gelir.
      </p>
      <div className="patterns" role="list" aria-label="Keşif özeti">
        {tiles.map((t) => (
          <div key={t.k} role="listitem" className={`patterns__item circ__tile circ__tile--${t.k}`}>
            <span className="mono">{t.label}</span>
            <strong>{counts[t.k] + (t.k === 'candidate_loop' ? counts.graph_cycle_unverified : 0)}</strong>
          </div>
        ))}
      </div>
      {result.completionHints.map((h) => (
        <p key={h} className="notice circ__hint">
          {h}
        </p>
      ))}
      <ol className="circ__loops">
        {result.loops.map((lp) => (
          <LoopCard key={lp.loopId} lp={lp} materialId={m} />
        ))}
      </ol>
      {result.pruned.length > 0 && (
        <details className="section">
          <summary>Aramadan çıkarılan ilişkiler ({result.pruned.length})</summary>
          <ul className="circ__list">
            {result.pruned.map((p) => (
              <li key={p.edgeId}>{p.detail}</li>
            ))}
          </ul>
        </details>
      )}
      <details className="section">
        <summary>Yöntem ve sınırlamalar</summary>
        <p className="journey__hint">{String(result.parameters.algorithm ?? '')}</p>
        <ul className="circ__list">
          {result.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </details>
      <p className="journey__hint">{result.disclaimer}</p>
    </div>
  );
}

function LoopCard({ lp, materialId }: { lp: DiscoveredLoop; materialId: MaterialPassport['sample']['materialId'] }) {
  const [open, setOpen] = useState(false);
  const { setFlowMaterial, setActiveFlow, setPanel, setStage } = useApp();
  const { sceneLoopId, showLoop, selectedLoopId, selectLoop } = useCircular();
  const meta = LOOP_CLASS_META[lp.loopClass];
  const inScene = sceneLoopId === lp.loopId;
  const chosen = selectedLoopId === lp.loopId;
  const missing = unrepresentedSteps(lp);
  const toOptimisation = () => {
    selectLoop(lp.loopId);
    setStage(4);
  };
  const goScene = () => {
    useMatch.getState().showInScene(null);
    setFlowMaterial(materialId);
    setActiveFlow(null);
    showLoop(lp.loopId);
    setPanel('journey-min');
  };
  const last = lp.nodes[lp.nodes.length - 1];
  return (
    <li className={`circ__loop${inScene || chosen ? ' is-selected' : ''}`} data-class={lp.loopClass} data-loop={lp.loopId}>
      <header className="circ__loophead">
        <span className="stamp" data-tone={meta.tone === 'plain' ? undefined : meta.tone}>
          {meta.label}
        </span>
        <span className="mono circ__len">{lp.length} adım</span>
        {lp.simulated && (
          <span className="ptag" data-cat="SIMULATED">
            Simüle alıcı
          </span>
        )}
        {chosen && <span className="mono circ__chosen">Optimizasyonda</span>}
      </header>
      <ol className="circ__chain" aria-label="Dönüşüm adımları">
        <li className={`circ__node circ__node--${lp.nodes[0].category}`}>{lp.nodes[0].label}</li>
        {lp.steps.map((s) => (
          <li key={s.edgeId} className={`circ__node circ__node--${lp.kind === 'cycle' && s.toId === lp.nodes[0].id ? 'back' : (lp.nodes.find((n) => n.id === s.toId)?.category ?? '')}`}>
            <span className={`circ__dot${s.verified ? ' is-verified' : ''}`} data-tone={FLOW_STATUS_META[s.flowStatus].tone} data-flow={s.flowStatus} title={FLOW_STATUS_META[s.flowStatus].label} aria-hidden />
            {lp.kind === 'cycle' && s.toId === lp.nodes[0].id ? `↺ ${s.toLabel}` : s.toLabel}
          </li>
        ))}
      </ol>
      <p className="circ__meta">
        <span>{lp.companies.join(' · ')}</span>
        <span>
          Güvenilirlik: <strong>{lp.reliability.label}</strong>
        </span>
        <span>
          Teknik: <strong>{lp.technicalStatusLabel}</strong>
        </span>
      </p>
      {lp.kind === 'chain' && last.provinceName && <p className="journey__hint">Son bağlantı: {last.label} · {last.provinceName}</p>}
      <div className="circ__actions">
        <button className="btn btn--small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Ayrıntıları gizle' : 'Adımlar ve kaynaklar'}
        </button>
        <button className="btn btn--small" onClick={goScene} disabled={lp.sceneEdgeIds.length === 0} title={lp.sceneEdgeIds.length ? '' : 'Bu bağlantı sahnede temsil edilmiyor'}>
          {inScene ? 'Sahnede gösteriliyor' : 'Sahnede göster'}
        </button>
        {lp.candidateIds.length > 0 ? (
          chosen ? (
            <button className="btn btn--small" onClick={() => selectLoop(null)}>
              Seçimi kaldır
            </button>
          ) : (
            <button className="btn btn--small" onClick={toOptimisation}>
              Optimizasyona aktar →
            </button>
          )
        ) : (
          <span className="journey__hint circ__nocand">Bu yolda tahsis edilebilir aday tesis yok.</span>
        )}
      </div>
      {missing.length > 0 && lp.sceneEdgeIds.length > 0 && (
        <p className="journey__hint circ__scenewarn">
          Sahne uyarısı: {missing.length}/{lp.steps.length} adım Karabük maketinde temsil edilmiyor ({missing.map((x) => x.toLabel).join(', ')}); sahnede yalnızca temsil edilen adımlar çizilir.
        </p>
      )}
      {open && (
        <div className="circ__detail">
          <p className="journey__hint">{lp.explanation}</p>
          <table className="ledger circ__steps">
            <thead>
              <tr>
                <th>Adım</th>
                <th>Malzeme durumu</th>
                <th>Kanıt</th>
                <th>Teknik</th>
                <th>Akış</th>
              </tr>
            </thead>
            <tbody>
              {lp.steps.map((s) => (
                <tr key={s.edgeId}>
                  <td>
                    {s.fromLabel} → {s.toLabel}
                    <span className="circ__kind mono">{KIND_LABEL[s.kind] ?? s.kind}</span>
                  </td>
                  <td>
                    {s.inputState} → {s.outputState}
                  </td>
                  <td>
                    {s.evidenceLabel}
                    <span className={`circ__fac${s.verified ? ' is-verified' : ''}`}>{s.atFacilityLabel}</span>
                  </td>
                  <td>
                    {s.technicalStatusLabel ? (
                      <span className="stamp" data-tone={STEP_TONE[s.technicalStatus ?? ''] ?? undefined}>
                        {s.technicalStatusLabel}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <span className="stamp" data-tone={FLOW_STATUS_META[s.flowStatus].tone} data-flow={s.flowStatus}>
                      {FLOW_STATUS_META[s.flowStatus].label}
                    </span>
                    {!s.sceneEdgeId && <span className="circ__kind mono">sahnede yok</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {lp.routeTechnical.length > 0 && (
            <p className="journey__hint">Rota teknik değerlendirmesi: {lp.routeTechnical.map((r) => `${r.routeName} — ${r.label}`).join('; ')}</p>
          )}
          <p className="journey__hint">{lp.reliability.basis}</p>
          {lp.sources.length > 0 && (
            <ul className="sources">
              {lp.sources.map((s) => {
                const src = SOURCE_BY_ID.get(s.sourceId);
                const href = src?.url ?? (src?.doi ? `https://doi.org/${src.doi}` : undefined);
                return (
                  <li key={s.sourceId}>
                    {href ? (
                      <a href={href} target="_blank" rel="noreferrer noopener">
                        {s.title}
                      </a>
                    ) : (
                      s.title
                    )}
                    {s.locator && <span className="sources__meta">{s.locator}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
