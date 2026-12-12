import type { EconomicAssumptions, EmissionFactors, MaterialId, MaterialMeasurement, MaterialPassport, ResourceDemand } from '../domain/models';
import { prov } from '../domain/provenance';

/**
 * DEMO DATA — every value in this file is SIMULATION. Nothing here is a measurement from KARDEMİR or any real plant.
 * It exists so the passport → compatibility → match → flow → impact journey can be demonstrated end to end.
 */
const SIM = prov('simulation', [], 'Demo numune — gerçek bir laboratuvar sonucu değildir.');

function m(sampleId: string, key: string, value: MaterialMeasurement['value'], unit = '', method?: string): MaterialMeasurement {
  return { key, value, unit, method, sampleId, provenance: SIM };
}

function passport(id: string, materialId: MaterialId, label: string, tonnes: number, ms: MaterialMeasurement[]): MaterialPassport {
  return {
    id,
    isDemo: true,
    sample: { id: `${id}-s1`, materialId, label, provenance: SIM },
    quantity: { value: tonnes, unit: 't/ay', provenance: SIM },
    measurements: ms,
    attachments: [],
    createdAt: '2026-12-12T00:00:00Z',
  };
}

export const DEMO_PASSPORTS: Record<MaterialId, MaterialPassport> = {
  bfs: passport('demo-bfs', 'bfs', 'DEMO · Granüle yüksek fırın cürufu numunesi', 1000, [
    m('demo-bfs-s1', 'CaO', 40.1, '%', 'XRF (demo)'),
    m('demo-bfs-s1', 'SiO2', 35.6, '%', 'XRF (demo)'),
    m('demo-bfs-s1', 'Al2O3', 12.2, '%', 'XRF (demo)'),
    m('demo-bfs-s1', 'MgO', 7.4, '%', 'XRF (demo)'),
    m('demo-bfs-s1', 'sulfide', 0.9, '%', 'demo'),
    m('demo-bfs-s1', 'glassContent', 93, '%', 'XRD (demo)'),
    m('demo-bfs-s1', 'moisture', 9.5, '%', 'Etüv (demo)'),
    m('demo-bfs-s1', 'coolingMethod', 'Su ile granülasyon', '', 'Proses kaydı (demo)'),
    m('demo-bfs-s1', 'granulated', true, '', 'Proses kaydı (demo)'),
  ]),
  sms: passport('demo-sms', 'sms', 'DEMO · Konverter cürufu numunesi', 1000, [
    m('demo-sms-s1', 'productionRoute', 'Bazik oksijen konverteri (BOF)', '', 'Proses kaydı (demo)'),
    m('demo-sms-s1', 'CaO', 44.0, '%', 'XRF (demo)'),
    m('demo-sms-s1', 'SiO2', 13.1, '%', 'XRF (demo)'),
    m('demo-sms-s1', 'FeO', 21.5, '%', 'Titrasyon (demo)'),
    m('demo-sms-s1', 'freeCaO', 6.2, '%', 'demo'),
    m('demo-sms-s1', 'metallicFe', 7.5, '%', 'Manyetik fraksiyon (demo)'),
    m('demo-sms-s1', 'particleSize', 120, 'mm', 'Elek analizi (demo)'),
    m('demo-sms-s1', 'pretreatment', 'İşlenmemiş', '', 'demo'),
  ]),
  'mill-scale': passport('demo-ms', 'mill-scale', 'DEMO · Haddehane tufalı numunesi', 1000, [
    m('demo-ms-s1', 'totalFe', 71.2, '%', 'Titrasyon (demo)'),
    m('demo-ms-s1', 'FeO', 58.0, '%', 'demo'),
    m('demo-ms-s1', 'Fe3O4', 30.0, '%', 'XRD (demo)'),
    m('demo-ms-s1', 'oil', 1.6, '%', 'Çözücü ekstraksiyonu (demo)'),
    m('demo-ms-s1', 'moisture', 6.5, '%', 'Etüv (demo)'),
    m('demo-ms-s1', 'particleSize', 5, 'mm', 'Elek analizi (demo)'),
    m('demo-ms-s1', 'contaminantsReport', true, '', 'demo'),
    m('demo-ms-s1', 'pretreatment', 'İşlenmemiş', '', 'demo'),
  ]),
};

