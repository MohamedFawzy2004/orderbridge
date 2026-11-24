// Builds apps/web/src/pages/overview/map/egypt-governorates.ts from the geoBoundaries gbOpen
// EGY ADM1 simplified GeoJSON (release 9469f09; OpenStreetMap contributors, ODbL 1.0).
//
//   node scripts/build-egypt-map.mjs <path-to>/geoBoundaries-EGY-ADM1_simplified.geojson
//
// The source file is not committed. Its URL, commit and SHA-256 are recorded in the output header
// and in docs/design/signature/DATA_SOURCES.md. The output is a derived database under ODbL 1.0:
// keep the attribution and licence note with it.
//
// Steps: equirectangular projection scaled by cos(27°) (Egypt's mid-latitude), Douglas–Peucker
// simplification in projected units, drop islands under MIN_AREA, round to 0.1, and a label point
// per governorate inside its largest polygon (best of a grid search by distance to the edge).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SOURCE_URL =
  'https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/EGY/ADM1/geoBoundaries-EGY-ADM1_simplified.geojson';
const WIDTH = 1000;
const TOLERANCE = 0.45;
const MIN_AREA = 6; // projected units²
const out = resolve(
  import.meta.dirname,
  '../apps/web/src/pages/overview/map/egypt-governorates.ts',
);

const input = process.argv[2];
if (!input) {
  console.error('usage: node scripts/build-egypt-map.mjs <geojson>');
  process.exit(2);
}
const bytes = readFileSync(input);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const geo = JSON.parse(bytes.toString('utf8'));

const K = Math.cos((27 * Math.PI) / 180);
const polygonsOf = (g) => (g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]);

let minX = Infinity;
let maxX = -Infinity;
let minY = Infinity;
let maxY = -Infinity;
for (const f of geo.features) {
  for (const poly of polygonsOf(f.geometry)) {
    for (const [lon, lat] of poly[0]) {
      minX = Math.min(minX, lon * K);
      maxX = Math.max(maxX, lon * K);
      minY = Math.min(minY, -lat);
      maxY = Math.max(maxY, -lat);
    }
  }
}
const scale = WIDTH / (maxX - minX);
const HEIGHT = Math.ceil((maxY - minY) * scale);
const project = ([lon, lat]) => [(lon * K - minX) * scale, (-lat - minY) * scale];

function perpendicular(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}
function simplify(points) {
  if (points.length < 4) return points;
  let index = 0;
  let max = 0;
  const last = points.length - 1;
  for (let i = 1; i < last; i += 1) {
    const d = perpendicular(points[i], points[0], points[last]);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  if (max <= TOLERANCE) return [points[0], points[last]];
  return [...simplify(points.slice(0, index + 1)).slice(0, -1), ...simplify(points.slice(index))];
}
const area = (ring) =>
  ring.reduce((sum, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return sum + (p[0] * q[1] - q[0] * p[1]);
  }, 0) / 2;

function inside(pt, ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) {
      hit = !hit;
    }
  }
  return hit;
}
function edgeDistance(pt, ring) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [ax, ay] = ring[j];
    const [bx, by] = ring[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(
      0,
      Math.min(1, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / (dx * dx + dy * dy || 1)),
    );
    best = Math.min(best, Math.hypot(pt[0] - (ax + t * dx), pt[1] - (ay + t * dy)));
  }
  return best;
}
function labelPoint(ring) {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = null;
  const N = 60;
  for (let i = 0; i <= N; i += 1) {
    for (let j = 0; j <= N; j += 1) {
      const pt = [x0 + ((x1 - x0) * i) / N, y0 + ((y1 - y0) * j) / N];
      if (!inside(pt, ring)) continue;
      const d = edgeDistance(pt, ring);
      if (!best || d > best.d) best = { pt, d };
    }
  }
  return best ? best.pt : [(x0 + x1) / 2, (y0 + y1) / 2];
}

const r1 = (n) => Math.round(n * 10) / 10;
const shapes = [];
for (const f of geo.features) {
  const code = f.properties.shapeISO;
  const rings = [];
  let largest = null;
  for (const poly of polygonsOf(f.geometry)) {
    const outer = simplify(poly[0].map(project));
    const a = Math.abs(area(outer));
    if (a < MIN_AREA || outer.length < 4) continue;
    rings.push(outer);
    if (!largest || a > largest.a) largest = { ring: outer, a };
  }
  if (!largest) throw new Error(`${code}: no polygon left after simplification`);
  const d = rings
    .map((ring) => {
      const pts = ring.slice(0, -1).map(([x, y]) => [r1(x), r1(y)]);
      return `M${pts.map(([x, y]) => `${x} ${y}`).join('L')}Z`;
    })
    .join('');
  const [lx, ly] = labelPoint(largest.ring);
  shapes.push({ code, d, x: r1(lx), y: r1(ly) });
}
shapes.sort((a, b) => a.code.localeCompare(b.code));

const header = `// GENERATED by scripts/build-egypt-map.mjs. Do not edit by hand.
// Source: geoBoundaries gbOpen EGY ADM1 (simplified), ${SOURCE_URL}
// Source SHA-256: ${sha256}
// Boundary data © OpenStreetMap contributors (via geoBoundaries, wmgeolab), Open Data Commons
// Open Database License 1.0 (https://opendatacommons.org/licenses/odbl/1-0/). This file is a
// derived database and is distributed under the same licence. Boundaries are generalized for a
// small overview map; they are not survey-accurate and imply no position on any boundary.
`;
const body = `import type { GovernorateCode } from '@orderbridge/contracts';

export const EGYPT_VIEWBOX = { width: ${WIDTH}, height: ${HEIGHT} } as const;

export interface GovernorateShape {
  code: GovernorateCode;
  /** SVG path in viewBox units. */
  d: string;
  /** A point inside the governorate's largest polygon, for a marker or label. */
  x: number;
  y: number;
}

export const EGYPT_GOVERNORATES: readonly GovernorateShape[] = ${JSON.stringify(shapes, null, 2)
  .replace(/"code": "([^"]+)"/g, "code: '$1'")
  .replace(/"d": /g, 'd: ')
  .replace(/"x": /g, 'x: ')
  .replace(/"y": /g, 'y: ')} as const;
`;
writeFileSync(out, header + body);
console.log(
  `wrote ${out}: ${shapes.length} governorates, ${(Buffer.byteLength(header + body) / 1024).toFixed(1)} KiB, viewBox ${WIDTH}×${HEIGHT}`,
);
