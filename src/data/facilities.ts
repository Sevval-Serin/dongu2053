import type { CityIndustrialProfile, IndustrialFacility } from '../domain/models';
import { prov } from '../domain/provenance';

/**
 * Facility inventory — Phase 01 contains ONLY facilities whose existence was checked against a source this session.
 * No capacities, waste tonnages, lab results or commercial relationships are attributed to any real company.
 */
export const FACILITIES: IndustrialFacility[] = [
  {
    id: 'kardemir',
    name: 'KARDEMİR Entegre Demir-Çelik Tesisi',
    operator: 'Kardemir Karabük Demir Çelik Sanayi ve Ticaret A.Ş.',
    provinceCode: 78,
    district: 'Merkez (Fabrika Sahası)',
    provenance: prov('verified-facility', ['kap-kardemir'], 'Ticari unvan ve adres KAP kaydından.'),
    processes: [
      { kind: 'rolling-mill', provenance: prov('verified-facility', ['kardemir-web'], 'Çubuk ve Kangal Haddehanesi — şirket web sitesi.') },
      { kind: 'blast-furnace', provenance: prov('secondary-source', ['news-kardemir-process']) },
      { kind: 'steelmaking-bof', provenance: prov('secondary-source', ['news-kardemir-process']) },
      { kind: 'sinter', provenance: prov('secondary-source', ['news-kardemir-process']) },
    ],
    facts: [
      { label: 'Ticari unvan', value: 'Kardemir Karabük Demir Çelik San. ve Tic. A.Ş.', provenance: prov('verified-facility', ['kap-kardemir']) },
      { label: 'Adres', value: 'Fabrika Sahası, 78170 Karabük', provenance: prov('verified-facility', ['kap-kardemir']) },
      { label: 'Üretim rotası', value: 'Entegre: yüksek fırın + konverter (ikincil kaynak)', provenance: prov('secondary-source', ['news-kardemir-process']) },
      { label: 'Yan ürün miktarları', value: 'Bilinmiyor — tesisten doğrulanmış veri yok', provenance: prov('unknown') },
    ],
  },
  {
    id: 'erdemir',
    name: 'Erdemir Karadeniz Ereğli Tesisleri',
    operator: 'Ereğli Demir ve Çelik Fabrikaları T.A.Ş.',
    provinceCode: 67,
    district: 'Karadeniz Ereğli',
    provenance: prov('verified-facility', ['erdemir-web']),
    processes: [
      { kind: 'blast-furnace', provenance: prov('verified-facility', ['erdemir-web'], 'Yüksek fırınlar tarihçe sayfasında anılıyor.') },
      { kind: 'steelmaking-bof', provenance: prov('verified-facility', ['erdemir-web'], 'Çelikhane anılıyor; konverter tipi sayfada açıkça belirtilmedi.') },
      { kind: 'coke', provenance: prov('verified-facility', ['erdemir-web']) },
    ],
    facts: [
      { label: 'Konum', value: 'Karadeniz Ereğli, Zonguldak', provenance: prov('verified-facility', ['erdemir-web']) },
      { label: 'Ham çelik kapasitesi (şirket beyanı)', value: 'Yaklaşık 4 milyon ton', provenance: prov('verified-facility', ['erdemir-web']) },
    ],
  },
  {
    id: 'isdemir',
    name: 'İsdemir Payas Tesisleri',
    operator: 'İskenderun Demir ve Çelik A.Ş.',
    provinceCode: 31,
    district: 'Payas (Yakacık), İskenderun’a 17 km',
    provenance: prov('verified-facility', ['isdemir-web']),
    processes: [
      { kind: 'coke', provenance: prov('verified-facility', ['isdemir-web']) },
      { kind: 'sinter', provenance: prov('verified-facility', ['isdemir-web']) },
      { kind: 'blast-furnace', provenance: prov('verified-facility', ['isdemir-web']) },
      { kind: 'steelmaking-bof', provenance: prov('verified-facility', ['isdemir-web'], 'Çelikhane belirtiliyor; konverter tipi sayfada açıkça belirtilmedi.') },
      { kind: 'rolling-mill', provenance: prov('verified-facility', ['isdemir-web'], 'Sıcak haddeleme.') },
    ],
    facts: [
      { label: 'Proses zinciri (şirket beyanı)', value: 'Kok – sinter – yüksek fırın – çelikhane – sürekli döküm – sıcak haddeleme', provenance: prov('verified-facility', ['isdemir-web']) },
      { label: 'Beyan edilen yan ürünler', value: 'Granüle cüruf, katran, benzol', provenance: prov('verified-facility', ['isdemir-web']) },
      { label: 'Sıvı çelik kapasitesi (şirket beyanı)', value: '5,8 milyon t/yıl', provenance: prov('verified-facility', ['isdemir-web']) },
    ],
  },
];

