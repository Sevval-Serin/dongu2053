import type { DataSource } from '../domain/models';

/**
 * Registry of every source the app cites. Only sources that were actually opened are marked with `accessed`.
 * Knowledge-base sources for Phase 02 are registered without `accessed` — nothing is extracted from them yet.
 */
export const SOURCES: DataSource[] = [
  {
    id: 'kap-kardemir',
    title: 'KAP — Kardemir Karabük Demir Çelik San. ve Tic. A.Ş. şirket özeti',
    publisher: 'Kamuyu Aydınlatma Platformu',
    url: 'https://www.kap.org.tr/en/sirket-bilgileri/ozet/4028e4a140f2ed7201412ace3ada0707',
    kind: 'registry',
    accessed: '2026-12-12',
    note: 'Ticari unvan; merkez adresi "Fabrika Sahası 78170 Karabük"; sektör: Ana Metal.',
  },
  {
    id: 'kardemir-web',
    title: 'KARDEMİR kurumsal web sitesi',
    publisher: 'KARDEMİR',
    url: 'https://www.kardemir.com/',
    kind: 'company',
    accessed: '2026-12-12',
    note: 'Ana sayfada "Çubuk ve Kangal Haddehanesi" ifadesi yer alıyor. Diğer sayfalar otomatik okunamadı.',
  },
  {
    id: 'news-kardemir-process',
    title: 'Sektör haberleri: KARDEMİR yüksek fırın, konverter ve sinter yatırımları',
    publisher: 'SteelOrbis / Milliyet Uzmanpara / CNN Türk (ikincil)',
    url: 'https://www.steelorbis.com/steel-news/latest-news/turkeys-kardemir-to-upgrade-sinter-plants-in-karabuk-1408253.htm',
    kind: 'news',
    accessed: '2026-12-12',
    note: 'Yüksek fırın, konverter (BOF) ve sinter tesisleri ikincil kaynaklarda geçiyor; birincil kaynakla doğrulanacak.',
  },
  {
    id: 'erdemir-web',
    title: 'Erdemir — Kurumsal ve Tarihçe sayfaları',
    publisher: 'Ereğli Demir ve Çelik Fabrikaları T.A.Ş.',
    url: 'https://www.erdemir.com.tr/kurumsal/tarihce',
    kind: 'company',
    accessed: '2026-12-12',
    note: 'Karadeniz Ereğli tesisleri; yüksek fırın ve çelikhane anılıyor; ~4 Mt ham çelik kapasitesi.',
  },
  {
    id: 'isdemir-web',
    title: 'İsdemir — Kurumsal sayfa',
    publisher: 'İskenderun Demir ve Çelik A.Ş.',
    url: 'https://www.isdemir.com.tr/kurumsal/kurumsal-alt-sayfa',
    kind: 'company',
    accessed: '2026-12-12',
    note: 'Payas (Yakacık); kok–sinter–yüksek fırın–çelikhane–sürekli döküm–sıcak haddeleme; yan ürün: granüle cüruf.',
  },
  {
    id: 'natural-earth',
    title: 'Natural Earth 1:10m Admin-1 States & Provinces',
    publisher: 'Natural Earth (kamu malı)',
    url: 'https://www.naturalearthdata.com/',
    kind: 'dataset',
    accessed: '2026-12-12',
  },
  // ── Phase 02 knowledge base (registered, not yet extracted) ──
  { id: 'euroslag', title: 'EUROSLAG', publisher: 'The European Association representing metallurgical slag producers and processors', url: 'https://www.euroslag.com/', kind: 'institution' },
  { id: 'jrc-bref-is', title: 'Iron and Steel Production BAT Reference Document', publisher: 'European Commission JRC', url: 'https://bureau-industrial-transformation.jrc.ec.europa.eu/', kind: 'institution' },
  { id: 'jrc-pubs', title: 'JRC Publications Repository', publisher: 'European Commission JRC', url: 'https://publications.jrc.ec.europa.eu/', kind: 'institution' },
  { id: 'fhwa', title: 'User Guidelines for Waste and Byproduct Materials in Pavement Construction', publisher: 'Federal Highway Administration', url: 'https://www.fhwa.dot.gov/', kind: 'institution' },
  { id: 'sbb', title: 'Strateji ve Bütçe Başkanlığı', publisher: 'T.C. Cumhurbaşkanlığı SBB', url: 'https://www.sbb.gov.tr/', kind: 'institution' },
  { id: 'ts-en-15167-1', title: 'TS EN 15167-1 — Öğütülmüş granüle yüksek fırın cürufu', publisher: 'TSE / CEN', kind: 'standard', note: 'Güncel sürüm ve kapsam Faz 2’de doğrulanacak.' },
  { id: 'ts-en-197-1', title: 'TS EN 197-1 — Çimento', publisher: 'TSE / CEN', kind: 'standard', note: 'Güncel sürüm ve kapsam Faz 2’de doğrulanacak.' },
  { id: 'ts-en-13242', title: 'TS EN 13242 — Bağlayıcısız ve hidrolik bağlayıcılı agregalar', publisher: 'TSE / CEN', kind: 'standard', note: 'Güncel sürüm ve kapsam Faz 2’de doğrulanacak.' },
  { id: 'ts-en-13043', title: 'TS EN 13043 — Bitümlü karışımlar için agregalar', publisher: 'TSE / CEN', kind: 'standard', note: 'Güncel sürüm ve kapsam Faz 2’de doğrulanacak.' },
  { id: 'en-1744-1', title: 'EN 1744-1 — Agregaların kimyasal özellikleri deneyleri', publisher: 'CEN', kind: 'standard', note: 'Güncel sürüm ve kapsam Faz 2’de doğrulanacak.' },
];

export const SOURCE_BY_ID: ReadonlyMap<string, DataSource> = new Map(SOURCES.map((s) => [s.id, s]));
