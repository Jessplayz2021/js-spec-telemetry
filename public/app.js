// JS SPEC // TELEMETRY - the page. It only talks to the HTTP API in docs/api.md and builds
// everything it shows with createElement and textContent (never markup from strings), so a map,
// file or player name can't become markup.
//
// Views, by hash: #/overview, #/battles, #/battle/<id>, #/vehicles, #/status.
// Honesty rules (docs/api.md, "Ground rules for every number"): only what the replay records; the
// result is always "as the replay records it" and a missing one is "not recorded", never a loss;
// no per-vehicle kills (the vehicles table counts battles a vehicle was in your line-up); no
// accuracy or anything else the replay doesn't hold.
//
// The pure helpers at the top are exported for tests/app.test.mjs; main() only runs in a browser.

import { smallMultiples, meterBar } from './chart.js';

export const RANGES = Object.freeze([
  { id: 'session', label: 'Last session' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: 'all', label: 'All' },
]);
export const VIEWS = Object.freeze(['overview', 'battles', 'battle', 'vehicles', 'status']);
export const PAGE_SIZE = 50;
const TZ = 'Europe/London';
const DASH = '–';

// ---------- pure helpers (tested in Node) ----------

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

/** A whole number with thousands separators; null -> "–". */
export function fmtInt(n) {
  return isNum(n) ? Math.round(n).toLocaleString('en-GB') : DASH;
}

/** A number to `d` decimal places (1.4); null -> "–". */
export function fmtDec(n, d = 1) {
  return isNum(n) ? n.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }) : DASH;
}

/** A battle's length: "14m 05s", "1h 02m"; null -> "–". */
export function fmtDuration(sec) {
  if (!isNum(sec) || sec < 0) return DASH;
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

/** Time played in total: "5h 12m", "48m", "0m". */
export function fmtTotalTime(sec) {
  if (!isNum(sec) || sec < 0) return DASH;
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

const fmtCache = new Map();
function londonFormat(options) {
  const key = JSON.stringify(options);
  if (!fmtCache.has(key)) fmtCache.set(key, new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...options }));
  return fmtCache.get(key);
}
const parts = (sec, options) => Object.fromEntries(londonFormat(options).formatToParts(new Date(sec * 1000)).map((p) => [p.type, p.value]));

/** "Sun 14 Dec, 21:40" in UK time; null -> "–". */
export function fmtWhen(sec) {
  if (!isNum(sec)) return DASH;
  const p = parts(sec, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute}`;
}

/** The pieces of fmtWhen, for cells that lay them out: { weekday: 'Sun', day: '14 Dec', time: '21:40' }. */
export function whenParts(sec) {
  if (!isNum(sec)) return { weekday: '', day: DASH, time: '' };
  const p = parts(sec, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return { weekday: p.weekday, day: `${p.day} ${p.month}`, time: `${p.hour}:${p.minute}` };
}

/** "14 Dec" (and the year when it isn't `thisYear`), in UK time. */
export function fmtDay(sec, thisYear = null) {
  if (!isNum(sec)) return DASH;
  const p = parts(sec, { day: 'numeric', month: 'short', year: 'numeric' });
  return thisYear !== null && Number(p.year) !== thisYear ? `${p.day} ${p.month} ${p.year}` : `${p.day} ${p.month}`;
}

/** "21:40" in UK time. */
export function fmtTime(sec) {
  if (!isNum(sec)) return DASH;
  const p = parts(sec, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${p.hour}:${p.minute}`;
}

/** A span of time: "14 Dec, 18:02 to 21:40" on one day, else "8 Dec to 14 Dec". */
export function fmtSpan(from, to) {
  if (!isNum(from)) return DASH;
  if (!isNum(to) || from === to) return `${fmtDay(from)}, ${fmtTime(from)}`;
  if (fmtDay(from) === fmtDay(to)) return `${fmtDay(from)}, ${fmtTime(from)} to ${fmtTime(to)}`;
  return `${fmtDay(from)} to ${fmtDay(to)}`;
}

/** A session's when, as two short lines for a narrow table: the day it started, then the times. */
export function sessionWhen(from, to) {
  if (!isNum(from)) return [DASH, ''];
  return [fmtDay(from), isNum(to) && to !== from ? `${fmtTime(from)} to ${fmtTime(to)}` : fmtTime(from)];
}

/** The replay's own result, in words. Its meaning isn't confirmed, so the page always says "as recorded". */
export function resultText(result) {
  if (result === 'success') return 'Win';
  if (result === 'fail') return 'Lost';
  return 'Not recorded';
}

