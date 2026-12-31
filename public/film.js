// JS SPEC // TELEMETRY - the strip of gun camera film: one frame per battle, bent like real film.
//
// How it's drawn: the strip is painted flat on one canvas (frames, sprocket holes, scratches, the
// red pencil ring), shaded by how each part will face the light, then copied across in thin upright
// slices along a curve seen from above. The curve is one side view (x along the table, z off it),
// the same all the way across the film's width, which is how film bends.
//
// The canvas is decoration (aria-hidden). Every frame has a card under it with the same battle in
// words, and that card is the real link; clicking a frame is a shortcut to it.

import { scenePicture, rng, SCENE_W, SCENE_H } from './scenes.js';

const FRAME = 270; // one frame and its gap, in film units
const WIDE = 390; // the film's width
const HALF = WIDE / 2;
const STEP = 5; // the length of one slice
const TILT = (54 * Math.PI) / 180; // how far above the table the camera is
const FAR = 2300;
const ROLL_R = 104;
const ROLLED = 4; // frames of old film still on the roll
const SIN = Math.sin(TILT);
const COS = Math.cos(TILT);

/**
 * The film's side view, as points { s, x, z, a }: s along the film (0 is the first frame's edge),
 * x and z in film units, a the slope in radians. With `roll`, film comes off a roll on the left and
 * curls up on the right; without, it's a loose strip.
 */
export function filmCurve(frames, { roll = false, seed = 0 } = {}) {
  const lead = (roll ? 0.46 : 0.27) * FRAME;
  const out = [];
  let x = 0;
  let z = 0;
  if (!roll) {
    const r = rng(seed + 1);
    const height = 0.25 + r() * 0.08;
    const waves = 0.62 + r() * 0.36;
    const phase = r() * Math.PI * 2;
    for (let s = -lead; s <= frames * FRAME + lead; s += STEP) {
      const a = height * Math.sin((s / FRAME) * Math.PI * waves + phase) + 0.05 * Math.sin(s / 90);
      out.push({ s, x, z, a });
      x += Math.cos(a) * STEP;
      z += Math.sin(a) * STEP;
    }
    const low = Math.min(...out.map((p) => p.z));
    for (const p of out) p.z += 2 - low;
    return out;
  }
  // On the roll: around and inwards from where the strip leaves it.
  let radius = ROLL_R;
  let turn = 0;
  for (let s = -lead - STEP; s > -ROLLED * FRAME && radius > 42; s -= STEP) {
    turn += STEP / radius;
    radius -= (STEP / radius) * 0.75;
    out.unshift({ s, x: -Math.sin(turn) * radius, z: ROLL_R - Math.cos(turn) * radius, a: -turn });
  }
  let curl = null;
  for (let s = -lead; s < (frames + 1.9) * FRAME; s += STEP) {
    const u = s / FRAME;
    let a = 0;
    if (u >= 0 && u < frames + 0.02) a = 0.035 + (0.4 + 0.1 * Math.sin(u * 1.9 + 0.6)) * Math.sin(u * Math.PI) * Math.min(1, u * 2.2);
    if (u >= frames + 0.02) {
      const past = u - frames - 0.02;
      curl = (curl ?? out.at(-1).a) + (Math.min(1, past * 7) * STEP) / (70 - past * 15);
      a = curl;
      if (a > 5.4) break;
    }
    out.push({ s, x, z: z + 1, a });
    x += Math.cos(a) * STEP;
    z += Math.sin(a) * STEP;
  }
  return out;
}

/** Where a point on the table's scene lands on screen, before scaling. -> [x, y] */
function project(x, y, z, turn) {
  const px = x * Math.cos(turn) - y * Math.sin(turn);
  const py = x * Math.sin(turn) + y * Math.cos(turn);
  const f = FAR / (FAR - (py * COS + z * SIN));
  return [px * f, (py * SIN - z * COS) * f];
}