export const FACILITY_BY_ID: ReadonlyMap<string, IndustrialFacility> = new Map(FACILITIES.map((f) => [f.id, f]));

const literatureScale = prov('literature', [], 'Sıcak haddelemede tufal oluşumu bilinen bir yan üründür; tesise özgü miktar bilinmiyor.');

/** Profiles exist only where there is something sourced to say. All other provinces render the honest empty state. */
export const PROFILES: CityIndustrialProfile[] = [
  {
    provinceCode: 78,
    mode: 'pilot',
    identity: 'Entegre demir-çelik şehri: yüksek fırından haddehaneye aynı sahada üretim.',
    sectors: ['demir-celik', 'geri-kazanim'],
    facilityIds: ['kardemir'],
    provenance: prov('verified-facility', ['kap-kardemir']),
    materialRoles: {
      bfs: { role: 'producer', basis: 'Yüksek fırın işletmesi (ikincil kaynak)', provenance: prov('secondary-source', ['news-kardemir-process']) },
      sms: { role: 'producer', basis: 'Konverterli çelikhane (ikincil kaynak)', provenance: prov('secondary-source', ['news-kardemir-process']) },
      'mill-scale': { role: 'producer-and-user', basis: 'Haddehane (doğrulanmış) → tufal; sinter tesisi (ikincil kaynak) potansiyel kullanıcı', provenance: prov('verified-facility', ['kardemir-web', 'news-kardemir-process']) },
    },
  },
  {
    provinceCode: 67,
    mode: 'discovery',
    identity: 'Karadeniz Ereğli’de entegre yassı çelik üretimi.',
    sectors: ['demir-celik'],
    facilityIds: ['erdemir'],
    provenance: prov('verified-facility', ['erdemir-web']),
    materialRoles: {
      bfs: { role: 'producer', basis: 'Yüksek fırın işletmesi', provenance: prov('verified-facility', ['erdemir-web']) },
      sms: { role: 'producer', basis: 'Çelikhane işletmesi', provenance: prov('verified-facility', ['erdemir-web']) },
      'mill-scale': { role: 'producer', basis: 'Nihai ürün üretimi beyan ediliyor; sıcak haddeleme birimi bu oturumda doğrulanmadı', provenance: prov('assumption', ['erdemir-web']) },
    },
  },
  {
    provinceCode: 31,
    mode: 'discovery',
    identity: 'İskenderun Körfezi’nde entegre demir-çelik üretimi.',
    sectors: ['demir-celik'],
    facilityIds: ['isdemir'],
    provenance: prov('verified-facility', ['isdemir-web']),
    materialRoles: {
      bfs: { role: 'producer', basis: 'Yüksek fırın; granüle cüruf beyan edilen yan ürün', provenance: prov('verified-facility', ['isdemir-web']) },
      sms: { role: 'producer', basis: 'Çelikhane işletmesi', provenance: prov('verified-facility', ['isdemir-web']) },
      'mill-scale': { role: 'producer-and-user', basis: 'Sıcak haddeleme → tufal (literatür); sinter tesisi potansiyel kullanıcı', provenance: literatureScale },
    },
  },
];

export const PROFILE_BY_CODE: ReadonlyMap<number, CityIndustrialProfile> = new Map(PROFILES.map((p) => [p.provinceCode, p]));

/** Sector-level users that are known in principle but whose province inventory is not verified yet. */
export const PENDING_USER_SECTORS: Record<string, string> = {
  bfs: 'Çimento ve beton sektörü — il bazında tesis envanteri doğrulama bekliyor (Faz 2).',
  sms: 'Yol ve asfalt altyapısı — il bazında kullanıcı envanteri doğrulama bekliyor. Elektrik ark ocaklı (EAF) çelik tesisleri henüz envantere eklenmedi.',
  'mill-scale': 'Sinter ve peletleme tesisleri — yalnızca doğrulanan sinter tesisleri gösteriliyor.',
};
