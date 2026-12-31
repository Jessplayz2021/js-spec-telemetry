// Draws the Home Screen icons (public/icons/icon-180.png and icon-512.png): one frame of gun camera
// film, with a tank in it ringed in red pencil, the same drawing as favicon.svg. No dependencies
// beyond Node itself; the approach is ABC's tools/make-icons.mjs (a tiny PNG writer and supersampled shapes).
// Run from the repository root: node tools/make-icons.mjs   (or npm run icons)
// A test checks the committed PNGs match this script, so change the drawing here and re-run it.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SIZES = [180, 512];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
const png = (size, rgb) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour RGB, no alpha (iOS fills transparent corners with black anyway)
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

// The drawing, on favicon.svg's 64 by 64 grid. The square is filled to its edges: phones round it off.
const FILM = [0x1b, 0x18, 0x14];
const LEADER = [0xeb, 0xe4, 0xcc];
const GROUND = [0xb9, 0xb1, 0x96];
const PENCIL = [0xdc, 0x2c, 0x18];

/** Inside the rounded rectangle at (left, top), `w` by `h`, with corner radius r? */
function inRect(x, y, left, top, w, h, r = 0) {
  const dx = Math.max(left + r - x, 0, x - (left + w - r));
  const dy = Math.max(top + r - y, 0, y - (top + h - r));
  return Math.hypot(dx, dy) <= r;
}

/** Inside a polygon? (even-odd rule) */
function inShape(x, y, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** `steps` points along a Bezier curve with any number of control points. */
function curve(points, steps = 24) {
  return Array.from({ length: steps + 1 }, (_, i) => {
    let left = points;
    while (left.length > 1) left = left.slice(1).map(([x, y], k) => [left[k][0] + (x - left[k][0]) * (i / steps), left[k][1] + (y - left[k][1]) * (i / steps)]);
    return left[0];
  });
}

const HOLES = [7, 21, 35, 49].flatMap((x) => [[x, 5], [x, 53]]);
const HILLS = [...curve([[6, 38], [20, 33], [34, 36]]), ...curve([[34, 36], [48, 39], [58, 34]]), [58, 49], [6, 49]];
const HULL = [[19, 35], [44, 35], [47, 37.5], [45, 39.5], [18, 39.5], [16, 37.5]];
const TURRET = [[23, 35], [24.5, 29.5], [34.5, 29.5], [37, 35]];
const RING = [
  [[25, 17.5], [14, 20], [9, 27], [10.5, 35]],
  [[10.5, 35], [12.5, 45], [26, 49.5], [38, 46.5]],
  [[38, 46.5], [50, 43.5], [56, 34], [51.5, 25.5]],
  [[51.5, 25.5], [47.5, 18.5], [35, 15.5], [24, 20]],
].flatMap((c) => curve(c));

/** Distance from (x, y) to the pencil ring. */
function toRing(x, y) {
  let best = Infinity;
  for (let i = 1; i < RING.length; i++) {
    const [ax, ay] = RING[i - 1];
    const dx = RING[i][0] - ax;
    const dy = RING[i][1] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

function colourAt(x, y) {
  if (inRect(x, y, 6, 15, 52, 34, 3.5)) {
    if (toRing(x, y) <= 2.2) return PENCIL;
    if (inShape(x, y, HULL) || inShape(x, y, TURRET) || inRect(x, y, 35, 30.5, 15, 2.2) || inRect(x, y, 17, 39.5, 28, 5, 2.5)) return FILM;
    return inShape(x, y, HILLS) ? GROUND : LEADER;
  }
  return HOLES.some(([left, top]) => inRect(x, y, left, top, 8, 6, 1.8)) ? LEADER : FILM;
}

export function draw(size) {
  const rgb = Buffer.alloc(size * size * 3);
  const samples = 4; // 4x4 supersampling for smooth edges
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const sum = [0, 0, 0];
      for (let k = 0; k < samples * samples; k++) {
        const x = ((px + ((k % samples) + 0.5) / samples) / size) * 64;
        const y = ((py + (Math.floor(k / samples) + 0.5) / samples) / size) * 64;
        colourAt(x, y).forEach((v, i) => { sum[i] += v; });
      }
      sum.forEach((v, i) => { rgb[(py * size + px) * 3 + i] = Math.round(v / (samples * samples)); });
    }
  }
  return png(size, rgb);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'public', 'icons');
  mkdirSync(dir, { recursive: true });
  for (const size of SIZES) {
    writeFileSync(path.join(dir, `icon-${size}.png`), draw(size));
    console.log(`public/icons/icon-${size}.png`);
  }
}
