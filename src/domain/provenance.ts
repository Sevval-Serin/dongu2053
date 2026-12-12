import type { DataCategory, DataProvenance } from './models';

/**
 * Display metadata for every data category. Rank: lower = more trustworthy.
 * Must match CATEGORY_RANK in backend/dongu_api/models.py.
 */
export const CATEGORY_META: Record<DataCategory, { label: string; short: string; rank: number }> = {
  VERIFIED_FACILITY: { label: 'Doğrulanmış tesis bilgisi', short: 'DOĞRULANMIŞ', rank: 0 },
  EXPERIMENTAL_SAMPLE: { label: 'Gerçek deneysel numune (literatür)', short: 'NUMUNE', rank: 1 },
  LITERATURE_REFERENCE: { label: 'Literatür referansı', short: 'LİTERATÜR', rank: 2 },
  USER_PROVIDED: { label: 'Kullanıcı tarafından sağlandı', short: 'KULLANICI', rank: 3 },
  AI_EXTRACTED: { label: 'AI tarafından çıkarıldı', short: 'AI ÇIKARIM', rank: 4 },
  CALCULATED: { label: 'Hesaplanan', short: 'HESAP', rank: 5 },
  ASSUMED: { label: 'Varsayım', short: 'VARSAYIM', rank: 6 },
  SIMULATED: { label: 'Simülasyon', short: 'SİMÜLASYON', rank: 7 },
  UNKNOWN: { label: 'Bilinmiyor', short: 'BİLİNMİYOR', rank: 8 },
};

export function prov(category: DataCategory, sourceIds: string[] = [], note?: string, locator?: string): DataProvenance {
  return locator ? { category, sourceIds, note, locator } : { category, sourceIds, note };
}

/**
 * A calculated value inherits the weakest category of its inputs.
 * If any input is simulation/assumption/unknown, the output is flagged as such — a simulated input
 * can never produce a result that looks like verified data.
 */
export function deriveProvenance(inputs: DataProvenance[], note?: string): DataProvenance {
  const cats = inputs.flatMap((p) => (p.derivedFrom ? [p.category, ...p.derivedFrom] : [p.category]));
  const unique = [...new Set(cats)].sort((a, b) => CATEGORY_META[a].rank - CATEGORY_META[b].rank);
  const weakest = unique.reduce<DataCategory>((acc, c) => (CATEGORY_META[c].rank > CATEGORY_META[acc].rank ? c : acc), 'CALCULATED');
  const category: DataCategory = CATEGORY_META[weakest].rank > CATEGORY_META.CALCULATED.rank ? weakest : 'CALCULATED';
  return {
    category,
    sourceIds: [...new Set(inputs.flatMap((p) => p.sourceIds))].sort(),
    derivedFrom: unique,
    note,
  };
}

export function isSimulated(p: DataProvenance): boolean {
  const weak = (c: DataCategory) => c === 'SIMULATED' || c === 'ASSUMED';
  return weak(p.category) || (p.derivedFrom ?? []).some(weak);
}
