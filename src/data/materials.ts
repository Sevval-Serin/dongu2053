import type { MaterialId, MaterialType, TransformationPath } from '../domain/models';

export const MATERIALS: MaterialType[] = [
  {
    id: 'bfs',
    name: 'Yüksek fırın cürufu',
    nameEn: 'Blast Furnace Slag',
    origin: 'blast-furnace',
    color: '#d9c49a',
    summary:
      'Demir üretiminde yüksek fırında oluşan yan ürün. Su ile granüle edilip öğütüldüğünde çimento bileşeni olabilir; hava ile soğutulmuş cüruf uygun koşullarda agrega olarak değerlendirilebilir.',
    routeIds: ['bfs-cement', 'bfs-aggregate'],
    fields: [
      { key: 'CaO', label: 'CaO', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'SiO2', label: 'SiO₂', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'Al2O3', label: 'Al₂O₃', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'MgO', label: 'MgO', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'sulfide', label: 'Sülfür (S²⁻)', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'glassContent', label: 'Camsı faz oranı', unit: '%', kind: 'number', group: 'fiziksel' },
      { key: 'moisture', label: 'Nem', unit: '%', kind: 'number', group: 'fiziksel' },
      { key: 'fineness', label: 'İncelik (Blaine)', unit: 'm²/kg', kind: 'number', group: 'fiziksel' },
      { key: 'coolingMethod', label: 'Soğutma yöntemi', unit: '', kind: 'enum', group: 'proses', options: ['Su ile granülasyon', 'Hava ile soğutma', 'Peletleme', 'Bilinmiyor'] },
      { key: 'granulated', label: 'Granüle edilmiş', unit: '', kind: 'boolean', group: 'proses' },
      { key: 'leachingTest', label: 'Sızma testi raporu', unit: '', kind: 'boolean', group: 'proses' },
    ],
  },
  {
    id: 'sms',
    name: 'Çelikhane cürufu',
    nameEn: 'Steelmaking Slag',
    origin: 'steelmaking-bof',
    color: '#c06a45',
    summary:
      'Çelik üretiminde (konverter veya elektrik ark ocağı) oluşan yan ürün. Metalik demir geri kazanılabilir; hacim kararlılığı ve çevresel uygunluk sağlanırsa yol ve asfalt agregası olabilir.',
    routeIds: ['sms-metal-recovery', 'sms-road-aggregate'],
    fields: [
      { key: 'productionRoute', label: 'Üretim yöntemi', unit: '', kind: 'enum', group: 'proses', options: ['Bazik oksijen konverteri (BOF)', 'Elektrik ark ocağı (EAF)', 'Pota metalurjisi', 'Bilinmiyor'] },
      { key: 'CaO', label: 'CaO', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'SiO2', label: 'SiO₂', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'FeO', label: 'FeO (toplam)', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'freeCaO', label: 'Serbest CaO', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'freeMgO', label: 'Serbest MgO', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'expansion', label: 'Genleşme (buhar deneyi)', unit: '%', kind: 'number', group: 'fiziksel' },
      { key: 'leachingTest', label: 'Sızma testi raporu', unit: '', kind: 'boolean', group: 'proses' },
      { key: 'particleSize', label: 'Tane boyutu (üst sınır)', unit: 'mm', kind: 'number', group: 'fiziksel' },
      { key: 'metallicFe', label: 'Metalik demir', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'pretreatment', label: 'Ön işlem durumu', unit: '', kind: 'enum', group: 'proses', options: ['İşlenmemiş', 'Kırılmış / elenmiş', 'Yaşlandırılmış', 'Manyetik ayrılmış'] },
    ],
  },
  {
    id: 'mill-scale',
    name: 'Tufal',
    nameEn: 'Mill Scale',
    origin: 'rolling-mill',
    color: '#7f9bb8',
    summary:
      'Çeliğin sıcak işlenmesi sırasında yüzeyde oluşan demir oksit ağırlıklı artık. Yağ ve nem giderme gibi ön işlemler sonrasında sinterleme veya peletlemede demir kaynağı olabilir.',
    routeIds: ['ms-sinter'],
    fields: [
      { key: 'totalFe', label: 'Toplam demir', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'FeO', label: 'FeO (vüstit)', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'Fe3O4', label: 'Fe₃O₄ (manyetit)', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'oil', label: 'Yağ oranı', unit: '%', kind: 'number', group: 'kimyasal' },
      { key: 'moisture', label: 'Nem', unit: '%', kind: 'number', group: 'fiziksel' },
      { key: 'particleSize', label: 'Tane boyutu (üst sınır)', unit: 'mm', kind: 'number', group: 'fiziksel' },
      { key: 'contaminantsReport', label: 'Kirletici analizi raporu', unit: '', kind: 'boolean', group: 'proses' },
      { key: 'pretreatment', label: 'Ön işlem durumu', unit: '', kind: 'enum', group: 'proses', options: ['İşlenmemiş', 'Yağı giderilmiş', 'Kurutulmuş', 'Elenmiş'] },
    ],
  },
];

