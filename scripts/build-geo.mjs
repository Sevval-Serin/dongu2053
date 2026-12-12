// Builds src/data/geo/turkey-provinces.topo.json from Natural Earth 1:10m admin-1 (public domain).
// Usage: node scripts/build-geo.mjs <path/to/ne_10m_admin_1_states_provinces.geojson>
// Source: https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_admin_1_states_provinces.geojson
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('Usage: node scripts/build-geo.mjs <ne_10m_admin_1_states_provinces.geojson>');
  process.exit(1);
}
const require = createRequire(import.meta.url);
const bin = path.join(path.dirname(require.resolve('mapshaper/package.json')), 'bin', 'mapshaper');
const out = 'src/data/geo/turkey-provinces.topo.json';

execFileSync(process.execPath, [
  bin,
  '-i', src,
  '-filter', "adm0_a3 === 'TUR'",
  // ISO 3166-2:TR codes are the licence-plate codes (TR-01 … TR-81).
  '-each', 'code = parseInt(iso_3166_2.slice(3), 10)',
  '-filter-fields', 'code',
  '-rename-layers', 'provinces',
  '-simplify', 'weighted', '12%', 'keep-shapes',
  '-o', out, 'format=topojson', 'quantization=20000', 'force',
], { stdio: 'inherit' });

const topo = JSON.parse(readFileSync(out, 'utf8'));
const codes = topo.objects.provinces.geometries.map((g) => g.properties.code).sort((a, b) => a - b);
const unique = new Set(codes);
if (codes.length !== 81 || unique.size !== 81 || codes[0] !== 1 || codes[80] !== 81) {
  console.error('Province code check FAILED', codes);
  process.exit(1);
}
console.log(`OK — 81 provinces, unique codes 1..81 → ${out}`);