/** The curve fitted to a width: scale, height, a point -> screen function and each frame's middle. */
export function filmLayout(frames, width, { roll = false, seed = 0 } = {}) {
  const curve = filmCurve(frames, { roll, seed });
  const middle = curve.at(-1).x / 2;
  const turn = roll ? -0.045 : 0.012 * Math.sin(seed);
  const raw = (p, y) => project(p.x - middle, y, p.z, turn);
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of curve) {
    for (const y of [-HALF, HALF]) {
      const [sx, sy] = raw(p, y);
      x0 = Math.min(x0, sx);
      x1 = Math.max(x1, sx);
      y0 = Math.min(y0, sy);
      y1 = Math.max(y1, sy);
    }
    if (roll) continue; // its shadow may run off the page; a loose strip's needs room
    const [sx, sy] = project(p.x - middle + p.z * 0.8 + 36, HALF + p.z * 0.26 + 30, 0, turn);
    x1 = Math.max(x1, sx);
    y1 = Math.max(y1, sy);
  }
  const pad = 12;
  const scale = (width - pad * 2) / (x1 - x0);
  const at = (p, y) => {
    const [sx, sy] = raw(p, y);
    return [pad + (sx - x0) * scale, pad + (sy - y0) * scale];
  };
  const centres = Array.from({ length: frames }, (_, i) => {
    const s = (i + 0.5) * FRAME;
    const p = curve.reduce((best, q) => (Math.abs(q.s - s) < Math.abs(best.s - s) ? q : best));
    return at(p, HALF)[0];
  });
  return { curve, scale, at, centres, height: Math.ceil((y1 - y0) * scale + pad * 2 + (roll ? 60 : 0) * scale) };
}

/** The width a strip wants: big enough to see each frame, never stretched to fill the page. */
export function filmWidth(frames, room, roll) {
  const ends = roll ? 1.75 : 0.62;
  return Math.round(Math.min(Math.max(room, (frames + ends) * 205), (frames + ends) * 330));
}

// ---------- the flat strip ----------

function scratches(c, r, x) {
  c.strokeStyle = 'rgba(255,255,255,0.4)';
  for (let i = 0; i < 6; i++) {
    const at = x + r() * SCENE_W;
    c.lineWidth = 0.4 + r() * 0.7;
    c.beginPath();
    c.moveTo(at, 55);
    c.bezierCurveTo(at + 2, 140, at - 2, 250, at + r() * 3, 335);
    c.stroke();
  }
  c.strokeStyle = 'rgba(15,15,15,0.7)';
  c.lineWidth = 0.8;
  for (let i = 0; i < 6; i++) {
    const at = x + r() * 230;
    const y = 60 + r() * 250;
    c.beginPath();
    c.moveTo(at, y);
    c.quadraticCurveTo(at + r() * 15, y + r() * 15, at + r() * 17 - 5, y + r() * 20);
    c.stroke();
  }
}

/** A ring in red pencil around the frame whose left edge is x. */
function pencilRing(c, x) {
  c.strokeStyle = '#e8301c';
  c.lineCap = 'round';
  for (let pass = 0; pass < 3; pass++) {
    c.lineWidth = 5.5 - pass * 1.5;
    c.globalAlpha = 0.9 - pass * 0.15;
    c.beginPath();
    for (let a = -2.5; a < 4.3; a += 0.06) {
      const wobble = 1 + 0.035 * a + 0.012 * Math.sin(a * 5 + pass);
      c.lineTo(x + 135 + Math.cos(a) * 105 * wobble, 196 + Math.sin(a) * 112 * wobble);
    }
    c.stroke();
  }
  c.globalAlpha = 1;
}

/** How lit a part of the film is: { dark: 0..1 to take off, shine: 0..1 to add }. */
function light(a) {
  let nx = -Math.sin(a);
  let nz = Math.cos(a);
  const back = nz < 0;
  if (back) [nx, nz] = [-nx, -nz];
  const facing = Math.max(0, nx * -0.42 + nz * 0.86);
  const glint = Math.max(0, nx * -0.4 + nz * 0.9) ** 260;
  return { dark: 1 - Math.min(1, back ? 0.34 + 0.32 * facing : 0.42 + 0.72 * facing), shine: glint * 0.15 };
}

