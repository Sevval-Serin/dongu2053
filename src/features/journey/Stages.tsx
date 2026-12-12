import { useEffect, useMemo, useState } from 'react';
import type { EconomicAssumptions, EmissionFactors, MaterialPassport, Quantified } from '../../domain/models';
import { prov } from '../../domain/provenance';
import { DEMO_DEMANDS, DEMO_ECONOMICS, UNKNOWN_EMISSIONS } from '../../data/demo';
import { MATERIAL_BY_ID, ROUTE_BY_ID } from '../../data/materials';
import { REQUIREMENTS, RULESET_STATUS } from '../../data/requirements';
import { SOURCE_BY_ID } from '../../data/sources';
import { evaluatePassport, VERDICT_META } from '../../engine/compatibility';
import { matchPassport } from '../../engine/matching';
import { optimizeAllocation } from '../../engine/optimization';
import { computeImpact } from '../../engine/impact';
import { discoverFlows, PATTERN_META } from '../../engine/graph';
import { KARABUK_NETWORK } from '../../data/karabuk-network';
import { useApp } from '../../state/store';
import { formatNumber, ProvenanceTag, QuantityValue } from '../../ui/Provenance';
import { FlowList } from '../karabuk/NetworkPanel';

const REQ_BY_ID = new Map(REQUIREMENTS.map((r) => [r.id, r]));
const fmt = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Evet' : 'Hayır') : typeof v === 'number' ? formatNumber(v) : String(v));

// ───────────────────────────── 2 · Compatibility ─────────────────────────────

export function CompatibilityStage({ passport }: { passport: MaterialPassport }) {
  const def = MATERIAL_BY_ID[passport.sample.materialId];
  const results = evaluatePassport(passport, def.routeIds);
  return (
    <div>
      <p className="notice">
        <strong>{RULESET_STATUS.label}.</strong> {RULESET_STATUS.note}
      </p>
      {results.map((r) => {
        const route = ROUTE_BY_ID.get(r.routeId)!;
        return (
          <section key={r.routeId} className="section route">
            <header className="route__head">
              <h3>{route.name}</h3>
              <span className="stamp" data-tone={VERDICT_META[r.verdict].tone}>
                {VERDICT_META[r.verdict].label}
              </span>
            </header>
            <ul className="criteria">
              {r.criteria.map((c) => {
                const req = REQ_BY_ID.get(c.requirementId)!;
                const expected = req.operator === 'present' ? 'ölçülmüş' : `${req.operator} ${fmt(req.value)}${req.unit ? ` ${req.unit}` : ''}`;
                return (
                  <li key={c.requirementId} className={`criteria__item is-${c.status}`}>
                    <span className="criteria__mark" aria-label={c.status === 'pass' ? 'Sağlıyor' : c.status === 'fail' ? 'Sağlamıyor' : 'Eksik'} />
                    <span className="criteria__label">
                      {c.label}
                      {c.critical && <span className="criteria__crit mono">kritik</span>}
                    </span>
                    <span className="criteria__obs mono">{c.status === 'missing' ? 'ölçüm yok' : fmt(c.observed)}</span>
                    <span className="criteria__req mono">{expected}</span>
                  </li>
                );
              })}
            </ul>
            {r.requiredPretreatment.length > 0 && r.verdict === 'conditional' && (
              <p className="route__pre">
                Gerekli ön işlem: <strong>{r.requiredPretreatment.join(', ')}</strong>
              </p>
            )}
            {r.missingCritical.length > 0 && <p className="route__pre">Kesin karar için eksik: {r.missingCritical.join(', ')}</p>}
            <p className="route__std">
              İlgili standart ailesi: {route.standardFamily.length ? route.standardFamily.map((id) => SOURCE_BY_ID.get(id)?.title.split(' — ')[0]).join(', ') : 'proses spesifikasyonu'} · sürüm doğrulanacak
            </p>
          </section>
        );
      })}
    </div>
  );
}

// ───────────────────────────── 3 · Smart Match ─────────────────────────────

