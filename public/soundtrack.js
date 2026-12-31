// JS SPEC // TELEMETRY - the score chart, drawn as the film's soundtrack: one burst per battle,
// oldest to newest, and the wider the burst the higher the score. Same rules as chart.js: SVG from
// createElementNS and textContent, one scale from zero, every value also in the page's table, and
// the arrow keys do whatever the pointer does.

import { xLabelIndices } from './chart.js';
import { rng } from './scenes.js';

const SVG = 'http://www.w3.org/2000/svg';
const TALL = 214; // the strip and its shadow
const MID = 124; // the soundtrack's centre line
const LOUD = 52; // half the height of the highest score's burst

/** Half-heights of the bursts, `steps` per battle: exactly the score's share at the middle of each. */
export function burstHeights(scores, steps) {
  const top = Math.max(1, ...scores.map((s) => Number(s) || 0));
  return scores.flatMap((score, i) => {
    const r = rng(i * 13 + 5);
    const share = Math.max(0, Number(score) || 0) / top;
    return Array.from({ length: steps }, (_, k) => {
      const t = (k + 0.5) / steps;
      const middle = Math.floor(steps / 2) === k;
      return share * Math.sin(Math.PI * t) ** 0.55 * (middle ? 1 : 0.62 + 0.38 * r());
    });
  });
}

/** How far the strip bows up or down at x. */
const bow = (x, width) => Math.sin((x / width) * Math.PI * 2.1 + 0.4) * 14 + Math.sin((x / width) * Math.PI * 5) * 3;

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * opts: { points, label, value(point), name(point), day(point), describe(point), tip(point) -> [title, [[strong, text]]], onPick(point), tooltip }
 * -> { update(points, opts?), destroy() }
 */