function flatStrip(frames, curve, scale, seed) {
  const first = curve[0].s;
  const length = curve.at(-1).s - first + STEP;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(length * scale);
  canvas.height = Math.ceil(WIDE * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  c.translate(-first, 0);
  c.fillStyle = '#1b1814';
  c.fillRect(first, 0, length, WIDE);
  const old = ['town', 'field', 'jet', 'snow'];
  const from = Math.floor(first / FRAME);
  const to = Math.ceil((first + length) / FRAME);
  const loose = first > -FRAME; // a loose strip has blank ends, a roll has more film
  for (let i = from; i < to; i++) {
    const frame = frames[i];
    if (!frame && loose) continue;
    const x = i * FRAME + 8;
    const r = rng(seed * 31 + i + 7);
    c.save();
    c.beginPath();
    c.roundRect(x, 55, SCENE_W, SCENE_H, 9);
    c.clip();
    c.drawImage(scenePicture(frame?.scene ?? old[Math.abs(i) % 4], frame?.seed ?? i + 8), x, 55, SCENE_W, SCENE_H);
    scratches(c, r, x);
    c.restore();
    c.fillStyle = '#e0a23c';
    c.font = '700 13px Karla, sans-serif';
    if (frame?.edge) c.fillText(frame.edge, x + 8, 49);
    c.fillText('\u25b8 SAFETY FILM', x + 100, 349);
    if (frame?.marked) pencilRing(c, i * FRAME);
  }
  // Shade it by how each part will lie, then punch the holes so the table shows through them.
  for (const p of curve) {
    const { dark, shine } = light(p.a);
    c.fillStyle = `rgba(0,0,0,${dark.toFixed(3)})`;
    c.fillRect(p.s, 0, STEP, WIDE);
    if (shine > 0.004) {
      c.fillStyle = `rgba(255,250,235,${shine.toFixed(3)})`;
      c.fillRect(p.s, 0, STEP, WIDE);
    }
  }
  // A loose strip lies on its own shadow, so its holes are painted as lit table instead.
  c.fillStyle = '#bfc0ba';
  if (!loose) c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  for (let k = Math.floor((first / FRAME) * 8); k < ((first + length) / FRAME) * 8; k++) {
    const x = (k * FRAME) / 8 + 9;
    if (loose && (x < 0 || x > frames.length * FRAME - 10)) continue;
    c.roundRect(x, 12, 17, 24, 4.5);
    c.roundRect(x, WIDE - 36, 17, 24, 4.5);
  }
  c.fill();
  return { canvas, first };
}

// ---------- the scene ----------

function shadows(c, layout) {
  const { curve, at, scale } = layout;
  for (const [blur, alpha, right, near] of [[20, 0.42, 0.8, 0.26], [6, 0.34, 0.36, 0.1]]) {
    c.save();
    c.filter = `blur(${(blur * scale).toFixed(1)}px)`;
    c.globalAlpha = alpha;
    c.fillStyle = '#1c1a16';
    c.beginPath();
    const down = (p, y) => at({ x: p.x + p.z * right, z: 0 }, y + p.z * near);
    curve.forEach((p, i) => {
      if (!i) return;
      const q = curve[i - 1];
      [down(q, -HALF), down(p, -HALF), down(p, HALF), down(q, HALF)].forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
    });
    c.fill('nonzero');
    c.restore();
  }
}

/** The wound end of the roll, facing you. */
function rollEnd(c, layout, seed) {
  const r = rng(seed + 3);
  const { at, scale } = layout;
  const ring = (size) => {
    c.beginPath();
    for (let a = 0; a < 6.3; a += 0.05) {
      const [x, y] = at({ x: Math.cos(a) * size, z: ROLL_R + Math.sin(a) * size }, HALF);
      if (a) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    c.closePath();
  };
  const fill = (size, colour) => { ring(size); c.fillStyle = colour; c.fill(); };
  fill(ROLL_R, '#14120f');
  for (let size = 46; size < ROLL_R; size += 1.9) {
    const k = 70 + Math.round(r() * 90);
    ring(size);
    c.lineWidth = (0.7 + r() * 0.7) * scale;
    c.strokeStyle = `rgba(${k + 14},${k + 4},${k - 12},0.85)`;
    c.stroke();
  }
  const [mx, my] = at({ x: 0, z: ROLL_R }, HALF);
  const sheen = c.createConicGradient(-0.9, mx, my);
  for (const [stop, a] of [[0, 0], [0.1, 0.4], [0.2, 0], [0.5, 0], [0.6, 0.28], [0.7, 0], [1, 0]]) sheen.addColorStop(stop, `rgba(255,250,235,${a})`);
  fill(ROLL_R, sheen);
  fill(43, '#e9e3cf');
  fill(33, '#cfc8b0');
  fill(17, '#4a463b');
}

function paint(canvas, frames, layout, { width, ratio, roll, seed }) {
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(layout.height * ratio);
  const c = canvas.getContext('2d');
  c.scale(ratio, ratio);
  shadows(c, layout);
  const { curve, at, scale } = layout;
  const detail = scale * ratio;
  const strip = flatStrip(frames, curve, detail, seed);
  const slices = [];
  for (let i = 0; i < curve.length - 1; i++) slices.push([curve[i], curve[i + 1]]);
  slices.sort((a, b) => a[0].z - b[0].z); // lowest first: whatever is higher covers it
  c.imageSmoothingQuality = 'high';
  for (const [p, q] of slices) {
    const [px, py] = at(p, -HALF);
    const [qx, qy] = at(q, -HALF);
    const [bx, by] = at(p, HALF);
    const from = Math.max(0, Math.floor((p.s - strip.first) * detail));
    const wide = Math.min(strip.canvas.width - from, Math.ceil(STEP * detail) + 1); // a pixel over, so no seams
    if (wide < 1) continue;
    const across = STEP * detail;
    const tall = strip.canvas.height;
    c.save();
    c.transform((qx - px) / across, (qy - py) / across, (bx - px) / tall, (by - py) / tall, px, py);
    c.drawImage(strip.canvas, from, 0, wide, tall, 0, 0, wide, tall);
    c.restore();
  }
  if (roll) rollEnd(c, layout, seed);
  // The film's cut edge catches the light.
  c.strokeStyle = 'rgba(214,196,160,0.75)';
  c.lineWidth = 1.3 * scale;
  c.beginPath();
  curve.filter((p) => p.s >= -FRAME / 2 && p.s < (frames.length + 0.3) * FRAME).forEach((p, i) => {
    const [x, y] = at(p, HALF);
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.stroke();
}

/**
 * A strip of film in `box`, with `cards` (one element per frame) lined up under it.
 * frames: [{ scene, seed, edge, marked }]; onPick(index) for a click on a frame.
 * `show` is the frame to start at when the strip is wider than its box.
 * It's only painted when it's about to be seen, and again when its width changes.
 * -> { destroy() }
 */
export function filmStrip(box, { frames, cards, roll = false, seed = 0, show = 0, onPick }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'film-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const row = document.createElement('div');
  row.className = 'film-cards';
  row.append(...cards);
  const reel = document.createElement('div');
  reel.className = 'film-reel';
  reel.append(canvas, row);
  box.replaceChildren(reel);

  let layout = null;
  let width = 0;
  let near = false;
  let painted = 0;
  let gone = false;

  const paintNow = () => {
    if (gone || !near || !layout || painted === width) return;
    painted = width;
    paint(canvas, frames, layout, { width, ratio: Math.min(2, Math.max(1, window.devicePixelRatio || 1)), roll, seed });
  };
  const fit = () => {
    const room = box.clientWidth;
    if (!room) return;
    const next = filmWidth(frames.length, room, roll);
    const first = !width;
    if (next === width) return;
    width = next;
    layout = filmLayout(frames.length, width, { roll, seed });
    reel.style.setProperty('width', `${width}px`);
    canvas.style.setProperty('height', `${layout.height}px`);
    const gap = frames.length > 1 ? layout.centres[1] - layout.centres[0] : FRAME * layout.scale;
    row.style.setProperty('--first', `${Math.max(0, Math.round(layout.centres[0] - gap / 2))}px`);
    row.style.setProperty('--last', `${Math.max(0, Math.round(width - layout.centres.at(-1) - gap / 2))}px`);
    row.style.setProperty('--frames', String(frames.length));
    if (first && width > room) box.scrollLeft = layout.centres[show] - room / 2;
    paintNow();
  };

  canvas.addEventListener('click', (e) => {
    if (!layout) return;
    const x = e.clientX - canvas.getBoundingClientRect().left;
    const gap = layout.scale * FRAME * 0.55;
    const i = layout.centres.findIndex((m) => Math.abs(m - x) < gap);
    if (i >= 0) onPick?.(i);
  });
  const seen = new IntersectionObserver((entries) => {
    near = entries.at(-1).isIntersecting;
    paintNow();
  }, { rootMargin: '500px' });
  const size = new ResizeObserver(fit);
  seen.observe(canvas);
  size.observe(box);
  fit();
  // The edge lettering needs its font; paint again if it arrives after the first go.
  document.fonts?.load('700 13px Karla').then((got) => {
    if (got.length && !gone) { painted = 0; paintNow(); }
  }).catch(() => {});

  return {
    destroy() {
      gone = true;
      seen.disconnect();
      size.disconnect();
      canvas.width = 0;
      box.replaceChildren();
    },
  };
}