/** "1 battle", "3 battles". */
export function plural(n, one, many = `${one}s`) {
  return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

/** A game type key tidied for reading ('medium_tank' -> 'Medium tank'); never guessed. null -> "–". */
export function tidyKey(key) {
  if (typeof key !== 'string' || !key.trim()) return DASH;
  const t = key.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return t[0].toUpperCase() + t.slice(1).toLowerCase();
}

/** Kills split: "Air 1 · Ground 3 · Naval 0". */
export function killsSplit(kills) {
  if (!kills) return DASH;
  return `Air ${fmtInt(kills.air)} · Ground ${fmtInt(kills.ground)} · Naval ${fmtInt(kills.naval)}`;
}

/** Which view a location hash asks for. Unknown hashes go to the overview. -> { view, id? } */
export function parseRoute(hash) {
  const path = String(hash ?? '').replace(/^#/, '').replace(/^\/+/, '');
  const [view, id] = path.split('/');
  if (view === 'battle' && /^\d{1,9}$/.test(id ?? '')) return { view: 'battle', id: Number(id) };
  if (['overview', 'battles', 'vehicles', 'status'].includes(view)) return { view };
  return { view: 'overview' };
}

/** The query string for /api/matches from the page's filters (empty ones left out). */
export function matchQuery({ q = '', mode = '', map = '', result = '', limit = PAGE_SIZE, offset = 0 } = {}) {
  const p = new URLSearchParams();
  const text = q.trim().slice(0, 100);
  if (text) p.set('q', text);
  if (mode) p.set('mode', mode);
  if (map) p.set('map', map);
  if (['success', 'fail', 'none'].includes(result)) p.set('result', result);
  p.set('limit', String(limit));
  p.set('offset', String(Math.max(0, offset)));
  return p.toString();
}

/** "1–50 of 140" for the pager; "0 battles" when there are none. */
export function pageInfo(total, limit, offset) {
  if (!total) return '0 battles';
  const first = Math.min(total, offset + 1);
  const last = Math.min(total, offset + limit);
  return `${fmtInt(first)}–${fmtInt(last)} of ${fmtInt(total)}`;
}

/** The file name from a Content-Disposition header, kept to safe characters; else `fallback`. */
export function filenameFrom(disposition, fallback) {
  const m = /filename="?([^";]+)"?/i.exec(String(disposition ?? ''));
  const name = m ? m[1].trim().replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '') : '';
  return name || fallback;
}

/** "Read 2 new, 99 unchanged, 1 still being written, 0 couldn't be read." */
export function rescanText({ imported = 0, unchanged = 0, pending = 0, skipped = 0 } = {}) {
  return `Read ${fmtInt(imported)} new, ${fmtInt(unchanged)} unchanged, ${fmtInt(pending)} still being written, ${fmtInt(skipped)} couldn't be read.`;
}

/** A record's value in words: `unit` says whether it's a time (seconds) or a count. */
export function recordValue(record) {
  return record?.unit === 'seconds' ? fmtDuration(record.value) : fmtInt(record?.value);
}

/** How many maps "By map" shows before "Show all". */
export const MAP_TOP = 12;

/** The "By map" rows to show: the top MAP_TOP (most played first, as the server sends them), or all. */
export function mapRows(items, all) {
  const list = Array.isArray(items) ? items : [];
  return all ? list : list.slice(0, MAP_TOP);
}

/** The "By map" button's words, or '' when every map already fits. */
export function mapMoreText(total, all) {
  if (!(total > MAP_TOP)) return '';
  return all ? `Show the top ${MAP_TOP}` : `Show all ${fmtInt(total)} maps`;
}

/** The line under the records heading, saying which battles records leave out. */
export function recordsSub(skipped) {
  const base = 'Across every battle, whatever the range. Pick a shorter range to see its best underneath.';
  if (!(skipped > 0)) return base;
  return `${base} Leaves out your ${skipped === 1 ? '64-player battle' : `${fmtInt(skipped)} 64-player battles`}, where scores run much higher than normal.`;
}

/** Under an all-time record when a shorter range is picked: that range's best, when it's smaller. */
export function inRangeText(record, label) {
  const w = record?.inRange;
  if (!w) return '';
  return `${label}: ${recordValue({ unit: record.unit, value: w.value })} · ${w.map} · ${fmtDay(w.startTime)}`;
}

/** The footer note under a battle: the parser version and anything it didn't understand. */
export function parserNote(parserVersion, unknownParts) {
  const read = `Read by parser ${parserVersion || 'version unknown'}.`;
  if (!(unknownParts > 0)) return read;
  return `${read} ${unknownParts === 1 ? '1 part of the file isn\'t decoded yet' : `${fmtInt(unknownParts)} parts of the file aren't decoded yet`}. That's normal: the parser leaves what it can't confirm alone instead of guessing, and nothing shown here depends on those parts.`;
}

/** A headline split for the family's style: everything but the last word, and the last word. */
export function splitHeadline(text) {
  const t = String(text ?? '').trim().replace(/[.!?\s]+$/, '');
  const at = t.lastIndexOf(' ');
  return at < 0 ? ['', t] : [t.slice(0, at + 1), t.slice(at + 1)];
}

/** A few words on a battle, from its kills and deaths only (nothing the replay doesn't record). */
export function quip(kills, deaths) {
  if (!isNum(kills) || !isNum(deaths)) return '';
  if (kills === 0 && deaths === 0) return 'Quiet one.';
  if (deaths === 0) return 'Untouched. Lovely.';
  if (kills === 0) return 'Tough one. Next.';
  if (kills >= 3 && kills >= deaths * 2) return 'Cracking battle.';
  if (kills > deaths) return 'Not bad.';
  if (kills === deaths) return 'Even trade.';
  return 'On to the next.';
}

/** The overview's hero line about your last battle: "6 kills, 1 death on Golden Quarry. Not bad." */
export function heroLine(match) {
  if (!match) return 'No battles yet. Play one and it shows up here a moment after it ends.';
  const map = match.map || match.level || 'an unknown map';
  if (!match.me) return `Your last battle was on ${map}, but the replay has no entry for you.`;
  const { kills, deaths } = match.me;
  return `${plural(kills.total, 'kill')}, ${plural(deaths, 'death')} on ${map}. ${quip(kills.total, deaths)}`;
}

