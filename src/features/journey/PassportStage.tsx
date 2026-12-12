import { useEffect, useMemo, useState } from 'react';
import type { MaterialId, MaterialMeasurement, MaterialPassport } from '../../domain/models';
import { prov } from '../../domain/provenance';
import { DEMO_PASSPORTS } from '../../data/demo';
import { MATERIALS, MATERIAL_BY_ID, ROUTE_BY_ID } from '../../data/materials';
import { evaluatePassport, VERDICT_META } from '../../engine/compatibility';
import { SAMPLES, SOURCE_BY_ID } from '../../knowledge';
import { sampleToPassport } from '../../knowledge/samples';
import { extractPassport } from '../../services/intelligence';
import { useApp } from '../../state/store';
import { ProvenanceTag, QuantityValue } from '../../ui/Provenance';

type Source = 'sample' | 'demo' | 'file' | 'manual';

const BASIS_LABEL = { DRY: 'kuru baz', AS_RECEIVED: 'teslim alındığı hâliyle', NOT_STATED: 'baz belirtilmemiş' } as const;

function emptyPassport(materialId: MaterialId, label: string): MaterialPassport {
  const id = `p-${Date.now().toString(36)}`;
  return {
    id,
    isDemo: false,
    sample: { id: `${id}-s1`, materialId, label, provenance: prov('USER_PROVIDED') },
    quantity: { value: null, unit: 't/ay', provenance: prov('UNKNOWN') },
    measurements: [],
    attachments: [],
    createdAt: new Date().toISOString(),
  };
}

export function PassportStage() {
  const { passport, setPassport } = useApp();
  const [material, setMaterial] = useState<MaterialId>(passport?.sample.materialId ?? 'bfs');
  const [source, setSource] = useState<Source>('sample');

  return (
    <div>
      <div className="section">
        <h3 className="section__title">Malzeme</h3>
        <div className="seg seg--wide" role="radiogroup" aria-label="Malzeme türü">
          {MATERIALS.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={material === m.id}
              onClick={() => {
                setMaterial(m.id);
                if (passport && passport.sample.materialId !== m.id) setPassport(null);
              }}
            >
              <span className="swatch" style={{ background: m.color }} />
              {m.name}
            </button>
          ))}
        </div>
        <p className="journey__hint">{MATERIAL_BY_ID[material].summary}</p>
      </div>

      {!passport && (
        <div className="section">
          <h3 className="section__title">Veri girişi</h3>
          <div className="tabs" role="tablist">
            {(
              [
                ['sample', 'Gerçek numune'],
                ['demo', 'Demo numune'],
                ['file', 'Rapor / fotoğraf'],
                ['manual', 'Manuel ölçüm'],
              ] as [Source, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={source === k} onClick={() => setSource(k)}>
                {label}
              </button>
            ))}
          </div>
          {source === 'sample' && <SampleSource material={material} />}
          {source === 'demo' && <DemoSource material={material} />}
          {source === 'file' && <FileSource material={material} />}
          {source === 'manual' && <ManualSource material={material} />}
        </div>
      )}

      {passport && <PassportCard passport={passport} />}
    </div>
  );
}

