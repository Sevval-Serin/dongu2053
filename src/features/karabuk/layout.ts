import type { SceneZone } from '../../domain/models';

/**
 * Stylised site layout shared by the 3D maquette and the 2D scheme (scene units ≈ metres of the model, x → east,
 * z → south). Node positions come from knowledge/graph.json; these rectangles only frame the three zones so verified,
 * representative and regional items are visually separated. Not a site plan of KARDEMİR.
 */
export const ZONE_RECTS: Record<SceneZone, { x: readonly [number, number]; z: readonly [number, number] }> = {
  plant: { x: [-19, 14], z: [-8.6, 0.9] },
  processing: { x: [-15.5, 13.5], z: [2.1, 8.6] },
  regional: { x: [-20, 11], z: [10, 15.6] },
};

/** Labels sit just in front of each zone's front-left corner, in the free strip between zones. */
export const ZONE_LABEL: Record<SceneZone, { title: string; sub: string; anchor: [number, number, number] }> = {
  plant: { title: 'Karabük üretim ekosistemi', sub: 'KARDEMİR · kaynakla doğrulanmış süreçler · yerleşim stilize', anchor: [-19, 0, 0.95] },
  processing: { title: 'Temsili yan ürün işleme', sub: 'Karabük’te varlığı doğrulanmadı', anchor: [-15.5, 0, 8.65] },
  regional: { title: 'Bölgesel potansiyel değerlendirme ağı', sub: 'Temsili alıcı profilleri · gerçek şirket değil', anchor: [-20, 0, 15.65] },
};

export const ZONES: SceneZone[] = ['plant', 'processing', 'regional'];
