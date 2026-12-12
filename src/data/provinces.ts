import type { Province, RegionId } from '../domain/models';

/** 81 provinces keyed by licence-plate code (ISO 3166-2:TR numeric part). */
const RAW: [number, string, RegionId][] = [
  [1, 'Adana', 'akdeniz'], [2, 'Adıyaman', 'guneydogu-anadolu'], [3, 'Afyonkarahisar', 'ege'],
  [4, 'Ağrı', 'dogu-anadolu'], [5, 'Amasya', 'karadeniz'], [6, 'Ankara', 'ic-anadolu'],
  [7, 'Antalya', 'akdeniz'], [8, 'Artvin', 'karadeniz'], [9, 'Aydın', 'ege'],
  [10, 'Balıkesir', 'marmara'], [11, 'Bilecik', 'marmara'], [12, 'Bingöl', 'dogu-anadolu'],
  [13, 'Bitlis', 'dogu-anadolu'], [14, 'Bolu', 'karadeniz'], [15, 'Burdur', 'akdeniz'],
  [16, 'Bursa', 'marmara'], [17, 'Çanakkale', 'marmara'], [18, 'Çankırı', 'ic-anadolu'],
  [19, 'Çorum', 'karadeniz'], [20, 'Denizli', 'ege'], [21, 'Diyarbakır', 'guneydogu-anadolu'],
  [22, 'Edirne', 'marmara'], [23, 'Elazığ', 'dogu-anadolu'], [24, 'Erzincan', 'dogu-anadolu'],
  [25, 'Erzurum', 'dogu-anadolu'], [26, 'Eskişehir', 'ic-anadolu'], [27, 'Gaziantep', 'guneydogu-anadolu'],
  [28, 'Giresun', 'karadeniz'], [29, 'Gümüşhane', 'karadeniz'], [30, 'Hakkâri', 'dogu-anadolu'],
  [31, 'Hatay', 'akdeniz'], [32, 'Isparta', 'akdeniz'], [33, 'Mersin', 'akdeniz'],
  [34, 'İstanbul', 'marmara'], [35, 'İzmir', 'ege'], [36, 'Kars', 'dogu-anadolu'],
  [37, 'Kastamonu', 'karadeniz'], [38, 'Kayseri', 'ic-anadolu'], [39, 'Kırklareli', 'marmara'],
  [40, 'Kırşehir', 'ic-anadolu'], [41, 'Kocaeli', 'marmara'], [42, 'Konya', 'ic-anadolu'],
  [43, 'Kütahya', 'ege'], [44, 'Malatya', 'dogu-anadolu'], [45, 'Manisa', 'ege'],
  [46, 'Kahramanmaraş', 'akdeniz'], [47, 'Mardin', 'guneydogu-anadolu'], [48, 'Muğla', 'ege'],
  [49, 'Muş', 'dogu-anadolu'], [50, 'Nevşehir', 'ic-anadolu'], [51, 'Niğde', 'ic-anadolu'],
  [52, 'Ordu', 'karadeniz'], [53, 'Rize', 'karadeniz'], [54, 'Sakarya', 'marmara'],
  [55, 'Samsun', 'karadeniz'], [56, 'Siirt', 'guneydogu-anadolu'], [57, 'Sinop', 'karadeniz'],
  [58, 'Sivas', 'ic-anadolu'], [59, 'Tekirdağ', 'marmara'], [60, 'Tokat', 'karadeniz'],
  [61, 'Trabzon', 'karadeniz'], [62, 'Tunceli', 'dogu-anadolu'], [63, 'Şanlıurfa', 'guneydogu-anadolu'],
  [64, 'Uşak', 'ege'], [65, 'Van', 'dogu-anadolu'], [66, 'Yozgat', 'ic-anadolu'],
  [67, 'Zonguldak', 'karadeniz'], [68, 'Aksaray', 'ic-anadolu'], [69, 'Bayburt', 'karadeniz'],
  [70, 'Karaman', 'ic-anadolu'], [71, 'Kırıkkale', 'ic-anadolu'], [72, 'Batman', 'guneydogu-anadolu'],
  [73, 'Şırnak', 'guneydogu-anadolu'], [74, 'Bartın', 'karadeniz'], [75, 'Ardahan', 'dogu-anadolu'],
  [76, 'Iğdır', 'dogu-anadolu'], [77, 'Yalova', 'marmara'], [78, 'Karabük', 'karadeniz'],
  [79, 'Kilis', 'guneydogu-anadolu'], [80, 'Osmaniye', 'akdeniz'], [81, 'Düzce', 'karadeniz'],
];

export const PROVINCES: Province[] = RAW.map(([code, name, region]) => ({ code, name, region }));

export const PROVINCE_BY_CODE: ReadonlyMap<number, Province> = new Map(PROVINCES.map((p) => [p.code, p]));

export const PILOT_PROVINCE_CODE = 78;

export const REGION_LABEL: Record<RegionId, string> = {
  marmara: 'Marmara',
  ege: 'Ege',
  akdeniz: 'Akdeniz',
  'ic-anadolu': 'İç Anadolu',
  karadeniz: 'Karadeniz',
  'dogu-anadolu': 'Doğu Anadolu',
  'guneydogu-anadolu': 'Güneydoğu Anadolu',
};

/** Turkish-aware search normalisation: "karabuk" matches "Karabük", "istanbul" matches "İstanbul". */
export function normalizeTr(s: string): string {
  return s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/â/g, 'a')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

export function searchProvinces(query: string, limit = 8): Province[] {
  const q = normalizeTr(query);
  if (!q) return [];
  const asNum = Number(q);
  if (Number.isInteger(asNum) && PROVINCE_BY_CODE.has(asNum)) return [PROVINCE_BY_CODE.get(asNum)!];
  const starts = PROVINCES.filter((p) => normalizeTr(p.name).startsWith(q));
  const contains = PROVINCES.filter((p) => !starts.includes(p) && normalizeTr(p.name).includes(q));
  return [...starts, ...contains].slice(0, limit);
}
