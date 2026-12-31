// JS SPEC // TELEMETRY - the little gun camera pictures on the film. They are drawings, made on a
// canvas here, to suit the kind of battle: never footage, and the page says so. sceneFor() picks one
// from what the replay records (mode, map, your kills); the drawing code only runs in a browser.

export const SCENE_W = 254;
export const SCENE_H = 280;

/** A small seeded random number generator, so a battle keeps the same picture. -> () => [0, 1) */
export function rng(seed) {
  let a = (Number(seed) || 0) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLACES = [
  ['snow', /snow|arctic|winter|alaska|ladoga|finland|sweden|kamchatka/i],
  ['desert', /desert|sinai|tunisia|israel|syria|africa|aral|india|egypt/i],
  ['town', /town|berlin|suburb|city|factory|port|breslau|normandy|castle|villages|europe|montmedy|rheinland|ardennes/i],
];

/** Which picture suits a battle: 'ship', 'jet', 'snow', 'desert', 'town' or 'field'. */
export function sceneFor(match) {
  const mode = String(match?.mode ?? '').toLowerCase();
  const kills = match?.me?.kills ?? { air: 0, ground: 0, naval: 0 };
  if (/naval|ship/.test(mode) || kills.naval > Math.max(kills.air, kills.ground)) return 'ship';
  const tanks = mode.startsWith('air_ground');
  if (!tanks && /strike|air|base_dom/.test(mode)) return 'jet';
  if (kills.air > kills.ground) return 'jet';
  const where = `${match?.map ?? ''} ${match?.level ?? ''}`;
  return PLACES.find(([, words]) => words.test(where))?.[0] ?? 'field';
}

// ---------- drawing ----------

function sky(c, top, low) {
  const g = c.createLinearGradient(0, 0, 0, 170);
  g.addColorStop(0, top);
  g.addColorStop(1, low);
  c.fillStyle = g;
  c.fillRect(0, 0, SCENE_W, SCENE_H);
}

function hills(c, y, a, colour, n = 9) {
  c.fillStyle = colour;
  c.beginPath();
  c.moveTo(0, SCENE_H);
  for (let i = 0; i <= n; i++) c.lineTo((SCENE_W * i) / n, y + Math.sin(i * 1.7 + a) * a);
  c.lineTo(SCENE_W, SCENE_H);
  c.fill();
}

/** Puffs along a line from (x, y), growing from r0 to r1. */
function smoke(c, r, { x, y, dx, dy, n, r0, r1, dark, alpha = 0.2 }) {
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const s = r0 + (r1 - r0) * t;
    const px = x + dx * t + (r() - 0.5) * s * 1.3;
    const py = y + dy * t + (r() - 0.5) * s * 0.9;
    const k = Math.round(dark + r() * 40);
    const g = c.createRadialGradient(px - s * 0.25, py - s * 0.3, 0, px, py, s);
    g.addColorStop(0, `rgba(${k + 45},${k + 45},${k + 45},${alpha})`);
    g.addColorStop(1, `rgba(${k},${k},${k},0)`);
    c.fillStyle = g;
    c.fillRect(px - s, py - s, 2 * s, 2 * s);
  }
}

function flash(c, x, y, s) {
  const g = c.createRadialGradient(x, y, 0, x, y, s);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.35, 'rgba(255,255,248,0.9)');
  g.addColorStop(1, 'rgba(255,255,240,0)');
  c.fillStyle = g;
  c.fillRect(x - s, y - s, 2 * s, 2 * s);
}

function shape(c, points, fill) {
  c.fillStyle = fill;
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fill();
}

function streaks(c, lines, width = 2) {
  c.strokeStyle = 'rgba(255,255,248,0.94)';
  c.lineWidth = width;
  c.beginPath();
  for (const [x1, y1, x2, y2] of lines) {
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
  }
  c.stroke();
}

function metal(c, light, dark, y0, y1) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, light);
  g.addColorStop(1, dark);
  return g;
}