export function soundtrack(container, opts) {
  let points = opts.points;
  let active = -1;
  let drawn = 0;
  let cursor = null;

  const wrap = document.createElement('div');
  wrap.className = 'soundtrack';
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-roledescription', 'chart');
  const live = document.createElement('p');
  live.className = 'visually-hidden';
  live.setAttribute('aria-live', 'polite');
  container.replaceChildren(wrap, live);

  const middle = (i) => ((i + 0.5) / points.length) * drawn;

  function draw() {
    const width = Math.floor(wrap.clientWidth);
    if (!width) return;
    drawn = width;
    wrap.setAttribute('aria-label', `${opts.label}. Use the left and right arrow keys to move between battles, Enter to open one.`);
    const xs = Array.from({ length: 81 }, (_, i) => (width * i) / 80);
    const line = (off) => xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${(bow(x, width) + off).toFixed(1)}`).join('');
    const band = (top, low) => `${line(top)}${[...xs].reverse().map((x) => `L${x.toFixed(1)} ${(bow(x, width) + low).toFixed(1)}`).join('')}Z`;
    const roomy = points.length > 0 && width / points.length >= 78;
    const svg = svgEl('svg', { width, height: TALL + (roomy ? 68 : 30), 'aria-hidden': 'true', focusable: 'false' });
    const shine = svgEl('linearGradient', { id: 'track-shine' });
    for (const [offset, name] of [[0, 'deep'], [0.13, 'lit'], [0.24, 'film'], [0.52, 'film'], [0.64, 'lit'], [0.74, 'film'], [1, 'deep']]) shine.append(svgEl('stop', { offset, class: `shine-${name}` }));
    const defs = svgEl('defs');
    defs.append(shine);
    svg.append(defs, svgEl('path', { class: 'track-shadow', d: band(42, 206) }), svgEl('path', { class: 'track-film', d: band(30, 194) }), svgEl('path', { class: 'track-edge', d: line(31) }), svgEl('path', { class: 'track-edge', d: line(193) }));
    for (let x = 20; x < width - 8; x += 40) {
      const slope = (Math.atan((bow(x + 5, width) - bow(x - 5, width)) / 10) * 180) / Math.PI;
      const y = bow(x, width) + 48;
      svg.append(svgEl('rect', { class: 'track-hole', x: x - 10, y: (y - 7).toFixed(1), width: 20, height: 14, rx: 4, transform: `rotate(${slope.toFixed(1)} ${x} ${y.toFixed(1)})` }));
    }
    if (points.length) {
      const steps = Math.max(3, Math.min(27, Math.floor(width / points.length / 3) | 1));
      const heights = burstHeights(points.map(opts.value), steps);
      const at = heights.map((h, i) => [((i + 0.5) / heights.length) * width, h * LOUD + 0.8]);
      const upper = at.map(([x, h], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${(bow(x, width) + MID - h).toFixed(1)}`).join('');
      const lower = [...at].reverse().map(([x, h]) => `L${x.toFixed(1)} ${(bow(x, width) + MID + h).toFixed(1)}`).join('');
      cursor = svgEl('rect', { class: 'track-cursor', y: 0, width: Math.max(4, width / points.length), height: TALL - 4, visibility: 'hidden' });
      svg.append(cursor, svgEl('path', { class: 'track-sound', d: `${upper}${lower}Z` }));
      if (roomy) {
        points.forEach((p, i) => {
          for (const [y, cls, text] of [[TALL + 24, 'track-value', opts.format(opts.value(p))], [TALL + 44, 'track-name', opts.name(p)], [TALL + 62, 'track-name', opts.day(p)]]) svg.append(svgEl('text', { class: cls, x: middle(i), y, 'text-anchor': 'middle' }, text));
        });
      } else {
        const spots = points.map((_, i) => middle(i));
        const days = points.map(opts.day);
        for (const i of xLabelIndices(days, spots, 76)) {
          const anchor = spots[i] < 30 ? 'start' : spots[i] > width - 30 ? 'end' : 'middle';
          svg.append(svgEl('text', { class: 'track-name', x: spots[i], y: TALL + 18, 'text-anchor': anchor }, days[i]));
        }
      }
    }
    wrap.replaceChildren(svg);
    if (active >= 0) show(active, false);
  }

  function hide() {
    opts.tooltip.hidden = true;
    cursor?.setAttribute('visibility', 'hidden');
  }

  function show(i, say) {
    if (!points[i] || !cursor) return;
    active = i;
    cursor.setAttribute('x', middle(i) - Number(cursor.getAttribute('width')) / 2);
    cursor.setAttribute('visibility', 'visible');
    const p = points[i];
    const [title, rows] = opts.tip(p);
    const make = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
    const list = make('ul', 'tip-rows', '');
    for (const [strong, text] of rows) {
      const li = document.createElement('li');
      li.append(make('strong', '', strong), make('span', '', text));
      list.append(li);
    }
    opts.tooltip.replaceChildren(make('p', 'tip-title', title), list, make('p', 'tip-hint', 'Click or press Enter to open'));
    opts.tooltip.hidden = false;
    const box = wrap.getBoundingClientRect();
    const wide = opts.tooltip.offsetWidth;
    let left = box.left + middle(i) + 16;
    if (left + wide > document.documentElement.clientWidth - 8) left = box.left + middle(i) - wide - 16;
    opts.tooltip.style.setProperty('left', `${Math.round(Math.max(8, left))}px`);
    opts.tooltip.style.setProperty('top', `${Math.round(box.top + 8)}px`);
    if (say) live.textContent = opts.describe(p);
  }

  const under = (e) => Math.min(points.length - 1, Math.max(0, Math.floor(((e.clientX - wrap.getBoundingClientRect().left) / drawn) * points.length)));
  wrap.addEventListener('pointermove', (e) => { if (points.length) show(under(e), false); });
  wrap.addEventListener('pointerleave', () => {
    if (document.activeElement === wrap) return;
    active = -1;
    hide();
  });
  wrap.addEventListener('click', (e) => { if (points.length) opts.onPick(points[under(e)]); });
  wrap.addEventListener('focus', () => { if (points.length) show(active >= 0 ? active : points.length - 1, true); });
  wrap.addEventListener('blur', () => { active = -1; hide(); });
  wrap.addEventListener('keydown', (e) => {
    if (!points.length) return;
    const at = active >= 0 ? active : points.length - 1;
    const step = e.shiftKey ? 10 : 1;
    const to = { ArrowLeft: Math.max(0, at - step), ArrowRight: Math.min(points.length - 1, at + step), Home: 0, End: points.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      show(to, true);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      opts.onPick(points[at]);
    } else if (e.key === 'Escape') hide();
  });
  const onScroll = () => { if (!opts.tooltip.hidden) hide(); };
  window.addEventListener('scroll', onScroll, { passive: true });
  const resize = new ResizeObserver(() => { if (Math.floor(wrap.clientWidth) !== drawn) draw(); });
  resize.observe(wrap);
  draw();

  return {
    update(next, patch) {
      Object.assign(opts, patch);
      points = next;
      active = -1;
      hide();
      draw();
    },
    destroy() {
      resize.disconnect();
      window.removeEventListener('scroll', onScroll);
      hide();
      container.replaceChildren();
    },
  };
}
