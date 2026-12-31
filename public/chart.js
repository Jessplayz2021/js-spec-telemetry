// JS SPEC // TELEMETRY - the page's charts, drawn as SVG with createElementNS and textContent (never
// markup from strings). Nothing runs at import time, so the pure helpers at the top are tested in
// Node (tests/app.test.mjs).
//
// The rules they follow (the dataviz method): one y-axis per chart, never two scales on one plot;
// thin marks (2px lines, 8px end dots with a 2px surface ring, 8px meter bars); hairline solid
// grid; the end value labelled, not every point; a crosshair that snaps to the nearest battle with
// one tooltip listing every series, the same by keyboard as by pointer; every value also in a
// table on the page. Series colours are categorical slots 1-3 (validated together against the
// panel surface in dark mode, all pairs) and live in app.css as --series-1..3; text never wears them.

const SVG = 'http://www.w3.org/2000/svg';

// ---------- pure helpers (tested in Node) ----------

/**
 * Clean y-axis ticks from 0 to a round top at or above `max`: steps of 1, 2, 2.5 or 5 times a power
 * of ten, about `count` of them. Counts (kills, deaths) never get a fractional step.
 */
export function niceTicks(max, count = 4, { integer = true } = {}) {
  const top = Number.isFinite(max) && max > 0 ? max : 1;
  const raw = top / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  if (integer) step = Math.max(1, Math.ceil(step));
  const ticks = [];
  for (let v = 0; v < top + step * 0.999; v += step) ticks.push(Math.round(v * 1000) / 1000);
  if (ticks.length < 2) ticks.push(step);
  return ticks;
}

/** Axis numbers: in full under 10,000 (1,240), compact above (12K, 1.5M). */
export function compact(n) {
  if (!Number.isFinite(n)) return '';
  const a = Math.abs(n);
  if (a < 10_000) return n.toLocaleString('en-GB', { maximumFractionDigits: 1 });
  if (a < 1_000_000) return `${Math.round(n / 100) / 10}K`.replace('.0K', 'K');
  return `${Math.round(n / 100_000) / 10}M`.replace('.0M', 'M');
}

/** The x position of point `i` of `n` across a plot `width` wide starting at `left`. One point sits in the middle. */
export function xFor(i, n, left, width) {
  if (n <= 1) return left + width / 2;
  return left + (i / (n - 1)) * width;
}

/** The index of the point nearest to x (the crosshair snaps to it). */
export function nearestIndex(x, n, left, width) {
  if (n <= 1) return 0;
  const i = Math.round(((x - left) / width) * (n - 1));
  return Math.min(n - 1, Math.max(0, i));
}

/** The y-scale top for each series: series sharing a `group` share one top (small multiples on one scale). */
export function scaleTops(points, series) {
  const tops = new Map();
  for (const s of series) {
    const key = s.group ?? s.key;
    const m = Math.max(0, ...points.map((p) => Number(p[s.key]) || 0));
    tops.set(key, Math.max(tops.get(key) ?? 0, m));
  }
  return Object.fromEntries(series.map((s) => {
    const ticks = niceTicks(tops.get(s.group ?? s.key), s.ticks ?? 3, { integer: s.integer !== false });
    return [s.key, ticks];
  }));
}

/**
 * Which x-axis labels to print: only where the label changes (the first battle of each day, say),
 * and never closer than `minGap` px to the previous one. `labels` and `xs` are per point.
 */
export function xLabelIndices(labels, xs, minGap = 70) {
  const out = [];
  let lastX = -Infinity;
  for (let i = 0; i < labels.length; i++) {
    if (i > 0 && labels[i] === labels[i - 1]) continue;
    if (xs[i] - lastX < minGap) continue;
    out.push(i);
    lastX = xs[i];
  }
  return out;
}

// ---------- DOM ----------

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