// Keep the downloadable summary independent of record identifiers, names and paths.
// The immediately older session is the only comparison, even if values are missing.
export function reportLines(session, previous, demo = false) {
  const r = session.report;
  const when = (s) => londonFormat({ dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s.from * 1000));
  const stage = r.settled === null ? 'Duration unknown' : r.settled ? 'Session complete' : 'Provisional · 45-minute window still open';
  const summary = [
    demo ? 'DEMO' : null, stage, plural(session.battles, 'battle'),
    isNum(r.played) ? fmtDuration(r.played) + ' played' : null,
  ].filter(Boolean).join(' · ');
  const metrics = [
    ['Score / battle', 'scorePerBattle'],
    ['Kills / battle', 'killsPerBattle'],
    ['Assists / battle', 'assistsPerBattle'],
    ['K/D', 'kd'],
  ].map(([label, key]) => {
    const before = previous?.report?.[key];
    const value = r[key];
    const change = isNum(value) && isNum(before) ? Math.round((value - before) * 100) / 100 : null;
    const delta = change === null ? 'No comparison' : change === 0 ? 'Unchanged' : (change > 0 ? '+' : '') + fmtDec(change, 2);
    return { label, value: fmtDec(value, 2), delta };
  });
  const outcomes = r.results;
  const totals = [
    `Kills ${fmtInt(r.kills)} · Deaths ${fmtInt(r.deaths)} · Assists ${fmtInt(r.assists)} · Captures ${fmtInt(r.captures)}.`,
    `Results as the replay records it: ${outcomes.success} Win · ${outcomes.fail} Lost · ${outcomes.notRecorded} not recorded.`,
  ].join('  ');
  const comparison = previous
    ? 'Changes against the session starting ' + when(previous) + ' UK time.'
    : 'No earlier session in this list.';
  const note = comparison + ' A dash means at least one counter is missing or the ratio has no deaths.';
  const text = ['JS SPEC // TELEMETRY', 'Session starting ' + when(session) + ' UK time', summary, totals, '',
    ...metrics.map((m) => m.label + '  ' + m.value + '  (' + m.delta + ')'), '', note, ''].join('\n');
  return { summary, metrics, totals, note, text };
}

// ---------- browser ----------

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role' || k === 'scope' || k === 'title') node.setAttribute(k, v === true ? '' : v);
    else node[k] = v;
  }
  for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) node.append(kid);
  return node;
}