function tank(c, x, y, scale, flip) {
  c.save();
  c.translate(x, y);
  c.scale(flip ? -scale : scale, scale);
  c.fillStyle = 'rgba(10,10,10,0.45)';
  c.beginPath();
  c.ellipse(0, 20, 66, 6, 0, 0, 7);
  c.fill();
  shape(c, [[-58, 2], [58, 2], [62, 9], [48, 20], [-48, 20], [-61, 10]], '#161616');
  c.strokeStyle = '#4b4b4b';
  c.lineWidth = 2;
  c.setLineDash([2, 2]);
  c.beginPath();
  c.moveTo(-48, 20);
  c.lineTo(48, 20);
  c.lineTo(60, 11);
  c.stroke();
  c.setLineDash([]);
  for (let i = 0; i < 6; i++) {
    for (const [size, colour] of [[7.6, '#5a5a5a'], [5.4, '#262626'], [2, '#777']]) {
      c.fillStyle = colour;
      c.beginPath();
      c.arc(-42 + i * 16.6, 12, size, 0, 7);
      c.fill();
    }
  }
  shape(c, [[-60, 3], [-56, -9], [34, -11], [62, 0], [60, 4]], metal(c, '#7d7d7a', '#333', -14, 4));
  shape(c, [[-56, -9], [34, -11], [38, -9], [-55, -7]], '#9c9c97');
  shape(c, [[-34, -11], [-38, -22], [-26, -30], [8, -31], [30, -21], [27, -11]], metal(c, '#8d8d88', '#3a3a3a', -32, -10));
  c.fillStyle = '#4a4a4a';
  c.fillRect(-14, -37, 18, 7);
  c.fillStyle = metal(c, '#8d8d88', '#2a2a2a', -23, -17);
  c.fillRect(26, -23, 58, 5);
  c.fillStyle = '#3b3b3b';
  c.fillRect(48, -24.5, 11, 8);
  c.strokeStyle = '#222';
  c.lineWidth = 0.8;
  c.beginPath();
  c.moveTo(-24, -30);
  c.lineTo(-32, -60);
  c.stroke();
  c.restore();
}

/** A jet from behind, banking, with its burners lit. */
function jet(c, x, y, scale, turn) {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  c.scale(scale, scale);
  const g = metal(c, '#7b7b78', '#1d1d1d', -12, 12);
  shape(c, [[-84, 8], [-20, -3], [20, -3], [84, 8], [84, 10], [20, 6], [-20, 6], [-84, 10]], g);
  shape(c, [[-46, 9], [-14, 2], [14, 2], [46, 9], [46, 11], [14, 8], [-14, 8], [-46, 11]], '#2b2b2b');
  shape(c, [[-17, -3], [-29, -34], [-23, -34], [-8, -4]], '#2f2f2f');
  shape(c, [[17, -3], [29, -34], [23, -34], [8, -4]], '#3a3a3a');
  c.fillStyle = g;
  c.beginPath();
  c.ellipse(0, 0, 21, 11, 0, 0, 7);
  c.fill();
  c.fillStyle = '#85857f';
  c.beginPath();
  c.ellipse(0, -9, 7, 5, 0, 0, 7);
  c.fill();
  c.fillStyle = '#191919';
  for (const e of [-9, 9]) {
    c.beginPath();
    c.arc(e, 2, 7.5, 0, 7);
    c.fill();
  }
  flash(c, -9, 2, 11);
  flash(c, 9, 2, 11);
  c.restore();
}

function sight(c) {
  c.save();
  c.strokeStyle = 'rgba(255,255,250,0.85)';
  c.lineWidth = 1.5;
  c.shadowColor = '#fff';
  c.shadowBlur = 5;
  c.beginPath();
  c.arc(127, 146, 52, 0, 7);
  c.stroke();
  c.beginPath();
  const marks = [[60, 146, 100, 146], [154, 146, 194, 146], [127, 79, 127, 119], [127, 173, 127, 213]];
  for (let i = 1; i < 5; i++) marks.push([121, 173 + i * 9, 133, 173 + i * 9]);
  for (const [x1, y1, x2, y2] of marks) {
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
  }
  c.stroke();
  c.fillStyle = '#fff';
  c.beginPath();
  c.arc(127, 146, 2, 0, 7);
  c.fill();
  c.restore();
}

/** A house with its roof blown in, standing on y. */
function ruin(c, x, y, w, h, wall, windows) {
  shape(c, [[x, y], [x, y - h], [x + w * 0.3, y - h - 8], [x + w * 0.5, y - h + 12], [x + w * 0.75, y - h + 2], [x + w, y - h + 22], [x + w, y]], wall);
  c.fillStyle = windows;
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < Math.floor(h / 30); j++) c.fillRect(x + 7 + i * w * 0.45, y - h + 26 + j * 23, w * 0.2, 12);
  }
}

const HOUSES = [[4, 50, 74], [62, 34, 48], [176, 42, 60], [214, 46, 92]];

