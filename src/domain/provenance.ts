import type { DataCategory, DataProvenance } from './models';

/** Display metadata for every data category. Rank: lower = more trustworthy. */
export const CATEGORY_META: Record<DataCategory, { label: string; short: string; rank: number }> = {
  'verified-facility': { label: 'Doğrulanmış tesis bilgisi', short: 'DOĞRULANMIŞ', rank: 0 },
  'experimental-sample': { label: 'Gerçek deneysel numune', short: 'NUMUNE', rank: 1 },
  literature: { label: 'Literatür referansı', short: 'LİTERATÜR', rank: 2 },
  'secondary-source': { label: 'İkincil kaynak — birincil doğrulama bekliyor', short: 'İKİNCİL', rank: 3 },
  'user-provided': { label: 'Kullanıcı tarafından sağlandı', short: 'KULLANICI', rank: 4 },
  'ai-extracted': { label: 'AI tarafından çıkarıldı', short: 'AI ÇIKARIM', rank: 5 },
  calculated: { label: 'Hesaplanan', short: 'HESAP', rank: 6 },
  assumption: { label: 'Varsayım', short: 'VARSAYIM', rank: 7 },
  simulation: { label: 'Simülasyon', short: 'SİMÜLASYON', rank: 8 },
  unknown: { label: 'Bilinmiyor', short: 'BİLİNMİYOR', rank: 9 },
};

export function prov(category: DataCategory, sourceIds: string[] = [], note?: string): DataProvenance {
  return { category, sourceIds, note };
}

/**
 * A calculated value inherits the weakest category of its inputs.
 * If any input is simulation/assumption/unknown, the output is flagged as such — a simulated input
 * can never produce a result that looks like verified data.
 */
export function deriveProvenance(inputs: DataProvenance[], note?: string): DataProvenance {
  const cats = inputs.flatMap((p) => (p.derivedFrom ? [p.category, ...p.derivedFrom] : [p.category]));
  const unique = [...new Set(cats)];
  const weakest = unique.reduce<DataCategory>(
    (acc, c) => (CATEGORY_META[c].rank > CATEGORY_META[acc].rank ? c : acc),
    'calculated',
  );
  // The result is "calculated" unless an input is weaker than a calculation.
  const category: DataCategory = CATEGORY_META[weakest].rank > CATEGORY_META.calculated.rank ? weakest : 'calculated';
  return {
    category,
    sourceIds: [...new Set(inputs.flatMap((p) => p.sourceIds))],
    derivedFrom: unique,
    note,
  };
}

export function isSimulated(p: DataProvenance): boolean {
  return p.category === 'simulation' || p.category === 'assumption' || (p.derivedFrom ?? []).some((c) => c === 'simulation' || c === 'assumption');
}