function htmlEl(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A length of film as a meter bar for a table row: `value` of `max`, in series slot `slot`. */
export function meterBar(value, max, slot = 1) {
  const svg = svgEl('svg', { class: 'meter', 'aria-hidden': 'true', focusable: 'false', height: 22 });
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  if (pct > 0) {
    const width = `${Math.max(pct, 2).toFixed(2)}%`;
    svg.append(svgEl('rect', { class: `meter-fill s${slot}`, x: 0, y: 0, width, height: 22 }));
    svg.append(svgEl('line', { class: 'meter-frames', x1: 3, x2: width, y1: 11, y2: 11 }));
  }
  return svg;
}

/**
 * Small multiples sharing one x (battles, oldest to newest): one line chart per series, stacked,
 * each with its own single y-axis, and one crosshair and tooltip across all of them.
 *
 * opts: {
 *   points: [{ ... }],                          // chronological
 *   series: [{ key, label, slot, group?, integer?, format? }],
 *   xLabel(point) -> string,                    // x-axis tick text (printed where it changes)
 *   tipTitle(point) -> string,                  // tooltip heading
 *   describe(point) -> string,                  // what a screen reader hears for that point
 *   onPick(point),                              // Enter or click
 *   tooltip: HTMLElement,                       // the page's one tooltip box
 *   label: string,                              // the chart's accessible name
 * }
 * Returns { update(points, opts?), destroy() }. Redraws itself when its width changes.
 */
export function smallMultiples(container, opts) {
  const { series, tooltip } = opts;
  let points = opts.points;
  let active = -1;
  let geometry = null;
  let lastWidth = 0;

  const wrap = htmlEl('div', 'multiples');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-roledescription', 'chart');
  const help = htmlEl('p', 'visually-hidden');
  help.id = `${container.id || 'chart'}-help`;
  wrap.setAttribute('aria-describedby', help.id);
  const live = htmlEl('p', 'visually-hidden');
  live.setAttribute('aria-live', 'polite');
  container.replaceChildren(wrap, help, live);

  const fmt = (s, v) => (s.format ? s.format(v) : compact(v));

  function draw() {
    const width = Math.floor(wrap.clientWidth);
    if (!width) return;
    lastWidth = width;
    wrap.setAttribute('aria-label', opts.label);
    help.textContent = `${points.length} battles. Use the left and right arrow keys to move between battles, Enter to open one.`;
    wrap.replaceChildren();
    const L = 44;
    const R = 40;
    const plotW = Math.max(40, width - L - R);
    const tops = scaleTops(points, series);
    const facets = [];
    series.forEach((s, si) => {
      const last = si === series.length - 1;
      const plotH = s.height ?? 76;
      const T = 8;
      const axisH = last ? 24 : 4;
      const H = T + plotH + axisH;
      const facet = htmlEl('div', 'facet');
      const head = htmlEl('p', 'facet-head');
      const key = svgEl('svg', { class: 'line-key', 'aria-hidden': 'true', width: 16, height: 8 });
      key.append(svgEl('line', { class: `line s${s.slot}`, x1: 1, y1: 4, x2: 15, y2: 4 }));
      head.append(key, htmlEl('span', '', s.label));
      if (s.note) head.append(htmlEl('span', 'facet-note', s.note));
      const svg = svgEl('svg', { class: 'plot', width, height: H, 'aria-hidden': 'true', focusable: 'false' });
      const ticks = tops[s.key];
      const top = ticks.at(-1);
      const y = (v) => T + plotH - (Math.max(0, v) / top) * plotH;
      for (const t of ticks) {
        svg.append(svgEl('line', { class: t === 0 ? 'axis' : 'grid', x1: L, x2: L + plotW, y1: y(t) + 0.5, y2: y(t) + 0.5 }));
        svg.append(svgEl('text', { class: 'tick', x: L - 8, y: y(t) + 4, 'text-anchor': 'end' }, compact(t)));
      }
      const xs = points.map((_, i) => xFor(i, points.length, L, plotW));
      if (points.length > 1) {
        const d = points.map((p, i) => `${i ? 'L' : 'M'}${xs[i].toFixed(1)},${y(Number(p[s.key]) || 0).toFixed(1)}`).join('');
        svg.append(svgEl('path', { class: `line s${s.slot}`, d }));
      }
      // The latest battle: an end dot and its value, the one direct label.
      if (points.length) {
        const lp = points.at(-1);
        const lx = xs.at(-1);
        const ly = y(Number(lp[s.key]) || 0);
        svg.append(svgEl('circle', { class: `dot s${s.slot}`, cx: lx, cy: ly, r: 4 }));
        svg.append(svgEl('text', { class: 'end-label', x: Math.min(lx + 8, width - 2), y: ly + 4, 'text-anchor': lx + 8 + 30 > width ? 'end' : 'start' }, fmt(s, lp[s.key])));
      }
      if (last) {
        const labels = points.map((p) => opts.xLabel(p));
        for (const i of xLabelIndices(labels, xs)) {
          const anchor = points.length === 1 ? 'middle' : xs[i] < L + 30 ? 'start' : xs[i] > L + plotW - 30 ? 'end' : 'middle';
          svg.append(svgEl('text', { class: 'tick', x: xs[i], y: T + plotH + 18, 'text-anchor': anchor }, labels[i]));
        }
      }
      const cross = svgEl('line', { class: 'crosshair', x1: 0, x2: 0, y1: T, y2: T + plotH, visibility: 'hidden' });
      const hover = svgEl('circle', { class: `dot s${s.slot}`, cx: 0, cy: 0, r: 4, visibility: 'hidden' });
      svg.append(cross, hover);
      facet.append(head, svg);
      wrap.append(facet);
      facets.push({ s, svg, cross, hover, y });
    });
    geometry = { L, plotW, facets, xs: points.map((_, i) => xFor(i, points.length, L, plotW)) };
    if (active >= 0) show(active, false);
  }

  function hideTip() {
    tooltip.hidden = true;
    if (!geometry) return;
    for (const f of geometry.facets) {
      f.cross.setAttribute('visibility', 'hidden');
      f.hover.setAttribute('visibility', 'hidden');
    }
  }

  function show(i, announce) {
    if (!geometry || !points.length) return;
    active = i;
    const p = points[i];
    const x = geometry.xs[i];
    for (const f of geometry.facets) {
      f.cross.setAttribute('x1', x);
      f.cross.setAttribute('x2', x);
      f.cross.setAttribute('visibility', 'visible');
      f.hover.setAttribute('cx', x);
      f.hover.setAttribute('cy', f.y(Number(p[f.s.key]) || 0));
      f.hover.setAttribute('visibility', 'visible');
    }
    // The tooltip: values lead, names follow, each keyed by a short line in its series colour.
    const title = htmlEl('p', 'tip-title', opts.tipTitle(p));
    const rows = htmlEl('ul', 'tip-rows');
    for (const s of series) {
      const li = htmlEl('li');
      const key = svgEl('svg', { class: 'line-key', 'aria-hidden': 'true', width: 12, height: 8 });
      key.append(svgEl('line', { class: `line s${s.slot}`, x1: 1, y1: 4, x2: 11, y2: 4 }));
      li.append(key, htmlEl('strong', '', fmt(s, p[s.key])), htmlEl('span', '', s.tipLabel ?? s.label));
      rows.append(li);
    }
    tooltip.replaceChildren(title, rows, htmlEl('p', 'tip-hint', 'Click or press Enter to open'));
    tooltip.hidden = false;
    const box = geometry.facets[0].svg.getBoundingClientRect();
    const tw = tooltip.offsetWidth;
    const vw = document.documentElement.clientWidth;
    let left = box.left + x + 14;
    if (left + tw > vw - 8) left = box.left + x - tw - 14;
    left = Math.max(8, left);
    tooltip.style.setProperty('left', `${Math.round(left)}px`);
    tooltip.style.setProperty('top', `${Math.round(box.top + 4)}px`);
    if (announce) live.textContent = opts.describe(p);
  }

  const indexAt = (clientX) => {
    const box = geometry.facets[0].svg.getBoundingClientRect();
    return nearestIndex(clientX - box.left, points.length, geometry.L, geometry.plotW);
  };
  wrap.addEventListener('pointermove', (e) => {
    if (!geometry || !points.length) return;
    show(indexAt(e.clientX), false);
  });
  wrap.addEventListener('pointerleave', () => {
    if (document.activeElement !== wrap) {
      active = -1;
      hideTip();
    }
  });
  wrap.addEventListener('click', (e) => {
    if (!geometry || !points.length) return;
    opts.onPick(points[indexAt(e.clientX)]);
  });
  wrap.addEventListener('focus', () => {
    if (points.length) show(active >= 0 ? active : points.length - 1, true);
  });
  wrap.addEventListener('blur', () => {
    active = -1;
    hideTip();
  });
  wrap.addEventListener('keydown', (e) => {
    if (!points.length) return;
    const at = active >= 0 ? active : points.length - 1;
    const step = e.shiftKey ? 10 : 1;
    let next = null;
    if (e.key === 'ArrowLeft') next = Math.max(0, at - step);
    else if (e.key === 'ArrowRight') next = Math.min(points.length - 1, at + step);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = points.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      opts.onPick(points[at]);
      return;
    } else if (e.key === 'Escape') {
      hideTip();
      return;
    }
    if (next !== null) {
      e.preventDefault();
      show(next, true);
    }
  });
  // The page scrolls under a fixed tooltip: hide it rather than leave it floating.
  const onScroll = () => { if (!tooltip.hidden) hideTip(); };
  window.addEventListener('scroll', onScroll, { passive: true });

  const resize = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { if (Math.floor(wrap.clientWidth) !== lastWidth) draw(); })
    : null;
  resize?.observe(wrap);
  draw();

  return {
    update(next, patch) {
      // New options too (the x labels may switch between days and times), same series.
      if (patch) Object.assign(opts, { ...patch, series: opts.series });
      points = next;
      active = -1;
      hideTip();
      draw();
    },
    destroy() {
      resize?.disconnect();
      window.removeEventListener('scroll', onScroll);
      hideTip();
      container.replaceChildren();
    },
  };
}