const SCENES = {
  field(c, r, hit) {
    sky(c, '#a9aaa5', '#e6e6df');
    smoke(c, r, { x: 30, y: 40, dx: 200, dy: 20, n: 34, r0: 22, r1: 40, dark: 205 });
    hills(c, 152, 4, '#8c8e86');
    hills(c, 170, 6, '#74766e');
    c.strokeStyle = 'rgba(40,40,40,0.4)';
    c.lineWidth = 0.9;
    c.beginPath();
    for (let i = 0; i < 650; i++) {
      const x = r() * SCENE_W;
      const y = 182 + r() * 98;
      c.moveTo(x, y);
      c.lineTo(x + (r() - 0.5) * 3, y - 4 - (y - 180) * 0.1);
    }
    c.stroke();
    if (hit) smoke(c, r, { x: 112, y: 140, dx: 70, dy: -150, n: 130, r0: 9, r1: 46, dark: 22, alpha: 0.26 });
    tank(c, 126, 172, 1.12, !hit);
    if (hit) {
      flash(c, 112, 136, 27);
      c.fillStyle = '#fff';
      for (let i = 0; i < 40; i++) c.fillRect(112 + (r() - 0.5) * 80, 130 + (r() - 0.7) * 60, 1.3, 1.3);
    }
  },
  snow(c, r, hit) {
    sky(c, '#8f918e', '#dedfd9');
    smoke(c, r, { x: 20, y: 50, dx: 220, dy: -10, n: 40, r0: 20, r1: 44, dark: 190, alpha: 0.16 });
    hills(c, 140, 5, '#8b8d89');
    for (let i = 0; i < 46; i++) {
      const x = r() * SCENE_W;
      const h = 12 + r() * 22;
      shape(c, [[x - 6, 152], [x, 152 - h], [x + 6, 152]], '#50524f');
    }
    hills(c, 156, 4, '#d9dad4');
    hills(c, 196, 6, '#c3c4be');
    if (hit) smoke(c, r, { x: 128, y: 134, dx: 60, dy: -120, n: 90, r0: 8, r1: 40, dark: 40, alpha: 0.24 });
    tank(c, 118, 168, 1.05, true);
    c.strokeStyle = 'rgba(70,70,70,0.35)';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(150, 188);
    c.quadraticCurveTo(210, 196, SCENE_W, 216);
    c.moveTo(150, 194);
    c.quadraticCurveTo(200, 206, 250, 236);
    c.stroke();
    flash(c, hit ? 128 : 24, hit ? 136 : 146, 22);
  },
  town(c, r, night) {
    sky(c, night ? '#1d1f1f' : '#9b9d99', night ? '#55584f' : '#dcdcd5');
    hills(c, 150, 3, night ? '#34362f' : '#92948e');
    for (const [x, w, h] of HOUSES) ruin(c, x, 178, w, h, night ? '#22231f' : '#6b6c68', night ? '#4b4a3c' : '#2f302e');
    hills(c, 180, 3, night ? '#3a3b35' : '#7b7c75');
    c.fillStyle = night ? '#2b2c27' : '#4b4c48';
    for (let i = 0; i < 120; i++) c.fillRect(r() * SCENE_W, 178 + r() * 24, 2 + r() * 7, 1.5 + r() * 4);
    smoke(c, r, { x: 220, y: 120, dx: -60, dy: -110, n: 60, r0: 10, r1: 34, dark: 70 });
    tank(c, 134, 186, 1.1, !night);
    flash(c, night ? 236 : 34, 160, night ? 30 : 24);
    if (night) {
      flash(c, 196, 52, 30);
      streaks(c, [[0, 120, 60, 128], [84, 132, 120, 137], [SCENE_W, 96, 206, 108]]);
    }
  },
  desert(c, r, hit) {
    sky(c, '#b4b5ae', '#f0f0e8');
    flash(c, 48, 48, 34);
    hills(c, 158, 9, '#c9c9bf', 14);
    hills(c, 178, 8, '#aeaea3', 14);
    hills(c, 204, 7, '#c4c4b9', 12);
    c.strokeStyle = 'rgba(90,90,80,0.3)';
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 0; i < 16; i++) {
      c.moveTo(0, 206 + i * 5);
      c.bezierCurveTo(80, 198 + i * 5, 160, 216 + i * 5, SCENE_W, 204 + i * 5);
    }
    c.stroke();
    if (hit) smoke(c, r, { x: 130, y: 146, dx: -50, dy: -140, n: 110, r0: 9, r1: 42, dark: 30, alpha: 0.24 });
    else smoke(c, r, { x: 30, y: 196, dx: 72, dy: -6, n: 50, r0: 6, r1: 24, dark: 200, alpha: 0.24 });
    tank(c, 134, 184, 1.1, false);
    if (hit) flash(c, 128, 148, 24);
  },
  jet(c, r, hit) {
    sky(c, '#6f726f', '#cfd0ca');
    smoke(c, r, { x: 0, y: 70, dx: 254, dy: -20, n: 50, r0: 24, r1: 46, dark: 215, alpha: 0.25 });
    smoke(c, r, { x: 20, y: 215, dx: 234, dy: 10, n: 60, r0: 26, r1: 50, dark: 205, alpha: 0.22 });
    hills(c, 250, 6, '#8b8c85');
    if (hit) smoke(c, r, { x: 150, y: 142, dx: 110, dy: -46, n: 75, r0: 5, r1: 26, dark: 30, alpha: 0.26 });
    jet(c, 126, 145, 0.95, hit ? -0.3 : 0.24);
    if (hit) flash(c, 152, 138, 15);
    else {
      smoke(c, r, { x: 60, y: SCENE_H, dx: 40, dy: -96, n: 50, r0: 9, r1: 3, dark: 215, alpha: 0.4 });
      flash(c, 101, 182, 7);
    }
  },
  ship(c, r) {
    sky(c, '#8b8e8b', '#dcddd6');
    smoke(c, r, { x: 0, y: 60, dx: 254, dy: 10, n: 44, r0: 20, r1: 42, dark: 200 });
    c.fillStyle = '#777a77';
    c.fillRect(0, 158, SCENE_W, 122);
    for (let i = 0; i < 420; i++) {
      c.fillStyle = r() > 0.5 ? 'rgba(225,226,220,0.35)' : 'rgba(40,42,42,0.35)';
      const y = 160 + r() * 118;
      c.fillRect(r() * SCENE_W, y, 3 + r() * (y - 150) * 0.22, 1 + r());
    }
    smoke(c, r, { x: 120, y: 112, dx: -80, dy: -70, n: 60, r0: 5, r1: 28, dark: 40, alpha: 0.24 });
    const g = metal(c, '#80827e', '#222', 100, 170);
    shape(c, [[22, 146], [226, 140], [208, 168], [38, 168]], g);
    c.fillStyle = g;
    for (const box of [[88, 126, 66, 18], [122, 106, 24, 22], [130, 84, 3, 24], [120, 92, 23, 1.5]]) c.fillRect(...box);
    c.fillStyle = '#2f302f';
    for (const box of [[94, 112, 12, 16], [110, 115, 9, 12], [48, 134, 16, 9], [62, 134, 16, 9], [164, 134, 16, 9], [182, 134, 16, 9], [28, 137, 22, 2], [196, 137, 22, 2]]) c.fillRect(...box);
    c.fillStyle = 'rgba(240,240,235,0.8)';
    c.beginPath();
    c.ellipse(125, 169, 102, 4, 0, 0, 7);
    c.fill();
  },
};