const SIM_DEMAND = prov('simulation', [], 'Simüle alıcı — gerçek bir şirket, kapasite veya mesafe değildir.');
const q = (value: number, unit: string) => ({ value, unit, provenance: SIM_DEMAND });

/** Simulated demand side. External buyers are anonymous archetypes by design. */
export const DEMO_DEMANDS: ResourceDemand[] = [
  { id: 'd-cem-a', buyer: 'Çimento tesisi A (simüle)', routeId: 'bfs-cement', location: 'Batı Karadeniz (temsili)', capacityTonnes: q(600, 't/ay'), distanceKm: q(95, 'km'), isExternal: true, provenance: SIM_DEMAND },
  { id: 'd-cem-b', buyer: 'Çimento tesisi B (simüle)', routeId: 'bfs-cement', location: 'İç Anadolu (temsili)', capacityTonnes: q(500, 't/ay'), distanceKm: q(230, 'km'), isExternal: true, provenance: SIM_DEMAND },
  { id: 'd-agg-1', buyer: 'Agrega / yol projesi (simüle)', routeId: 'bfs-aggregate', location: 'Karabük çevresi (temsili)', capacityTonnes: q(800, 't/ay'), distanceKm: q(35, 'km'), isExternal: true, provenance: SIM_DEMAND },
  { id: 'd-rec-1', buyer: 'Metal geri kazanım hattı (temsili)', routeId: 'sms-metal-recovery', location: 'Tesis içi (temsili)', capacityTonnes: q(1000, 't/ay'), distanceKm: q(2, 'km'), isExternal: false, provenance: SIM_DEMAND },
  { id: 'd-road-1', buyer: 'Yol altyapı projesi (simüle)', routeId: 'sms-road-aggregate', location: 'Batı Karadeniz (temsili)', capacityTonnes: q(700, 't/ay'), distanceKm: q(60, 'km'), isExternal: true, provenance: SIM_DEMAND },
  { id: 'd-sin-1', buyer: 'Sinter tesisi (iç kullanım, talep simüle)', routeId: 'ms-sinter', location: 'Karabük (tesis içi)', capacityTonnes: q(450, 't/ay'), distanceKm: q(1.5, 'km'), isExternal: false, provenance: SIM_DEMAND },
  { id: 'd-sin-2', buyer: 'Peletleme tesisi (simüle)', routeId: 'ms-sinter', location: 'Akdeniz (temsili)', capacityTonnes: q(800, 't/ay'), distanceKm: q(780, 'km'), isExternal: true, provenance: SIM_DEMAND },
];

/** Placeholder economics — clearly simulation, user-editable in the UI. */
export const DEMO_ECONOMICS: EconomicAssumptions = {
  valuePerTonne: { 'd-cem-a': 520, 'd-cem-b': 520, 'd-agg-1': 160, 'd-rec-1': 900, 'd-road-1': 180, 'd-sin-1': 650, 'd-sin-2': 650 },
  pretreatmentCostPerTonne: { 'd-cem-a': 240, 'd-cem-b': 240, 'd-agg-1': 70, 'd-rec-1': 210, 'd-road-1': 95, 'd-sin-1': 180, 'd-sin-2': 180 },
  transportCostPerTonneKm: 2.4,
  provenance: prov('simulation', [], 'Varsayımsal birim değerler (TL) — piyasa verisi değildir.'),
};

/** Emission factors are UNKNOWN in Phase 01: no verified coefficient has been sourced. */
export const UNKNOWN_EMISSIONS: EmissionFactors = {
  avoidedPerTonne: {},
  transportPerTonneKm: null,
  pretreatmentPerTonne: {},
  provenance: prov('unknown', [], 'Doğrulanmış emisyon katsayısı henüz bilgi tabanında yok.'),
};