function SampleSource({ material }: { material: MaterialId }) {
  const setPassport = useApp((s) => s.setPassport);
  const list = SAMPLES.filter((s) => s.materialId === material);
  return (
    <div className="source">
      <p>
        Hakemli yayınlarda raporlanmış <strong>gerçek deneysel numuneler</strong>. Her değer kaynağındaki tablo ve sayfa ile kayıtlıdır. Bu numuneler{' '}
        <strong>KARDEMİR numunesi değildir</strong>; farklı yayınların ölçümleri birleştirilmemiştir.
      </p>
      <ul className="samples">
        {list.map((s) => {
          const src = SOURCE_BY_ID.get(s.sourceId);
          return (
            <li key={s.id}>
              <button className="samples__item" onClick={() => setPassport(sampleToPassport(s))}>
                <span className="samples__label">{s.label}</span>
                <span className="samples__meta mono">
                  {s.measurements.length} ölçüm · {src?.year ?? ''} · {s.verification === 'CHECKED_AGAINST_SOURCE_TEXT' ? 'kaynak metniyle karşılaştırıldı' : 'otomatik aktarıldı'}
                  {s.derivedFromSampleId ? ' · işlenmiş türev' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="journey__hint">
        {list.filter((s) => !s.derivedFromSampleId).length} bağımsız numune. Hedef malzeme başına 10'dur; güvenilir açık veri bulunamadığı için daha az numune
        kaydedildi.
      </p>
    </div>
  );
}

function DemoSource({ material }: { material: MaterialId }) {
  const setPassport = useApp((s) => s.setPassport);
  return (
    <div className="source">
      <p>
        Uygulamayı uçtan uca denemek için hazırlanmış <strong>örnek</strong> bir pasaport. Değerler simülasyondur; KARDEMİR’e veya herhangi bir tesise ait
        laboratuvar sonucu değildir.
      </p>
      <button className="btn btn--primary" onClick={() => setPassport(structuredClone(DEMO_PASSPORTS[material]))}>
        Demo pasaportu yükle
      </button>
    </div>
  );
}

function FileSource({ material }: { material: MaterialId }) {
  // `material` is the hint passed to the Phase 03 extraction service.
  const setPassport = useApp((s) => s.setPassport);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (url) URL.revokeObjectURL(url);
    setFile(f);
    setUrl(URL.createObjectURL(f));
    const r = await extractPassport();
    setMessage(r.status === 'unavailable' ? r.reason : null);
  };

  return (
    <div className="source">
      <label className="dropzone">
        <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => void onFile(e.target.files?.[0])} />
        <span className="dropzone__title">Laboratuvar raporu (PDF) veya fotoğraf seçin</span>
        <span className="dropzone__hint">Dosya yalnızca tarayıcınızda önizlenir; sunucuya gönderilmez.</span>
      </label>
      {file && url && (
        <div className="preview">
          <div className="preview__meta mono">
            {file.name} · {(file.size / 1024).toFixed(0)} KB
          </div>
          {file.type === 'application/pdf' ? (
            <object data={url} type="application/pdf" className="preview__doc" aria-label="PDF önizleme">
              <p>PDF önizlemesi bu tarayıcıda desteklenmiyor.</p>
            </object>
          ) : (
            <img src={url} alt="Yüklenen görsel önizlemesi" className="preview__img" />
          )}
          {message && <p className="notice">{message}</p>}
          <button
            className="btn"
            onClick={() => {
              const p = emptyPassport(material, file.name);
              p.attachments = [{ name: file.name, mime: file.type, size: file.size, previewUrl: url, extraction: 'unavailable' }];
              setPassport(p);
            }}
          >
            Dosyayı ekleyerek boş pasaport oluştur
          </button>
          <p className="journey__hint">Fotoğraftan kimyasal bileşim, tehlike sınıfı veya teknik uygunluk çıkarılmaz. Ölçümleri sonraki adımda elle girebilirsiniz.</p>
        </div>
      )}
    </div>
  );
}

function ManualSource({ material, existing }: { material: MaterialId; existing?: MaterialPassport }) {
  const setPassport = useApp((s) => s.setPassport);
  const def = MATERIAL_BY_ID[material];
  const init = useMemo(() => {
    const o: Record<string, string> = {};
    for (const m of existing?.measurements ?? []) o[m.key] = String(m.value);
    return o;
  }, [existing]);
  const [vals, setVals] = useState<Record<string, string>>(init);
  const [qty, setQty] = useState(existing?.quantity.value != null ? String(existing.quantity.value) : '');
  const [label, setLabel] = useState(existing?.sample.label ?? '');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = existing ? structuredClone(existing) : emptyPassport(material, label || 'Kullanıcı numunesi');
    if (existing) p.attachments = existing.attachments;
    p.sample.label = label || p.sample.label;
    const q = Number(qty.replace(',', '.'));
    if (qty.trim() && Number.isFinite(q)) p.quantity = { value: q, unit: 't/ay', provenance: prov('USER_PROVIDED') };
    const ms: MaterialMeasurement[] = [];
    for (const f of def.fields) {
      const raw = vals[f.key];
      if (raw === undefined || raw === '') continue;
      const prior = existing?.measurements.find((m) => m.key === f.key);
      let value: MaterialMeasurement['value'];
      if (f.kind === 'number') {
        const n = Number(raw.replace(',', '.'));
        if (!Number.isFinite(n)) continue;
        value = n;
      } else if (f.kind === 'boolean') value = raw === 'true';
      else value = raw;
      const unchanged = prior && String(prior.value) === raw;
      ms.push(unchanged ? prior : { key: f.key, value, unit: f.unit, sampleId: p.sample.id, method: 'Manuel giriş', provenance: prov('USER_PROVIDED') });
    }
    p.measurements = ms;
    setPassport(p);
  };

  return (
    <form className="manual" onSubmit={submit}>
      <div className="manual__row manual__row--wide">
        <label htmlFor="m-label">Numune adı</label>
        <input id="m-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Örn. Hat 2 — Kasım numunesi" />
      </div>
      <div className="manual__row">
        <label htmlFor="m-qty">Miktar</label>
        <div className="manual__unit">
          <input id="m-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="—" />
          <span>t/ay</span>
        </div>
      </div>
      {def.fields.map((f) => (
        <div className="manual__row" key={f.key}>
          <label htmlFor={`m-${f.key}`}>{f.label}</label>
          {f.kind === 'number' && (
            <div className="manual__unit">
              <input id={`m-${f.key}`} inputMode="decimal" value={vals[f.key] ?? ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} placeholder="—" />
              <span>{f.unit}</span>
            </div>
          )}
          {f.kind === 'enum' && (
            <select id={`m-${f.key}`} value={vals[f.key] ?? ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
              <option value="">—</option>
              {f.options!.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          )}
          {f.kind === 'boolean' && (
            <select id={`m-${f.key}`} value={vals[f.key] ?? ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
              <option value="">—</option>
              <option value="true">Evet</option>
              <option value="false">Hayır</option>
            </select>
          )}
        </div>
      ))}
      <div className="manual__actions">
        <button className="btn btn--primary" type="submit">
          {existing ? 'Pasaportu güncelle' : 'Pasaportu oluştur'}
        </button>
      </div>
    </form>
  );
}

function PassportCard({ passport }: { passport: MaterialPassport }) {
  const { setPassport, setStage, ruleset, buyerSpec } = useApp();
  const [editing, setEditing] = useState(false);
  const def = MATERIAL_BY_ID[passport.sample.materialId];
  const results = evaluatePassport(passport, def.routeIds, { ruleset, buyerSpec });
  const literature = SAMPLES.find((s) => s.id === passport.sample.id);
  const litSource = literature ? SOURCE_BY_ID.get(literature.sourceId) : undefined;
  const extras = passport.measurements.filter((m) => !def.fields.some((f) => f.key === m.key));
  const missing = [...new Set(results.flatMap((r) => r.missingCritical))];
  const measured = passport.measurements.length;
  const tally = results.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {});

  if (editing) {
    return (
      <div className="section">
        <h3 className="section__title">Ölçümleri düzenle</h3>
        <ManualSource material={passport.sample.materialId} existing={passport} key={passport.id} />
        <button className="btn btn--ghost btn--small" onClick={() => setEditing(false)}>
          Vazgeç
        </button>
      </div>
    );
  }

  return (
    <article className="passport" style={{ ['--mat' as string]: def.color }}>
      <header className="passport__head">
        <span className="mono passport__kicker">Dijital Malzeme Pasaportu</span>
        {passport.isDemo && <span className="passport__demo mono">Demo · simülasyon</span>}
        {literature && <span className="passport__demo passport__demo--lit mono">Literatür numunesi · KARDEMİR değil</span>}
      </header>
      <h3 className="passport__name">{def.name}</h3>
      <p className="passport__sample">{passport.sample.label}</p>
      {literature && litSource && (
        <p className="passport__fine">
          Kaynak:{' '}
          <a href={litSource.url} target="_blank" rel="noreferrer">
            {litSource.authors[0] ? `${litSource.authors[0].split(' ').slice(-1)[0]} ve ark.` : litSource.publisher} ({litSource.year})
          </a>
          {litSource.doi ? ` · DOI ${litSource.doi}` : ''} · {litSource.license}
          {literature.notes ? ` · ${literature.notes}` : ''}
        </p>
      )}

      <dl className="passport__key">
        <div>
          <dt>Miktar</dt>
          <dd>
            <QuantityValue q={passport.quantity} /> <ProvenanceTag p={passport.quantity.provenance} />
          </dd>
        </div>
        <div>
          <dt>Ölçüm</dt>
          <dd>
            {measured} / {def.fields.length} alan
          </dd>
        </div>
      </dl>

      <div className="passport__block">
        <h4>Analiz özeti</h4>
        <p>
          {measured === 0
            ? 'Henüz ölçüm yok. Kural motoru bu pasaport için uygunluk kararı veremez.'
            : `${results.length} kullanım rotası kurallarla değerlendirildi: ` +
              Object.entries(tally)
                .map(([v, n]) => `${n} ${VERDICT_META[v as keyof typeof VERDICT_META].label.toLocaleLowerCase('tr')}`)
                .join(', ') +
              '.'}
        </p>
        <p className="passport__fine">Özet, kural tabanlı motor tarafından üretildi; yapay zekâ çıkarımı değildir.</p>
      </div>

      <div className="passport__block">
        <h4>Eksik kritik bilgiler</h4>
        {missing.length ? (
          <ul className="passport__missing">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        ) : (
          <p>Değerlendirilen rotalar için kritik eksik yok.</p>
        )}
      </div>

      <div className="passport__block">
        <h4>Potansiyel kullanım alanları</h4>
        <ul className="passport__uses">
          {results.map((r) => (
            <li key={r.routeId}>
              <span>{ROUTE_BY_ID.get(r.routeId)!.name}</span>
              <span className="stamp" data-tone={VERDICT_META[r.verdict].tone}>
                {VERDICT_META[r.verdict].label}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <details className="passport__details">
        <summary>Teknik ayrıntılar ({measured} ölçüm)</summary>
        <table className="ledger">
          <thead>
            <tr>
              <th>Parametre</th>
              <th>Değer</th>
              <th>Yöntem · baz · konum</th>
              <th>Veri</th>
            </tr>
          </thead>
          <tbody>
            {def.fields.map((f) => {
              const m = passport.measurements.find((x) => x.key === f.key);
              return (
                <tr key={f.key}>
                  <td>{f.label}</td>
                  <td className="num">{m ? fmtValue(m) : '—'}</td>
                  <td>{m ? methodLine(m) : ''}</td>
                  <td>{m ? <ProvenanceTag p={m.provenance} /> : <ProvenanceTag p={{ category: 'UNKNOWN', sourceIds: [] }} />}</td>
                </tr>
              );
            })}
            {extras.map((m) => (
              <tr key={m.key}>
                <td>{m.key} <span className="muted">(ek ölçüm)</span></td>
                <td className="num">{fmtValue(m)}</td>
                <td>{methodLine(m)}</td>
                <td><ProvenanceTag p={m.provenance} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {passport.attachments.map((a) => (
          <p key={a.name} className="passport__fine">
            Ek: {a.name} — çıkarım yapılmadı (Faz 03).
          </p>
        ))}
      </details>

      <div className="passport__actions">
        <button className="btn btn--primary btn--small" onClick={() => setStage(1)}>
          Uygunluğu değerlendir →
        </button>
        <button className="btn btn--small" onClick={() => setEditing(true)}>
          Ölçümleri düzenle
        </button>
        <button className="btn btn--ghost btn--small" onClick={() => setPassport(null)}>
          Yeni pasaport
        </button>
      </div>
    </article>
  );
}

function fmtValue(m: MaterialMeasurement) {
  const v = typeof m.value === 'boolean' ? (m.value ? 'Evet' : 'Hayır') : String(m.value).replace('.', ',');
  return `${m.qualifier ?? ''}${v} ${m.unit}`.trim();
}

function methodLine(m: MaterialMeasurement) {
  return [m.method, m.basis ? BASIS_LABEL[m.basis] : null, m.locator].filter(Boolean).join(' · ');
}
