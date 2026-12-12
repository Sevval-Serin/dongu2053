import type { NetworkEdge, NetworkNode, ResourceNetwork } from '../domain/models';
import { prov } from '../domain/provenance';

const lit = (note: string) => prov('literature', [], note);
const rep = prov('assumption', [], 'Temsili süreç — Karabük’te böyle bir tesisin varlığı doğrulanmadı.');
const ext = prov('simulation', [], 'Şehir dışı potansiyel alıcı — temsili; gerçek bir şirket veya ticari ilişki ifade etmez.');

/**
 * Stylised Karabük industrial ecosystem. Node evidence separates real (sourced) units of KARDEMİR from representative
 * processes and external potential buyers. Edges are technically known routes (literature level), not facility practice.
 */
export const KARABUK_NODES: NetworkNode[] = [
  {
    id: 'kd-sinter', label: 'Sinter Tesisi', short: 'SİNTER', kind: 'sinter', evidence: 'secondary', facilityId: 'kardemir',
    position: [-8.5, -3.5], method: 'Demir cevheri ince taneleri ve demir içeren ikincil malzemelerin yakılarak topaklanması.',
    outputs: ['Sinter'], needs: ['Demir cevheri tozu', 'Demir içeren ikincil hammaddeler (ör. ön işlemli tufal)', 'Kok tozu', 'Kireçtaşı'],
    provenance: prov('secondary-source', ['news-kardemir-process']),
  },
  {
    id: 'kd-bf', label: 'Yüksek Fırın', short: 'YÜKSEK FIRIN', kind: 'blast-furnace', evidence: 'secondary', facilityId: 'kardemir',
    position: [-3.2, -5.2], method: 'Demir cevheri/sinterin kok ile indirgenerek sıvı ham demire dönüştürülmesi.',
    outputs: ['Sıcak metal (ham demir)', 'Yüksek fırın cürufu', 'Yüksek fırın gazı'], needs: ['Sinter / pelet', 'Kok', 'Kireçtaşı'],
    provenance: prov('secondary-source', ['news-kardemir-process']),
  },
  {
    id: 'kd-bof', label: 'Çelikhane (Konverter)', short: 'ÇELİKHANE', kind: 'steelmaking-bof', evidence: 'secondary', facilityId: 'kardemir',
    position: [2.4, -3.8], method: 'Sıcak metale oksijen üflenerek karbonun giderilmesi ve sıvı çeliğe dönüştürülmesi (bazik oksijen prosesi).',
    outputs: ['Sıvı çelik / kütük', 'Çelikhane cürufu'], needs: ['Sıcak metal', 'Hurda', 'Kireç', 'Geri kazanılmış metal'],
    provenance: prov('secondary-source', ['news-kardemir-process']),
  },
  {
    id: 'kd-rolling', label: 'Haddehaneler', short: 'HADDEHANE', kind: 'rolling-mill', evidence: 'verified', facilityId: 'kardemir',
    position: [7.6, -0.6], method: 'Kütüklerin ısıtılıp sıcak haddelenerek ray, profil, çubuk ve kangala dönüştürülmesi.',
    outputs: ['Uzun mamul', 'Tufal'], needs: ['Kütük / blum', 'Enerji'],
    provenance: prov('verified-facility', ['kardemir-web'], '“Çubuk ve Kangal Haddehanesi” şirket sitesinde yer alıyor.'),
  },
  {
    id: 'rep-granulation', label: 'Cüruf Granülasyon ve Öğütme', short: 'GRANÜLASYON', kind: 'slag-granulation', evidence: 'representative',
    position: [-6.4, 2.6], method: 'Sıvı cürufun su ile hızla soğutularak camsı granüle hale getirilmesi; kurutma ve öğütme.',
    outputs: ['Granüle yüksek fırın cürufu (GBFS)', 'Öğütülmüş cüruf (GGBS)'], needs: ['Sıvı yüksek fırın cürufu', 'Su', 'Öğütme enerjisi'],
    provenance: rep,
  },
  {
    id: 'rep-slag-processing', label: 'Çelikhane Cürufu İşleme', short: 'CÜRUF İŞLEME', kind: 'slag-processing', evidence: 'representative',
    position: [1.6, 2.8], method: 'Soğutma, kırma, eleme ve yaşlandırma ile cürufun kararlı hale getirilmesi.',
    outputs: ['İşlenmiş cüruf', 'Metal içeren fraksiyon'], needs: ['Çelikhane cürufu'],
    provenance: rep,
  },
  {
    id: 'rep-metal-recovery', label: 'Metal Geri Kazanım', short: 'METAL GERİ KAZANIM', kind: 'metal-recovery', evidence: 'representative',
    position: [5.6, 4.6], method: 'Manyetik ayırma ile cüruftaki metalik demirin geri kazanılması.',
    outputs: ['Geri kazanılmış metal'], needs: ['Metal içeren cüruf fraksiyonu'],
    provenance: rep,
  },
  {
    id: 'rep-scale-prep', label: 'Tufal Ön İşlem', short: 'TUFAL ÖN İŞLEM', kind: 'scale-pretreatment', evidence: 'representative',
    position: [9.4, -6.4], method: 'Yağ giderme, kurutma ve eleme ile tufalin sinter girdisine hazırlanması.',
    outputs: ['Ön işlemli tufal'], needs: ['Tufal'],
    provenance: rep,
  },
  {
    id: 'rep-aggregate', label: 'Agrega Üretimi', short: 'AGREGA', kind: 'aggregate', evidence: 'representative',
    position: [-1.6, 7.4], method: 'Kırma ve eleme ile yol ve asfalt için tane dağılımına uygun agrega üretimi.',
    outputs: ['Cüruf agregası'], needs: ['Hava soğutmalı yüksek fırın cürufu', 'İşlenmiş çelikhane cürufu'],
    provenance: rep,
  },
  {
    id: 'ext-cement', label: 'Çimento Üretimi', short: 'ÇİMENTO', kind: 'cement', evidence: 'external-potential',
    position: [-12.2, 8.6], method: 'Klinker ile öğütülmüş granüle cürufun karıştırılması (cüruflu çimento) veya betonda mineral katkı.',
    outputs: ['Cüruflu çimento'], needs: ['Klinker', 'Öğütülmüş granüle yüksek fırın cürufu', 'Alçıtaşı'],
    provenance: ext,
  },
  {
    id: 'ext-road', label: 'Yol ve Altyapı', short: 'YOL / ALTYAPI', kind: 'road', evidence: 'external-potential',
    position: [7.8, 11.2], method: 'Alt temel, temel ve asfalt tabakalarında agrega kullanımı.',
    outputs: ['Yol tabakaları'], needs: ['Uygun hacim kararlılığına sahip agrega'],
    provenance: ext,
  },
];

