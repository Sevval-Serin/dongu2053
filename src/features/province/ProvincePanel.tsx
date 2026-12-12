import { useEffect, useRef } from 'react';
import { FACILITY_BY_ID, PROFILE_BY_CODE } from '../../data/facilities';
import { MATERIALS, SECTOR_LABEL } from '../../data/materials';
import { PILOT_PROVINCE_CODE, PROVINCE_BY_CODE, REGION_LABEL } from '../../data/provinces';
import { ProvenanceTag, SourceList } from '../../ui/Provenance';
import './province.css';

const PROCESS_LABEL: Record<string, string> = {
  'blast-furnace': 'Yüksek fırın',
  'steelmaking-bof': 'Çelikhane',
  'steelmaking-eaf': 'Elektrik ark ocağı',
  'rolling-mill': 'Haddehane',
  sinter: 'Sinter tesisi',
  coke: 'Kok fabrikası',
};

const ROLE_TEXT = {
  producer: 'Üretim profili',
  'potential-user': 'Potansiyel kullanıcı',
  'producer-and-user': 'Üretim profili + potansiyel kullanıcı',
  'no-data': 'Veri yok',
} as const;

export function ProvincePanel({ code, onClose, onOpenPilot }: { code: number; onClose(): void; onOpenPilot(): void }) {
  const province = PROVINCE_BY_CODE.get(code)!;
  const profile = PROFILE_BY_CODE.get(code);
  const facilities = (profile?.facilityIds ?? []).map((id) => FACILITY_BY_ID.get(id)!).filter(Boolean);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sourceIds = [
    ...(profile?.provenance.sourceIds ?? []),
    ...facilities.flatMap((f) => [...f.provenance.sourceIds, ...f.processes.flatMap((p) => p.provenance.sourceIds)]),
  ];

  return (
    <section className="sheet province" aria-labelledby="province-title">
      <div className="sheet__head province__head">
        <button ref={closeRef} className="btn btn--ghost btn--small" onClick={onClose}>
          ← Türkiye
        </button>
        <div className="province__plate mono" aria-hidden>
          {String(code).padStart(2, '0')}
        </div>
        <h2 id="province-title" className="province__name">
          {province.name}
        </h2>
        <p className="province__region">
          {REGION_LABEL[province.region]} Bölgesi · <span className="mono">Keşif modu</span>
        </p>
      </div>

      <div className="sheet__body">
        <p className="notice notice--plain province__mode">
          Gelişmiş analiz (malzeme pasaportu, eşleştirme, kaynak akışı) bu ilde henüz aktif değil. Çalışan prototip Karabük pilotunda.
          <button className="linklike" onClick={onOpenPilot}>
            Karabük pilotunu aç →
          </button>
        </p>

        <div className="section">
          <h3 className="section__title">Endüstriyel kimlik</h3>
          {profile?.identity ? (
            <>
              <p className="province__identity">{profile.identity}</p>
              <p className="province__sectors">{profile.sectors.map((s) => SECTOR_LABEL[s]).join(' · ')}</p>
            </>
          ) : (
            <p className="muted">
              Bu il için henüz doğrulanmış bir endüstriyel profil yok. Veri bulunmaması, ilde ilgili üretimin olmadığı anlamına gelmez.
            </p>
          )}
        </div>

        <div className="section">
          <h3 className="section__title">Doğrulanabilen tesisler</h3>
          {facilities.length === 0 ? (
            <p className="muted">Faz 01 envanterinde bu il için kayıtlı tesis yok.</p>
          ) : (
            facilities.map((f) => (
              <article key={f.id} className="facility">
                <header className="facility__head">
                  <h4>{f.name}</h4>
                  <ProvenanceTag p={f.provenance} />
                </header>
                <p className="facility__op">
                  {f.operator}
                  {f.district ? ` · ${f.district}` : ''}
                </p>
                <ul className="facility__procs">
                  {f.processes.map((p) => (
                    <li key={p.kind}>
                      {PROCESS_LABEL[p.kind] ?? p.kind} <ProvenanceTag p={p.provenance} />
                    </li>
                  ))}
                </ul>
                <dl className="facility__facts">
                  {f.facts.map((x) => (
                    <div key={x.label}>
                      <dt>{x.label}</dt>
                      <dd>
                        {x.value} <ProvenanceTag p={x.provenance} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))
          )}
        </div>

        <div className="section">
          <h3 className="section__title">Üç malzeme açısından</h3>
          <ul className="roles">
            {MATERIALS.map((m) => {
              const r = profile?.materialRoles[m.id];
              return (
                <li key={m.id} className={r ? '' : 'is-empty'}>
                  <span className="swatch" style={{ background: m.color }} />
                  <div>
                    <strong>{m.name}</strong>
                    <span className="roles__role">{r ? ROLE_TEXT[r.role] : 'Veri yok'}</span>
                    {r && <span className="roles__basis">{r.basis}</span>}
                  </div>
                  {r ? <ProvenanceTag p={r.provenance} /> : <ProvenanceTag p={{ category: 'UNKNOWN', sourceIds: [] }} />}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="section">
          <h3 className="section__title">Veri doğrulama durumu</h3>
          <SourceList ids={sourceIds} />
          {code !== PILOT_PROVINCE_CODE && (
            <p className="muted small">Kapasite ve yan ürün miktarları bu ekranda gösterilmez; tesis bazında doğrulanmış veri olmadan sayı üretilmez.</p>
          )}
        </div>
      </div>
    </section>
  );
}