const $ = (id) => document.getElementById(id);

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function main() {
  let renderMaps = () => {};
  const state = {
    token: null,
    canWrite: false,
    demo: false,
    from: 'pc',
    ended: false,
    route: { view: 'overview' },
    ovRange: 'all', // opens on everything, so a week off never empties the page
    vhRange: 'all',
    filters: { q: '', mode: '', map: '', result: '', offset: 0 },
    filterOptions: false,
    chart: null,
    seq: 0,
    lastBattles: null,
    mapsAll: false,
    byMap: [],
  };

  // ----- talking to TELEMETRY -----

  async function api(path, { method = 'GET', body, raw = false } = {}) {
    const headers = { 'x-telemetry': '1' };
    if (state.token) headers['x-telemetry-token'] = state.token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', credentials: 'same-origin' });
    } catch {
      throw new ApiError('TELEMETRY can\'t be reached. Is it still running on the PC?', 0);
    }
    if (!res.ok) {
      let info = {};
      try { info = await res.json(); } catch { /* not JSON */ }
      if (res.status === 403 && info.code === 'session') sessionEnded();
      throw new ApiError(info.error || `TELEMETRY answered ${res.status}.`, res.status, info.code);
    }
    return raw ? res : res.json();
  }

  function sessionEnded() {
    if (state.ended) return;
    state.ended = true;
    $('session-ended').hidden = false;
    $('reload').focus();
  }

  function notice(text) {
    const n = $('notice');
    n.textContent = text ?? '';
    n.hidden = !text;
  }

  function failed(err) {
    if (err?.code === 'session') return; // the banner says it
    console.error(err);
    notice(err?.message || 'Something went wrong.');
  }

  // ----- small builders -----

  /** A hub-style stat card: small uppercase label and icon, a big mono number, a caption. */
  function statCard(label, iconId, value, sub) {
    return el('li', { class: 'stat-card' },
      el('p', { class: 'stat-top' }, el('span', { text: label }), iconId ? icon(iconId) : null),
      typeof value === 'string' ? el('p', { class: 'stat-value', text: value }) : value,
      sub ? el('p', { class: 'stat-sub', text: sub }) : null);
  }

  /** "Last 7 days" -> Last 7 <span>days.</span> (the family's headline: last word in the accent, a full stop). */
  function headline(h1, text) {
    const [rest, last] = splitHeadline(text);
    h1.replaceChildren(rest, el('span', { text: `${last}.` }));
  }

  // Built once, so keyboard focus stays on the button that was pressed; syncRange marks the choice.
  function rangePicker(box, onPick) {
    for (const r of RANGES) {
      const b = el('button', { type: 'button', class: 'seg-btn', text: r.label, 'aria-pressed': 'false', 'data-range': r.id });
      b.addEventListener('click', () => {
        if (b.getAttribute('aria-pressed') === 'true') return;
        onPick(r.id);
      });
      box.append(b);
    }
  }
  function syncRange(box, current) {
    for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.range === current));
  }

  function numCell(text) {
    return el('td', { class: 'num', text });
  }

  function battleLink(id, text) {
    return el('a', { href: `#/battle/${id}`, text });
  }

  function facts(dl, rows) {
    dl.replaceChildren();
    for (const [term, value, cls] of rows) {
      if (value === null || value === undefined || value === '') continue;
      const wide = cls === 'path';
      dl.append(el('div', { class: wide ? 'fact span' : 'fact' }, el('dt', { text: term }), el('dd', { class: cls, text: String(value) })));
    }
  }

  // "Sun 14 Dec, 21:40" on a wide screen; "14 Dec" over "21:40" on a phone.
  function whenCell(sec) {
    const w = whenParts(sec);
    return el('td', { class: 'when' },
      el('span', { class: 'wd', text: `${w.weekday} ` }), w.day, el('span', { class: 'comma', text: ', ' }), el('span', { class: 't', text: w.time }));
  }

  function resultCell(result, cls) {
    return el('td', cls ? { class: cls } : {}, el('span', { class: `result r-${result ?? 'none'}`, text: resultText(result) }));
  }

  function chip(text, cls = '') {
    return el('span', { class: `chip ${cls}`.trim(), text });
  }

  // ----- the shell: nav, breadcrumb, range picker, sidebar status -----

  const CRUMBS = { overview: 'OVERVIEW', battles: 'BATTLES', battle: 'BATTLE', vehicles: 'VEHICLES', status: 'STATUS' };

  function showView(view) {
    for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
    const tab = view === 'battle' ? 'battles' : view;
    for (const a of document.querySelectorAll('.nav-item')) {
      const on = a.dataset.view === tab;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    $('crumb').textContent = CRUMBS[view];
    const range = $('top-range');
    range.hidden = view !== 'overview' && view !== 'vehicles';
    syncRange(range, view === 'vehicles' ? state.vhRange : state.ovRange);
  }

  function sidebarStatus(st) {
    $('nav-battles').textContent = st.battles ? fmtInt(st.battles) : '';
    const skipped = st.skipped?.length ?? 0;
    $('nav-status').textContent = skipped ? `${skipped} skipped` : '';
    $('side-status').textContent = st.battles
      ? `${plural(st.battles, 'battle')} · last ${fmtWhen(st.lastBattle)}`
      : st.demo ? 'Demo battles' : (st.folderFound ? 'No battles yet' : 'Replay folder not found yet');
  }

  async function refreshSidebar() {
    try {
      sidebarStatus(await api('/api/status'));
    } catch { /* the view says what's wrong */ }
  }

  async function route({ focus = true } = {}) {
    if (state.ended) return;
    const r = parseRoute(location.hash);
    state.route = r;
    notice('');
    showView(r.view);
    const seq = ++state.seq;
    try {
      if (r.view === 'overview') await renderOverview(seq);
      else if (r.view === 'battles') await renderBattles(seq);
      else if (r.view === 'battle') await renderBattle(seq, r.id);
      else if (r.view === 'vehicles') await renderVehicles(seq);
      else await renderStatus(seq);
    } catch (err) {
      if (seq === state.seq) failed(err);
    }
    if (focus) {
      $(`view-${r.view}`).querySelector('h1')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }

  // ----- overview -----

  let reports = [];
  let pinnedStart = null;

  function showReport() {
    const index = $('report-select').selectedIndex;
    if (!reports[index]) return;
    const lines = reportLines(reports[index], reports[index + 1], state.demo);
    $('report-summary').textContent = lines.summary;
    $('report-stats').replaceChildren(...lines.metrics.map((m) => statCard(m.label.toUpperCase(), null, m.value, m.delta)));
    $('report-detail').textContent = lines.totals;
    $('report-note').textContent = lines.note;
    $('report-save').onclick = () => {
      if (state.ended) return;
      const file = new Blob([lines.text], { type: 'text/plain;charset=utf-8' });
      downloadBlob(file, 'telemetry-session-' + reports[index].from + '.txt');
    };
  }

  function renderReports(sessions) {
    reports = sessions.filter((s) => s.report);
    $('report').hidden = reports.length === 0;
    const select = $('report-select');
    select.replaceChildren(...reports.map((s, i) => el('option', {
      value: String(s.from), text: (i === 0 ? 'Latest · ' : '') + fmtWhen(s.from),
    })));
    if (pinnedStart !== null && reports.some((s) => s.from === pinnedStart)) select.value = String(pinnedStart);
    else pinnedStart = null;
    showReport();
  }

  $('report-select').addEventListener('change', () => {
    const index = $('report-select').selectedIndex;
    pinnedStart = index > 0 ? reports[index].from : null;
    showReport();
  });

  async function renderOverview(seq) {
    const body = $('ov-body');
    body.classList.add('loading');
    let data;
    let last;
    try {
      [data, last] = await Promise.all([
        api(`/api/overview?range=${encodeURIComponent(state.ovRange)}`),
        api(`/api/matches?${matchQuery({ limit: 1 })}`),
      ]);
    } finally {
      body.classList.remove('loading');
    }
    if (seq !== state.seq) return;
    const lastBattle = last.items[0] ?? null;

    // The hero: the range as the headline, your last battle in plain words, the range's results.
    $('ov-eyebrow').textContent = `TELEMETRY / ${data.label.toUpperCase()}${data.empty ? '' : ` / ${fmtSpan(data.from, data.to).toUpperCase()}`}`;
    headline($('ov-heading'), data.label);
    $('ov-hero').replaceChildren(...heroParts(lastBattle));
    const chips = $('ov-chips');
    chips.replaceChildren();
    if (lastBattle) {
      chips.append(chip(`LAST BATTLE · ${fmtWhen(lastBattle.startTime)}`, 'quiet'), chip(lastBattle.modeLabel || tidyKey(lastBattle.mode), 'quiet'));
    }
    if (!data.empty) {
      chips.append(
        chip(`${fmtInt(data.results.success)} Win`),
        chip(`${fmtInt(data.results.fail)} Lost`),
        chip(`${fmtInt(data.results.notRecorded)} not recorded`),
        el('span', { class: 'chip-note', text: 'results as the replay records it' }));
    }
    const open = $('ov-last');
    open.hidden = !lastBattle;
    if (lastBattle) open.href = `#/battle/${lastBattle.id}`;

    renderReports(data.sessions);
    if (data.range === 'all') state.lastBattles = data.battles;
    $('ov-empty').hidden = !data.empty;
    body.hidden = data.empty;
    if (data.empty) {
      state.chart?.destroy();
      state.chart = null;
      return;
    }

    $('tiles').replaceChildren(
      statCard('BATTLES', 'i-flag', fmtInt(data.battles), `${fmtTotalTime(data.timePlayed)} in battle`),
      statCard('K/D', 'i-target', data.kd === null ? DASH : fmtDec(data.kd, 2), data.kd === null ? 'No deaths, so no ratio' : `${fmtInt(data.totals.kills.total)} kills · ${fmtInt(data.totals.deaths)} deaths`),
      statCard('KILLS / BATTLE', 'i-star', fmtDec(data.perBattle.kills, 1), killsSplit(data.totals.kills)),
      statCard('SCORE / BATTLE', 'i-chart', fmtInt(data.perBattle.score), `${fmtInt(data.totals.score)} total · ${fmtDec(data.perBattle.assists, 1)} assists / battle`),
    );

    // Trend: score, kills and deaths per battle as small multiples (kills and deaths share a scale).
    const trend = data.trend ?? [];
    $('trend-note').textContent = `${plural(trend.length, 'battle')}${trend.length < data.battles ? ` (the latest ${fmtInt(trend.length)} of ${fmtInt(data.battles)})` : ''}, oldest to newest. Point at or tab to the chart to read one; choose it to open. Kills and deaths share a scale.`;
    const thisYear = Number(londonYear(Date.now() / 1000));
    // Battles over several days are labelled by day; a single day's by time.
    const oneDay = trend.length > 0 && fmtDay(trend[0].startTime) === fmtDay(trend.at(-1).startTime);
    const chartOpts = {
      points: trend,
      series: [
        { key: 'score', label: 'Score per battle', tipLabel: 'score', slot: 1, height: 86, format: fmtInt },
        { key: 'kills', label: 'Kills per battle', tipLabel: 'kills', slot: 2, group: 'count', height: 62, format: fmtInt },
        { key: 'deaths', label: 'Deaths per battle', tipLabel: 'deaths', slot: 3, group: 'count', height: 62, format: fmtInt },
      ],
      label: `Score, kills and deaths in each of your last ${trend.length} battles, oldest to newest`,
      xLabel: (p) => (oneDay ? fmtTime(p.startTime) : fmtDay(p.startTime, thisYear)),
      tipTitle: (p) => (p.map ? `${p.map} · ${fmtWhen(p.startTime)}` : fmtWhen(p.startTime)),
      describe: (p) => `${p.map ? `${p.map}, ` : ''}${fmtWhen(p.startTime)}: score ${fmtInt(p.score)}, ${plural(p.kills, 'kill')}, ${plural(p.deaths, 'death')}.`,
      onPick: (p) => { location.hash = `#/battle/${p.matchId}`; },
      tooltip: $('tooltip'),
    };
    if (state.chart) state.chart.update(trend, chartOpts);
    else state.chart = smallMultiples($('trend'), chartOpts);
    $('trend-table').tBodies[0].replaceChildren(...trend.map((p) => el('tr', {},
      el('th', { scope: 'row' }, battleLink(p.matchId, fmtWhen(p.startTime))),
      numCell(fmtInt(p.score)), numCell(fmtInt(p.kills)), numCell(fmtInt(p.deaths)))));

    // Records
    $('records').replaceChildren(...(data.records.length ? data.records.map((r) => el('li', {},
      el('a', { href: `#/battle/${r.matchId}`, class: 'record' },
        el('span', { class: 'rec-label', text: r.label.toUpperCase() }),
        el('strong', { class: 'rec-value', text: recordValue(r) }),
        el('span', { class: 'rec-meta', text: `${r.map} · ${fmtWhen(r.startTime)}` }),
        r.inRange ? el('span', { class: 'rec-range', text: inRangeText(r, data.label) }) : null))) : [el('li', { class: 'muted', text: 'No records yet.' })]));
    $('records-sub').textContent = recordsSub(data.recordsSkipped);

    // By mode, by map
    const groupRows = (tbody, items, name) => {
      const max = Math.max(0, ...items.map((x) => x.battles));
      tbody.replaceChildren(...items.map((x) => el('tr', {},
        el('th', { scope: 'row', text: name(x) }),
        el('td', { class: 'bar-cell' }, el('span', { class: 'bar-num', text: fmtInt(x.battles) }), meterBar(x.battles, max, 1)),
        numCell(fmtInt(x.kills)), numCell(fmtInt(x.deaths)), numCell(fmtInt(x.score)))));
    };
    groupRows($('by-mode').tBodies[0], data.byMode, (x) => x.label || tidyKey(x.mode));
    state.byMap = data.byMap;
    renderMaps = () => {
      groupRows($('by-map').tBodies[0], mapRows(state.byMap, state.mapsAll), (x) => x.map);
      const more = $('by-map-more');
      more.textContent = mapMoreText(state.byMap.length, state.mapsAll);
      more.hidden = !more.textContent;
      more.setAttribute('aria-expanded', state.mapsAll ? 'true' : 'false');
    };
    renderMaps();

    // Sessions
    $('sessions').tBodies[0].replaceChildren(...data.sessions.map((s) => el('tr', {},
      el('th', { scope: 'row' }, ...sessionWhen(s.from, s.to).map((t) => el('span', { class: 'when-line', text: t }))),
      numCell(fmtInt(s.battles)), numCell(fmtInt(s.kills)), numCell(fmtInt(s.deaths)), numCell(fmtInt(s.bestScore)), numCell(fmtInt(s.avgScore)))));
  }

  /** The hero sentence with the numbers in mono: "6 kills, 1 death on Golden Quarry. Not bad." */
  function heroParts(m) {
    if (!m?.me) return [heroLine(m)];
    const k = m.me.kills.total;
    const d = m.me.deaths;
    return [el('b', { class: 'mono', text: fmtInt(k) }), ` ${k === 1 ? 'kill' : 'kills'}, `, el('b', { class: 'mono', text: fmtInt(d) }),
      ` ${d === 1 ? 'death' : 'deaths'} on `, el('b', { text: m.map || m.level || 'an unknown map' }), '. ', el('span', { class: 'quip', text: quip(k, d) })];
  }

  function londonYear(sec) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric' }).format(new Date(sec * 1000));
  }

  // ----- battles -----

  async function loadFilterOptions() {
    if (state.filterOptions) return;
    const all = await api('/api/overview?range=all');
    const fill = (select, items) => {
      const keep = select.value;
      select.replaceChildren(select.options[0]);
      for (const [value, text] of items) select.append(el('option', { value, text }));
      select.value = keep;
    };
    fill($('f-mode'), all.byMode.map((m) => [m.mode, m.label || tidyKey(m.mode)]).sort((a, b) => a[1].localeCompare(b[1])));
    fill($('f-map'), all.byMap.map((m) => [m.map, m.map]).sort((a, b) => a[1].localeCompare(b[1])));
    state.filterOptions = true;
  }

  async function renderBattles(seq) {
    await loadFilterOptions();
    const f = state.filters;
    $('f-q').value = f.q;
    $('f-mode').value = f.mode;
    $('f-map').value = f.map;
    $('f-result').value = f.result;
    const table = $('battles-table');
    table.classList.add('loading');
    let list;
    try {
      list = await api(`/api/matches?${matchQuery({ ...f, limit: PAGE_SIZE })}`);
    } finally {
      table.classList.remove('loading');
    }
    if (seq !== state.seq) return;
    const filtered = f.q || f.mode || f.map || f.result;
    $('bl-count').textContent = `${plural(list.total, 'battle')}${filtered ? ' match these filters' : ''}, newest first.`;
    table.tBodies[0].replaceChildren(...list.items.map((m) => el('tr', {},
      whenCell(m.startTime),
      // On a phone the mode and result move under the map, and length and line-up (on the battle's own page) step aside.
      el('th', { scope: 'row' }, battleLink(m.id, m.map || m.level || 'Unknown map'),
        el('span', { class: 'sub phone-only' }, `${m.modeLabel || tidyKey(m.mode)} · `, el('span', { class: `result r-${m.result ?? 'none'}`, text: resultText(m.result) }))),
      el('td', { class: 'wide-only', text: m.modeLabel || tidyKey(m.mode) }),
      resultCell(m.result, 'wide-only'),
      numCell(fmtInt(m.me?.score)),
      numCell(fmtInt(m.me?.kills.total)),
      numCell(fmtInt(m.me?.deaths)),
      el('td', { class: 'num wide-only', text: fmtDuration(m.timePlayed) }),
      el('td', { class: 'num wide-only', text: fmtInt(m.lineup.length) }))));
    $('bl-empty').hidden = list.items.length > 0;
    $('bl-empty').textContent = filtered ? 'No battles match these filters.' : 'No battles yet. Play one and it shows up here a moment after it ends.';
    $('bl-page').textContent = pageInfo(list.total, list.limit, list.offset);
    $('bl-prev').disabled = list.offset <= 0;
    $('bl-next').disabled = list.offset + list.limit >= list.total;
  }

  function refilter(changes) {
    Object.assign(state.filters, changes, { offset: changes.offset ?? 0 });
    renderBattles(++state.seq).catch(failed);
  }

  // ----- one battle -----

  async function renderBattle(seq, id) {
    $('bt-body').hidden = true;
    $('bt-eyebrow').textContent = 'BATTLE';
    $('bt-heading').textContent = 'Battle';
    $('bt-sub').textContent = '';
    let d;
    try {
      d = await api(`/api/matches/${id}`);
    } catch (err) {
      if (err.status === 404 && seq === state.seq) {
        headline($('bt-heading'), 'No such battle');
        $('bt-sub').textContent = 'TELEMETRY has no battle with that number. It may have been from a replay that was re-read.';
        return;
      }
      throw err;
    }
    if (seq !== state.seq) return;
    const m = d.match;
    const me = m.me;
    const map = m.map || m.level || 'Unknown map';
    $('crumb').textContent = `BATTLE / ${map.toUpperCase()}`;
    $('bt-eyebrow').textContent = `BATTLE / ${(m.modeLabel || tidyKey(m.mode)).toUpperCase()}`;
    headline($('bt-heading'), map);
    $('bt-sub').replaceChildren(fmtWhen(m.startTime), ' · ', el('span', { class: 'mono', text: fmtDuration(m.timePlayed) }), ' · ',
      el('span', { class: `result r-${m.result ?? 'none'}`, text: resultText(m.result) }), ', as the replay records it');
    facts($('bt-facts'), [
      ['MISSION', m.mission],
      ['YOUR TEAM', m.team === null ? 'Not recorded' : `Team ${m.team}`],
      ['IN A SQUAD', m.inSquad ? 'Yes' : 'No'],
      ['PLAYERS', fmtInt(m.players), 'mono'],
      ['TIME LIMIT', m.timeLimit ? `${fmtInt(m.timeLimit)} min` : null, 'mono'],
      ['SCORE LIMIT', m.scoreLimit ? fmtInt(m.scoreLimit) : null, 'mono'],
      ['WEATHER', m.weather ? tidyKey(m.weather) : null],
      ['TIME OF DAY', m.environment ? tidyKey(m.environment) : null],
      ['GAME VERSION', m.gameVersion ?? null, 'mono'],
      ['REPLAY FILE', m.file, 'path'],
    ]);
    if (me) {
      $('bt-tiles').replaceChildren(
        statCard('SCORE', null, fmtInt(me.score)),
        statCard('KILLS', null, fmtInt(me.kills.total), 'Air, ground and naval'),
        statCard('AIR KILLS', null, fmtInt(me.kills.air)),
        statCard('GROUND KILLS', null, fmtInt(me.kills.ground)),
        statCard('NAVAL KILLS', null, fmtInt(me.kills.naval)),
        statCard('ASSISTS', null, fmtInt(me.assists)),
        statCard('DEATHS', null, fmtInt(me.deaths)),
        statCard('CAPTURES', null, fmtInt(me.captures)),
      );
      $('bt-raw').tBodies[0].replaceChildren(...Object.entries(me.raw ?? {}).map(([k, v]) => el('tr', {},
        el('th', { scope: 'row', class: 'mono', text: k }), numCell(fmtInt(v)))));
    } else {
      $('bt-tiles').replaceChildren(el('li', { class: 'muted', text: 'This replay has no entry for you, so there are no numbers of yours.' }));
      $('bt-raw').tBodies[0].replaceChildren();
    }
    $('bt-lineup').replaceChildren(...(m.lineup.length ? m.lineup.map((v) => el('li', { class: 'vehicle' },
      el('span', { class: 'veh-name', text: v.label || v.vehicle }),
      el('span', { class: 'veh-meta', text: [v.type ? tidyKey(v.type) : null, v.rank ? `rank ${v.rank}` : null].filter(Boolean).join(' · ') || DASH }),
      v.label && v.label !== v.vehicle ? el('span', { class: 'veh-id mono', text: v.vehicle }) : null)) : [el('li', { class: 'muted', text: 'The replay lists no line-up.' })]));

    const teams = $('bt-teams');
    teams.replaceChildren();
    d.teams.forEach((t, i) => {
      const yours = t.players.some((p) => p.isMe);
      const hid = `bt-team-${i}`;
      const rows = t.players.map((p) => el('tr', { class: p.isMe ? 'me' : '' },
        el('th', { scope: 'row' },
          p.isMe ? el('span', { class: 'you', text: 'YOU' }) : null,
          p.clanTag ? el('span', { class: 'clan', text: p.clanTag }) : null,
          el('span', { class: 'pname', text: p.name }),
          p.squadId !== null ? el('span', { class: 'squad', text: `squad ${p.squadId}`, title: 'Same number, same squad' }) : null),
        numCell(fmtInt(p.score)),
        el('td', { class: 'num', text: fmtInt(p.kills.total), title: killsSplit(p.kills) }),
        numCell(fmtInt(p.assists)),
        numCell(fmtInt(p.deaths)),
        numCell(fmtInt(p.captures))));
      const title = yours ? 'Your team.' : 'The other team.';
      teams.append(el('section', { class: 'panel panel-pad', 'aria-labelledby': hid },
        el('span', { class: 'panel-kicker', text: `${String(i + 3).padStart(2, '0')} / ${yours ? 'YOUR TEAM' : 'OTHER TEAM'}` }),
        el('h2', { id: hid, text: title }),
        el('p', { class: 'panel-sub', text: `${t.team === null ? 'Team not recorded' : `Team ${t.team}`} · ${plural(t.players.length, 'player')} · highest score first` }),
        el('div', { class: 'table-wrap', tabIndex: 0, role: 'region', 'aria-labelledby': hid },
          el('table', { class: 'team' },
            el('caption', { class: 'visually-hidden', text: `${title} Highest score first.` }),
            el('thead', {}, el('tr', {},
              el('th', { scope: 'col', text: 'Player' }),
              el('th', { scope: 'col', class: 'num', text: 'Score' }),
              el('th', { scope: 'col', class: 'num', text: 'Kills' }),
              el('th', { scope: 'col', class: 'num', text: 'Assists' }),
              el('th', { scope: 'col', class: 'num', text: 'Deaths' }),
              el('th', { scope: 'col', class: 'num', text: 'Captures' }))),
            el('tbody', {}, ...rows)))));
    });
    $('bt-foot').textContent = parserNote(d.parserVersion, d.unknownParts);
    $('bt-body').hidden = false;
  }

  // ----- vehicles -----

  async function renderVehicles(seq) {
    const table = $('vehicles-table');
    table.classList.add('loading');
    let data;
    try {
      data = await api(`/api/vehicles?range=${encodeURIComponent(state.vhRange)}`);
    } finally {
      table.classList.remove('loading');
    }
    if (seq !== state.seq) return;
    $('vh-eyebrow').textContent = `TELEMETRY / VEHICLES / ${data.label.toUpperCase()}`;
    $('vh-note-text').textContent = data.note;
    table.tBodies[0].replaceChildren(...data.items.map((v) => el('tr', {},
      el('th', { scope: 'row' }, el('span', { class: 'veh-name', text: v.label || v.vehicle }), v.label && v.label !== v.vehicle ? el('span', { class: 'veh-id mono', text: v.vehicle }) : null),
      el('td', { text: tidyKey(v.type) }),
      numCell(fmtInt(v.battles)),
      el('td', { class: 'when', text: fmtWhen(v.lastSeen) }),
      numCell(fmtInt(v.score)),
      numCell(fmtInt(v.kills)),
      numCell(fmtInt(v.deaths)))));
    $('vh-empty').hidden = data.items.length > 0;
  }

  // ----- status -----

  async function renderStatus(seq) {
    const st = await api('/api/status');
    if (seq !== state.seq) return;
    sidebarStatus(st);
    facts($('st-facts'), [
      ['REPLAY FOLDER', st.folder ?? (st.demo ? 'None: this is the demo' : 'Not set'), 'path'],
      ['FOLDER FOUND', st.folder ? (st.folderFound ? 'Yes, read-only' : 'Not found yet') : null],
      ['WATCHING', st.watching ? 'Yes, for new replays' : 'No'],
      ['LAST SCAN', st.lastScan ? fmtWhen(st.lastScan) : 'Not yet'],
      ['BATTLES READ', fmtInt(st.battles), 'mono'],
      ['STILL BEING WRITTEN', fmtInt(st.pending), 'mono'],
      ['FIRST BATTLE', st.firstBattle ? fmtWhen(st.firstBattle) : null],
      ['LATEST BATTLE', st.lastBattle ? fmtWhen(st.lastBattle) : null],
      ['PARSER VERSION', st.parserVersion, 'mono'],
    ]);
    const skipped = st.skipped ?? [];
    $('st-skipped-none').hidden = skipped.length > 0;
    $('st-skipped').closest('.table-wrap').hidden = skipped.length === 0;
    $('st-skipped').tBodies[0].replaceChildren(...skipped.map((s) => el('tr', {},
      el('th', { scope: 'row', class: 'mono', text: s.file }),
      el('td', { text: s.reason }),
      el('td', { class: 'when', text: fmtWhen(s.at) }))));
    const off = $('rescan-off');
    off.hidden = state.canWrite;
    off.textContent = state.demo ? 'The demo has nothing to scan, so Rescan is hidden.' : 'The phone is read-only, so Rescan is hidden: rescan on the PC. TELEMETRY also reads new replays by itself.';
  }

  async function doRescan() {
    const button = $('rescan');
    if (!state.canWrite || button.disabled) return;
    button.disabled = true;
    button.classList.add('busy');
    const out = $('rescan-result');
    out.hidden = false;
    out.textContent = 'Scanning the replay folder…';
    let text = '';
    try {
      text = rescanText(await api('/api/rescan', { method: 'POST', body: {} }));
      state.filterOptions = false;
      await refreshSidebar();
      await route({ focus: false });
    } catch (err) {
      if (err.code === 'read-only' || err.code === 'demo') text = err.message;
      else if (err.code !== 'session') text = `The rescan didn't work: ${err.message}`;
    } finally {
      button.disabled = false;
      button.classList.remove('busy');
      out.textContent = text;
      out.hidden = !text;
    }
  }

  function downloadBlob(blob, download) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download });
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function doExport(format) {
    const range = $('export-range').value;
    const out = $('export-result');
    out.textContent = 'Preparing the file…';
    try {
      const res = await api(`/api/export?format=${format}&range=${encodeURIComponent(range)}`, { raw: true });
      const filename = filenameFrom(res.headers.get('content-disposition'), `telemetry-${range}.${format}`);
      downloadBlob(await res.blob(), filename);
      out.textContent = `Saved ${filename}.`;
    } catch (err) {
      if (err.code !== 'session') out.textContent = `The export didn't work: ${err.message}`;
    }
  }

  // ----- wiring -----

  rangePicker($('top-range'), (id) => {
    if (state.route.view === 'vehicles') state.vhRange = id;
    else state.ovRange = id;
    syncRange($('top-range'), id);
    const seq = ++state.seq;
    (state.route.view === 'vehicles' ? renderVehicles(seq) : renderOverview(seq)).catch(failed);
  });
  $('by-map-more').addEventListener('click', () => { state.mapsAll = !state.mapsAll; renderMaps(); });
  $('reload').addEventListener('click', () => location.reload());
  $('rescan').addEventListener('click', doRescan);
  $('export-csv').addEventListener('click', () => doExport('csv'));
  $('export-json').addEventListener('click', () => doExport('json'));
  $('bl-filters').addEventListener('submit', (e) => e.preventDefault());
  let typing = null;
  $('f-q').addEventListener('input', (e) => {
    clearTimeout(typing);
    typing = setTimeout(() => refilter({ q: e.target.value }), 250);
  });
  $('f-mode').addEventListener('change', (e) => refilter({ mode: e.target.value }));
  $('f-map').addEventListener('change', (e) => refilter({ map: e.target.value }));
  $('f-result').addEventListener('change', (e) => refilter({ result: e.target.value }));
  $('bl-prev').addEventListener('click', () => refilter({ offset: Math.max(0, state.filters.offset - PAGE_SIZE) }));
  $('bl-next').addEventListener('click', () => refilter({ offset: state.filters.offset + PAGE_SIZE }));
  window.addEventListener('hashchange', () => {
    $('rescan-result').hidden = true;
    route();
  });

  // If Overview stays visible on a second monitor, update automatically after imports
  // or while a session is still provisional. Never poll in the background.
  let checking = false;
  setInterval(async () => {
    if (checking || state.ended || !state.token || document.hidden || state.route.view !== 'overview') return;
    const seq = state.seq;
    checking = true;
    try {
      const status = await api('/api/status');
      if (seq !== state.seq || state.ended || document.hidden) return;
      if (status.battles !== state.lastBattles || reports[0]?.report.settled === false) {
        await renderOverview(seq);
        if (seq === state.seq) {
          state.lastBattles = status.battles;
          sidebarStatus(status);
        }
      }
    } catch (err) {
      if (seq === state.seq) failed(err);
    } finally {
      checking = false;
    }
  }, 60_000);

  // After a battle, coming back to the page shows it: re-read the view when the page is shown again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.token && !state.ended) {
      state.filterOptions = false;
      refreshSidebar();
      route({ focus: false });
    }
  });

  (async () => {
    try {
      const s = await api('/api/session');
      state.token = s.token;
      state.canWrite = s.canWrite === true;
      state.demo = s.demo === true;
      state.from = s.from;
      $('version').textContent = s.version ? `v${s.version}` : '';
      $('demo-banner').hidden = !state.demo;
      $('rescan').hidden = !state.canWrite;
    } catch (err) {
      showView('overview');
      $('ov-body').hidden = true;
      failed(err);
      return;
    }
    refreshSidebar();
    await route({ focus: false });
  })();

  import('./pwa.js').then((m) => m.initPwa()).catch(() => {});
}

function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', main, { once: true });
  else main();
}
