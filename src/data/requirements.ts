import type { TechnicalRequirement } from '../domain/models';
import { prov } from '../domain/provenance';

/**
 * DEMO RULE SET — Phase 01.
 * Thresholds here are placeholders that exercise the engine. They are tagged `assumption` and must not be read as
 * acceptance limits of any standard. The referenced standard families are listed so Phase 02 can replace each value
 * with a verified clause (standard id + edition + clause) via the RAG knowledge base.
 */
const demo = (ref: string) => prov('assumption', [], `Demo kural — ${ref} ailesine göre doğrulanacak; kabul sınırı değildir.`);

export const REQUIREMENTS: TechnicalRequirement[] = [
  // ── BFS → cement / concrete (GGBS) ──
  { id: 'r-bfs-c-gran', routeId: 'bfs-cement', label: 'Su ile granüle edilmiş olmalı', field: 'granulated', operator: '=', value: true, critical: true, provenance: demo('TS EN 197-1 / TS EN 15167-1') },
  { id: 'r-bfs-c-glass', routeId: 'bfs-cement', label: 'Camsı faz oranı', field: 'glassContent', operator: '>=', value: 66.7, unit: '%', critical: true, provenance: demo('TS EN 197-1') },
  { id: 'r-bfs-c-basic', routeId: 'bfs-cement', label: '(CaO+MgO)/SiO₂ oranı', field: 'basicity', operator: '>', value: 1.0, critical: true, provenance: demo('TS EN 197-1') },
  { id: 'r-bfs-c-mgo', routeId: 'bfs-cement', label: 'MgO', field: 'MgO', operator: '<=', value: 18, unit: '%', critical: true, provenance: demo('TS EN 15167-1') },
  { id: 'r-bfs-c-s', routeId: 'bfs-cement', label: 'Sülfür', field: 'sulfide', operator: '<=', value: 2.0, unit: '%', critical: true, provenance: demo('TS EN 15167-1') },
  { id: 'r-bfs-c-moist', routeId: 'bfs-cement', label: 'Nem (öğütme öncesi)', field: 'moisture', operator: '<=', value: 1.0, unit: '%', critical: false, pretreatment: 'Kurutma', provenance: demo('TS EN 15167-1') },
  { id: 'r-bfs-c-fine', routeId: 'bfs-cement', label: 'İncelik (Blaine)', field: 'fineness', operator: '>=', value: 275, unit: 'm²/kg', critical: false, pretreatment: 'Öğütme', provenance: demo('TS EN 15167-1') },

  // ── BFS → aggregate ──
  { id: 'r-bfs-a-cool', routeId: 'bfs-aggregate', label: 'Hava ile soğutulmuş olmalı', field: 'coolingMethod', operator: '=', value: 'Hava ile soğutma', critical: true, provenance: demo('TS EN 13242') },
  { id: 'r-bfs-a-leach', routeId: 'bfs-aggregate', label: 'Sızma testi raporu', field: 'leachingTest', operator: '=', value: true, critical: true, provenance: demo('çevre mevzuatı') },
  { id: 'r-bfs-a-s', routeId: 'bfs-aggregate', label: 'Sülfür', field: 'sulfide', operator: '<=', value: 2.0, unit: '%', critical: false, pretreatment: 'Yaşlandırma / ayrıntılı test', provenance: demo('EN 1744-1') },

  // ── SMS → metal recovery ──
  { id: 'r-sms-m-fe', routeId: 'sms-metal-recovery', label: 'Metalik demir içeriği', field: 'metallicFe', operator: '>=', value: 2, unit: '%', critical: true, provenance: demo('geri kazanım ekonomisi') },
  { id: 'r-sms-m-size', routeId: 'sms-metal-recovery', label: 'Tane boyutu (kırma sonrası)', field: 'particleSize', operator: '<=', value: 50, unit: 'mm', critical: false, pretreatment: 'Kırma', provenance: demo('proses tasarımı') },

  // ── SMS → road / asphalt aggregate ──
  { id: 'r-sms-r-exp', routeId: 'sms-road-aggregate', label: 'Hacim kararlılığı — genleşme', field: 'expansion', operator: '<=', value: 3.5, unit: '%', critical: true, provenance: demo('TS EN 13242 / EN 1744-1') },
  { id: 'r-sms-r-leach', routeId: 'sms-road-aggregate', label: 'Sızma testi raporu', field: 'leachingTest', operator: '=', value: true, critical: true, provenance: demo('çevre mevzuatı') },
  { id: 'r-sms-r-fcao', routeId: 'sms-road-aggregate', label: 'Serbest CaO', field: 'freeCaO', operator: '<=', value: 4, unit: '%', critical: false, pretreatment: 'Yaşlandırma', provenance: demo('EN 1744-1') },
  { id: 'r-sms-r-fe', routeId: 'sms-road-aggregate', label: 'Metalik demir (ayrılmış olmalı)', field: 'metallicFe', operator: '<=', value: 1, unit: '%', critical: false, pretreatment: 'Manyetik ayırma', provenance: demo('proses tasarımı') },

  // ── Mill scale → sinter ──
  { id: 'r-ms-fe', routeId: 'ms-sinter', label: 'Toplam demir', field: 'totalFe', operator: '>=', value: 65, unit: '%', critical: true, provenance: demo('sinter girdi spesifikasyonu') },
  { id: 'r-ms-oil-m', routeId: 'ms-sinter', label: 'Yağ oranı ölçülmüş olmalı', field: 'oil', operator: 'present', critical: true, provenance: demo('BAT referans belgesi') },
  { id: 'r-ms-oil', routeId: 'ms-sinter', label: 'Yağ oranı', field: 'oil', operator: '<=', value: 0.5, unit: '%', critical: false, pretreatment: 'Yağ giderme', provenance: demo('BAT referans belgesi') },
  { id: 'r-ms-moist', routeId: 'ms-sinter', label: 'Nem', field: 'moisture', operator: '<=', value: 4, unit: '%', critical: false, pretreatment: 'Kurutma', provenance: demo('sinter girdi spesifikasyonu') },
  { id: 'r-ms-cont', routeId: 'ms-sinter', label: 'Kirletici analizi raporu', field: 'contaminantsReport', operator: '=', value: true, critical: true, provenance: demo('çevre mevzuatı') },
];

export const RULESET_STATUS = {
  label: 'Demo kural seti',
  note: 'Eşik değerleri motoru göstermek için konulmuş yer tutuculardır; standart kabul sınırı değildir. Faz 2’de standart madde ve sürümüyle değiştirilecek.',
};