const made = new Map();

/** The finished picture (sepia, with the gunsight and film grain) as a canvas, twice its size. */
export function scenePicture(kind, seed = 0) {
  const name = Object.hasOwn(SCENES, kind) ? kind : 'field';
  const variant = Math.abs(Math.trunc(Number(seed) || 0)) % 4;
  const key = `${name}/${variant}`;
  if (made.has(key)) return made.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = SCENE_W * 2;
  canvas.height = SCENE_H * 2;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.scale(2, 2);
  const r = rng(variant * 101 + name.length);
  SCENES[name](c, r, variant % 2 === 0);
  sight(c);
  c.setTransform(1, 0, 0, 1, 0, 0);
  const g = c.createRadialGradient(canvas.width / 2, canvas.height / 2, canvas.height * 0.3, canvas.width / 2, canvas.height / 2, canvas.height * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.6)');
  c.fillStyle = g;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const image = c.getImageData(0, 0, canvas.width, canvas.height);
  const p = image.data;
  for (let i = 0; i < p.length; i += 4) {
    const grain = (r() + r() - 1) * 44;
    p[i] = p[i] * 1.03 + grain + 5;
    p[i + 1] += grain + 1;
    p[i + 2] = p[i + 2] * 0.93 + grain - 3;
  }
  c.putImageData(image, 0, 0);
  made.set(key, canvas);
  return canvas;
}