export function MatchStage({ passport }: { passport: MaterialPassport }) {
  const matches = matchPassport(passport, DEMO_DEMANDS);
  const demand = new Map(DEMO_DEMANDS.map((d) => [d.id, d]));
  return (
    <div>
      <p className="notice">
        Alıcılar <strong>simüle</strong> edilmiş arketiplerdir; gerçek şirket, kapasite veya mesafe değildir. Sıralama yalnızca teknik olarak kabul edilebilir
        (uygun / koşullu uygun) eşleşmeler arasında yapılır — yüksek bir benzerlik skoru, uygun olmayan bir malzemeyi kabul ettiremez.
      </p>
      <div className="section">
        <h3 className="section__title">Eşleşmeler</h3>
        <table className="ledger match-table">
          <thead>
            <tr>
              <th>Alıcı</th>
              <th>Mesafe</th>
              <th>Kapasite</th>
              <th>Sonuç</th>
              <th>Sıra</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((m) => {
              const d = demand.get(m.demandId)!;
              return (
                <tr key={m.demandId} className={m.admissible ? '' : 'is-out'}>
                  <td>
                    {d.buyer}
                    <span className="match-table__sub">
                      {ROUTE_BY_ID.get(d.routeId)!.name} · {d.location}
                    </span>
                    {m.compatibility.requiredPretreatment.length > 0 && m.admissible && (
                      <span className="match-table__sub">Ön işlem: {m.compatibility.requiredPretreatment.join(', ')}</span>
                    )}
                  </td>
                  <td className="num">
                    <QuantityValue q={d.distanceKm} />
                  </td>
                  <td className="num">
                    <QuantityValue q={d.capacityTonnes} />
                  </td>
                  <td>
                    <span className="stamp" data-tone={VERDICT_META[m.compatibility.verdict].tone}>
                      {VERDICT_META[m.compatibility.verdict].label}
                    </span>
                  </td>
                  <td className="num">{m.rankScore === null ? '—' : formatNumber(m.rankScore)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="journey__hint">
          Sıra puanı = 100 − mesafe cezası − ön işlem cezası + kapasite katkısı (Faz 01 sezgisel). Faz 2’de bilgi tabanı ve AI benzerliği eklenecek; kural ihlali her zaman
          önceliklidir.
        </p>
      </div>
      <ProvenanceTag p={prov('simulation')} long />
    </div>
  );
}

// ───────────────────────────── 4 · Flow ─────────────────────────────

export function FlowStage({ passport }: { passport: MaterialPassport }) {
  const { setFlowMaterial, setPanel, flowMaterial } = useApp();
  const m = passport.sample.materialId;
  useEffect(() => {
    if (flowMaterial !== m) setFlowMaterial(m);
  }, [m, flowMaterial, setFlowMaterial]);
  const flows = discoverFlows(KARABUK_NETWORK, m);
  return (
    <div>
      <p className="journey__lead">
        Malzemenin Karabük ağındaki dönüşüm yolları graf üzerinden hesaplandı. Pasaportun uygun bulmadığı yollar sahnede soluk çizilir.
      </p>
      <div className="patterns">
        {(['direct', 'multi-stage', 'closed-loop'] as const).map((p) => (
          <div key={p} className={`patterns__item flow__pattern--${p}`}>
            <span className="mono">{PATTERN_META[p].label}</span>
            <strong>{flows.filter((f) => f.pattern === p).length}</strong>
            <span>{PATTERN_META[p].description}</span>
          </div>
        ))}
      </div>
      <FlowList compact />
      <button
        className="btn btn--primary"
        onClick={() => {
          setFlowMaterial(m);
          setPanel('journey-min');
        }}
      >
        Akışı şehirde canlandır
      </button>
    </div>
  );
}

// ───────────────────────────── 5 · Optimization & Impact ─────────────────────────────

function NumField({ id, label, value, onChange, unit, placeholder = 'bilinmiyor' }: { id: string; label: string; value: string; onChange(v: string): void; unit: string; placeholder?: string }) {
  return (
    <div className="manual__row">
      <label htmlFor={id}>{label}</label>
      <div className="manual__unit">
        <input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        <span>{unit}</span>
      </div>
    </div>
  );
}

const num = (s: string) => {
  const n = Number(s.replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
};

function Indicator({ label, q, digits }: { label: string; q: Quantified; digits?: number }) {
  return (
    <div className={`indicator${q.value === null ? ' is-unknown' : ''}`}>
      <span className="indicator__label">{label}</span>
      <span className="indicator__value">
        <QuantityValue q={q} digits={digits} />
      </span>
      <ProvenanceTag p={q.provenance} />
    </div>
  );
}

export function ImpactStage({ passport }: { passport: MaterialPassport }) {
  const routeIds = MATERIAL_BY_ID[passport.sample.materialId].routeIds;
  const [supply, setSupply] = useState(passport.quantity.value != null ? String(passport.quantity.value) : '');
  const [transport, setTransport] = useState(String(DEMO_ECONOMICS.transportCostPerTonneKm));
  const [baseline, setBaseline] = useState('');
  const [efTransport, setEfTransport] = useState('');
  const [efAvoided, setEfAvoided] = useState<Record<string, string>>({});
  const [efPre, setEfPre] = useState<Record<string, string>>({});

  const supplyT = num(supply);
  const supplyProv = passport.quantity.value != null && String(passport.quantity.value) === supply ? passport.quantity.provenance : prov('user-provided');

  const result = useMemo(() => {
    if (supplyT === null) return null;
    const econ: EconomicAssumptions = { ...DEMO_ECONOMICS, transportCostPerTonneKm: num(transport) ?? DEMO_ECONOMICS.transportCostPerTonneKm };
    const matches = matchPassport(passport, DEMO_DEMANDS);
    const scenario = optimizeAllocation(supplyT, supplyProv, matches, DEMO_DEMANDS, econ);
    const anyFactor = efTransport !== '' || Object.values(efAvoided).some(Boolean) || Object.values(efPre).some(Boolean);
    const factors: EmissionFactors = anyFactor
      ? {
          avoidedPerTonne: Object.fromEntries(routeIds.map((r) => [r, num(efAvoided[r] ?? '')])),
          transportPerTonneKm: num(efTransport),
          pretreatmentPerTonne: Object.fromEntries(routeIds.map((r) => [r, num(efPre[r] ?? '')])),
          provenance: prov('user-provided', [], 'Katsayılar kullanıcı tarafından girildi.'),
        }
      : UNKNOWN_EMISSIONS;
    const impact = computeImpact(scenario, DEMO_DEMANDS, factors, { alreadyRecoveredTonnes: num(baseline) }, (id) => DEMO_DEMANDS.find((d) => d.id === id)?.routeId);
    return { scenario, impact };
  }, [supplyT, supplyProv, transport, passport, efTransport, efAvoided, efPre, baseline, routeIds]);

  const demand = new Map(DEMO_DEMANDS.map((d) => [d.id, d]));
  const total = supplyT ?? 0;

  return (
    <div>
      <p className="notice">
        Bu ekran Faz 01 temelidir: tek kaynak için doğrusal tahsis. Ekonomik birim değerler <strong>varsayımdır</strong>; emisyon katsayıları doğrulanmadığı için
        varsayılan olarak <strong>bilinmiyor</strong> gösterilir.
      </p>

      <section className="section">
        <h3 className="section__title">Kaynak optimizasyonu</h3>
        <NumField id="o-supply" label="Dağıtılacak miktar" value={supply} onChange={setSupply} unit="t/ay" placeholder="girin" />
        <NumField id="o-tr" label="Taşıma maliyeti (varsayım)" value={transport} onChange={setTransport} unit="TL/t·km" />
        {result ? (
          <>
            <div className="allocbar" role="img" aria-label="Tahsis dağılımı">
              {result.scenario.allocations.map((a, i) => (
                <span key={a.demandId} style={{ flexGrow: a.tonnes, opacity: 1 - i * 0.18 }} title={`${demand.get(a.demandId)!.buyer}: ${formatNumber(a.tonnes)} t`} />
              ))}
              {result.scenario.unallocatedTonnes > 0 && <span className="allocbar__rest" style={{ flexGrow: result.scenario.unallocatedTonnes }} title="Tahsis edilmeyen" />}
            </div>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Alıcı</th>
                  <th>Miktar</th>
                  <th>Net değer/t</th>
                </tr>
              </thead>
              <tbody>
                {result.scenario.allocations.map((a) => (
                  <tr key={a.demandId}>
                    <td>{demand.get(a.demandId)!.buyer}</td>
                    <td className="num">{formatNumber(a.tonnes)} t</td>
                    <td className="num">{formatNumber(a.netValuePerTonne)} TL</td>
                  </tr>
                ))}
                <tr>
                  <td>Tahsis edilmeyen</td>
                  <td className="num">{formatNumber(result.scenario.unallocatedTonnes)} t</td>
                  <td />
                </tr>
              </tbody>
            </table>
            {result.scenario.excluded.length > 0 && (
              <p className="journey__hint">
                Dışlananlar: {result.scenario.excluded.map((e) => `${demand.get(e.demandId)!.buyer} (${e.reason})`).join('; ')}
              </p>
            )}
            <ProvenanceTag p={result.scenario.provenance} long />
          </>
        ) : (
          <p className="journey__hint">Optimizasyon için dağıtılacak miktarı girin. Pasaportta miktar bilinmiyor.</p>
        )}
      </section>

      <section className="section">
        <h3 className="section__title">Mevcut durum ve katsayılar</h3>
        <NumField id="o-base" label="Bugün zaten değerlendirilen miktar" value={baseline} onChange={setBaseline} unit="t/ay" />
        <NumField id="o-eft" label="Taşıma emisyon katsayısı" value={efTransport} onChange={setEfTransport} unit="kg CO₂e/t·km" />
        {routeIds.map((r) => (
          <div key={r} className="ef-group">
            <span className="ef-group__title">{ROUTE_BY_ID.get(r)!.name}</span>
            <NumField id={`o-efa-${r}`} label="İkame ile önlenen emisyon" value={efAvoided[r] ?? ''} onChange={(v) => setEfAvoided({ ...efAvoided, [r]: v })} unit="kg CO₂e/t" />
            <NumField id={`o-efp-${r}`} label="Ön işlem emisyonu" value={efPre[r] ?? ''} onChange={(v) => setEfPre({ ...efPre, [r]: v })} unit="kg CO₂e/t" />
          </div>
        ))}
        <p className="journey__hint">Katsayılar boş bırakılırsa sonuç uydurulmaz, “Bilinmiyor” kalır. Girilen katsayılar “kullanıcı” verisi olarak etiketlenir.</p>
      </section>

      {result && (
        <section className="section">
          <h3 className="section__title">Etki — önerilen senaryo − mevcut durum</h3>
          <div className="indicators">
            <Indicator label="Değerlendirilebilir malzeme" q={result.impact.allocatedTonnes} />
            <Indicator label="Yeni (ek) değerlendirme" q={result.impact.incrementalTonnes} />
            <Indicator label="Birincil hammadde ikamesi" q={result.impact.environmental.primarySubstitutionTonnes} />
            <Indicator label="Bertaraf ihtiyacında olası azalma" q={result.impact.environmental.disposalReductionTonnes} />
            <Indicator label="Net CO₂e tasarrufu" q={result.impact.environmental.netCo2eTonnes} digits={2} />
            <Indicator label="Taşıma emisyonu" q={result.impact.environmental.transportCo2eTonnes} digits={2} />
            <Indicator label="Potansiyel ekonomik katkı" q={result.impact.economic.netContribution} digits={0} />
            <Indicator label="Lojistik maliyeti" q={result.impact.economic.logisticsCost} digits={0} />
            <Indicator label="İşleme maliyeti" q={result.impact.economic.processingCost} digits={0} />
          </div>
          <p className="journey__hint">
            Net CO₂e = (ikame ile önlenen − taşıma − ön işlem) × yeni pay. Her ton yalnızca bir alıcıya tahsis edildiği için fayda tekrar sayılmaz. Toplam
            {` ${formatNumber(total)} t/ay`} içinden yalnızca mevcut durumun üzerindeki miktar yeni katkı sayılır.
          </p>
        </section>
      )}
    </div>
  );
}