export const MATERIAL_BY_ID: Record<MaterialId, MaterialType> = Object.fromEntries(MATERIALS.map((m) => [m.id, m])) as Record<MaterialId, MaterialType>;

export const ROUTES: TransformationPath[] = [
  {
    id: 'bfs-cement',
    materialId: 'bfs',
    name: 'Granülasyon ve öğütme → çimento / beton bileşeni',
    targetSector: 'cimento-beton',
    steps: ['blast-furnace', 'slag-granulation', 'cement'],
    pretreatment: ['Su ile granülasyon', 'Kurutma', 'Öğütme'],
    standardFamily: ['ts-en-15167-1', 'ts-en-197-1'],
  },
  {
    id: 'bfs-aggregate',
    materialId: 'bfs',
    name: 'Hava ile soğutma → agrega',
    targetSector: 'yol-altyapi',
    steps: ['blast-furnace', 'aggregate', 'road'],
    pretreatment: ['Kırma', 'Eleme'],
    standardFamily: ['ts-en-13242', 'ts-en-13043', 'en-1744-1'],
  },
  {
    id: 'sms-metal-recovery',
    materialId: 'sms',
    name: 'Kırma + manyetik ayırma → metal geri kazanımı',
    targetSector: 'geri-kazanim',
    steps: ['steelmaking-bof', 'slag-processing', 'metal-recovery', 'steelmaking-bof'],
    pretreatment: ['Kırma', 'Manyetik ayırma'],
    standardFamily: [],
  },
  {
    id: 'sms-road-aggregate',
    materialId: 'sms',
    name: 'Yaşlandırma + kırma/eleme → yol ve asfalt agregası',
    targetSector: 'yol-altyapi',
    steps: ['steelmaking-bof', 'slag-processing', 'aggregate', 'road'],
    pretreatment: ['Metal ayırma', 'Yaşlandırma', 'Kırma / eleme'],
    standardFamily: ['ts-en-13242', 'ts-en-13043', 'en-1744-1'],
  },
  {
    id: 'ms-sinter',
    materialId: 'mill-scale',
    name: 'Yağ giderme + kurutma → sinterleme / peletleme',
    targetSector: 'demir-celik',
    steps: ['rolling-mill', 'scale-pretreatment', 'sinter', 'blast-furnace'],
    pretreatment: ['Yağ giderme', 'Kurutma', 'Eleme'],
    standardFamily: [],
  },
];

export const ROUTE_BY_ID: ReadonlyMap<string, TransformationPath> = new Map(ROUTES.map((r) => [r.id, r]));

export const SECTOR_LABEL: Record<string, string> = {
  'demir-celik': 'Demir-çelik',
  'cimento-beton': 'Çimento ve beton',
  'yol-altyapi': 'Yol ve altyapı',
  'geri-kazanim': 'Endüstriyel geri kazanım',
};