const e = (id: string, from: string, to: string, kind: NetworkEdge['kind'], carrier: string, materials: NetworkEdge['materials'], routeIds: string[], note: string): NetworkEdge => ({
  id, from, to, kind, carrier, materials, routeIds, provenance: lit(note),
});

export const KARABUK_EDGES: NetworkEdge[] = [
  // Main production line
  e('m-sinter-bf', 'kd-sinter', 'kd-bf', 'mainline', 'Sinter', [], [], 'Entegre tesis ana üretim akışı.'),
  e('m-bf-bof', 'kd-bf', 'kd-bof', 'mainline', 'Sıcak metal', [], [], 'Entegre tesis ana üretim akışı.'),
  e('m-bof-roll', 'kd-bof', 'kd-rolling', 'mainline', 'Kütük / yarı mamul', [], [], 'Entegre tesis ana üretim akışı.'),
  // Blast furnace slag
  e('b-bf-gran', 'kd-bf', 'rep-granulation', 'byproduct', 'Sıvı yüksek fırın cürufu', ['bfs'], ['bfs-cement'], 'Yüksek fırın cürufunun granülasyonu bilinen bir rotadır.'),
  e('s-gran-cem', 'rep-granulation', 'ext-cement', 'supply', 'Öğütülmüş granüle cüruf', ['bfs'], ['bfs-cement'], 'GGBS çimento/beton bileşeni olarak kullanılabilir (koşullara bağlı).'),
  e('b-bf-agg', 'kd-bf', 'rep-aggregate', 'byproduct', 'Hava soğutmalı cüruf', ['bfs'], ['bfs-aggregate'], 'Hava soğutmalı cüruf agrega olarak değerlendirilebilir (koşullara bağlı).'),
  // Steelmaking slag
  e('b-bof-proc', 'kd-bof', 'rep-slag-processing', 'byproduct', 'Çelikhane cürufu', ['sms'], ['sms-metal-recovery', 'sms-road-aggregate'], 'Çelikhane cürufu işleme bilinen bir rotadır.'),
  e('t-proc-rec', 'rep-slag-processing', 'rep-metal-recovery', 'treatment', 'Metal içeren fraksiyon', ['sms'], ['sms-metal-recovery'], 'Manyetik ayırma ile metal geri kazanımı.'),
  e('r-rec-bof', 'rep-metal-recovery', 'kd-bof', 'return', 'Geri kazanılmış metal', ['sms'], ['sms-metal-recovery'], 'Geri kazanılan metal çelik üretimine dönebilir.'),
  e('t-proc-agg', 'rep-slag-processing', 'rep-aggregate', 'treatment', 'Yaşlandırılmış cüruf', ['sms'], ['sms-road-aggregate'], 'Hacim kararlılığı sağlanırsa agrega olabilir.'),
  e('s-agg-road', 'rep-aggregate', 'ext-road', 'supply', 'Cüruf agregası', ['bfs', 'sms'], ['bfs-aggregate', 'sms-road-aggregate'], 'Yol ve asfalt uygulamaları (koşullara bağlı).'),
  // Mill scale
  e('b-roll-prep', 'kd-rolling', 'rep-scale-prep', 'byproduct', 'Tufal', ['mill-scale'], ['ms-sinter'], 'Sıcak haddelemede tufal oluşur.'),
  e('r-prep-sinter', 'rep-scale-prep', 'kd-sinter', 'return', 'Ön işlemli tufal', ['mill-scale'], ['ms-sinter'], 'Ön işlemli tufal sinter girdisi olabilir (koşullara bağlı).'),
];

export const KARABUK_NETWORK: ResourceNetwork = { nodes: KARABUK_NODES, edges: KARABUK_EDGES };
