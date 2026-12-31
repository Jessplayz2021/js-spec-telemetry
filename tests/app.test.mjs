// The page: its pure helpers (public/app.js, public/chart.js), static checks on its code and
// markup (CSP-safe, no markup from strings, every id it uses exists), the offline copy
// (public/sw.js), the manifest and the icons.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import {
  fmtInt, fmtDec, fmtDuration, fmtTotalTime, fmtWhen, whenParts, fmtDay, fmtTime, fmtSpan, sessionWhen, resultText, plural, tidyKey,
  killsSplit, parseRoute, matchQuery, pageInfo, filenameFrom, rescanText, recordValue, parserNote, inRangeText, recordsSub, mapRows, mapMoreText, MAP_TOP, RANGES, PAGE_SIZE,
  splitHeadline, quip, heroLine, reelTitle, bestOf, byDay,
} from '../public/app.js';
import { niceTicks, compact, xFor, nearestIndex, scaleTops, xLabelIndices } from '../public/chart.js';
import { filmCurve, filmLayout, filmWidth } from '../public/film.js';
import { sceneFor } from '../public/scenes.js';
import { silhouetteFor, SHAPE_NAMES } from '../public/silhouettes.js';
import { burstHeights } from '../public/soundtrack.js';
import { STATIC, RANGES as SERVER_RANGES } from '../server.mjs';
import { SIZES, draw } from '../tools/make-icons.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const code = (...p) => read(...p).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const PAGE_SCRIPTS = ['app.js', 'chart.js', 'pwa.js', 'film.js', 'scenes.js', 'silhouettes.js', 'soundtrack.js'];
// 14 Dec 2026 21:40 UTC is 21:40 in London (GMT); 1 Jul 2026 12:00 UTC is 13:00 (BST).
const WINTER = Date.UTC(2026, 11, 14, 21, 40) / 1000;
const SUMMER = Date.UTC(2026, 6, 1, 12, 0) / 1000;

test('numbers: thousands, decimals, and a dash for nothing', () => {
  assert.equal(fmtInt(40313), '40,313');
  assert.equal(fmtInt(2.6), '3');
  assert.equal(fmtInt(null), '–');
  assert.equal(fmtInt(Number.NaN), '–');
  assert.equal(fmtDec(1.083, 2), '1.08');
  assert.equal(fmtDec(2, 1), '2.0');
  assert.equal(fmtDec(null), '–');
});

test('durations: a battle and a total', () => {
  assert.equal(fmtDuration(605), '10m 05s');
  assert.equal(fmtDuration(59), '0m 59s');
  assert.equal(fmtDuration(3725), '1h 02m');
  assert.equal(fmtDuration(null), '–');
  assert.equal(fmtDuration(-1), '–');
  assert.equal(fmtTotalTime(32820), '9h 07m');
  assert.equal(fmtTotalTime(2880), '48m');
  assert.equal(fmtTotalTime(0), '0m');
});

test('times are shown in UK time, summer and winter', () => {
  assert.equal(fmtWhen(WINTER), 'Mon 14 Dec, 21:40');
  assert.equal(fmtWhen(SUMMER), 'Wed 1 Jul, 13:00');
  assert.equal(fmtWhen(null), '–');
  assert.deepEqual(whenParts(WINTER), { weekday: 'Mon', day: '14 Dec', time: '21:40' });
  assert.equal(fmtTime(SUMMER), '13:00');
  assert.equal(fmtDay(WINTER), '14 Dec');
  assert.equal(fmtDay(WINTER, 2027), '14 Dec 2026');
  assert.equal(fmtDay(WINTER, 2026), '14 Dec');
  // 23:30 UTC on 30 Jun is already 1 Jul in London.
  assert.equal(fmtDay(Date.UTC(2026, 5, 30, 23, 30) / 1000), '1 Jul');
});

test('spans: one day, several days, one moment', () => {
  assert.equal(fmtSpan(WINTER - 3600, WINTER), '14 Dec, 20:40 to 21:40');
  assert.equal(fmtSpan(WINTER - 6 * 86400, WINTER), '8 Dec to 14 Dec');
  assert.equal(fmtSpan(WINTER, WINTER), '14 Dec, 21:40');
  assert.equal(fmtSpan(null, WINTER), '–');
  assert.deepEqual(sessionWhen(WINTER - 3600, WINTER), ['14 Dec', '20:40 to 21:40']);
  assert.deepEqual(sessionWhen(WINTER, WINTER), ['14 Dec', '21:40']);
  assert.deepEqual(sessionWhen(null, WINTER), ['–', '']);
});

test('the result is the replay\'s own, and a missing one is never a loss', () => {
  assert.equal(resultText('success'), 'Win');
  assert.equal(resultText('fail'), 'Lost');
  assert.equal(resultText(null), 'Not recorded');
  assert.equal(resultText(undefined), 'Not recorded');
  assert.equal(resultText('draw'), 'Not recorded');
});

test('words: plurals, tidied game keys, the kills split', () => {
  assert.equal(plural(1, 'battle'), '1 battle');
  assert.equal(plural(1200, 'battle'), '1,200 battles');
  assert.equal(tidyKey('medium_tank'), 'Medium tank');
  assert.equal(tidyKey('SPAA'), 'Spaa');
  assert.equal(tidyKey(null), '–');
  assert.equal(tidyKey('  '), '–');
  assert.equal(killsSplit({ air: 1, ground: 3, naval: 0, total: 4 }), 'Air 1 · Ground 3 · Naval 0');
  assert.equal(killsSplit(null), '–');
});

test('parseRoute: every view, and anything else is the overview', () => {
  assert.deepEqual(parseRoute('#/overview'), { view: 'overview' });
  assert.deepEqual(parseRoute('#/battles'), { view: 'battles' });
  assert.deepEqual(parseRoute('#/vehicles'), { view: 'vehicles' });
  assert.deepEqual(parseRoute('#/status'), { view: 'status' });
  assert.deepEqual(parseRoute('#/battle/42'), { view: 'battle', id: 42 });
  for (const bad of ['', '#', '#/battle/', '#/battle/abc', '#/battle/1234567890', '#/nope', '#/battle/-1', null]) {
    assert.deepEqual(parseRoute(bad), { view: 'overview' }, String(bad));
  }
});

test('matchQuery: only the filters that are set, within the server\'s limits', () => {
  assert.equal(matchQuery({}), `limit=${PAGE_SIZE}&offset=0`);
  const q = new URLSearchParams(matchQuery({ q: '  quarry ', mode: 'air_ground_Dom', map: 'Ironbridge', result: 'none', offset: 50 }));
  assert.equal(q.get('q'), 'quarry');
  assert.equal(q.get('mode'), 'air_ground_Dom');
  assert.equal(q.get('map'), 'Ironbridge');
  assert.equal(q.get('result'), 'none');
  assert.equal(q.get('offset'), '50');
  assert.equal(new URLSearchParams(matchQuery({ q: 'x'.repeat(150) })).get('q').length, 100);
  assert.equal(new URLSearchParams(matchQuery({ result: 'win' })).get('result'), null);
  assert.equal(new URLSearchParams(matchQuery({ offset: -5 })).get('offset'), '0');
  assert.equal(new URLSearchParams(matchQuery({ q: 'a&b=c' })).get('q'), 'a&b=c');
});

test('pageInfo, rescanText, recordValue, parserNote', () => {
  assert.equal(pageInfo(140, 50, 0), '1–50 of 140');
  assert.equal(pageInfo(140, 50, 100), '101–140 of 140');
  assert.equal(pageInfo(0, 50, 0), '0 battles');
  assert.equal(rescanText({ imported: 2, unchanged: 99, pending: 1, skipped: 0 }), 'Read 2 new, 99 unchanged, 1 still being written, 0 couldn\'t be read.');
  assert.equal(recordValue({ key: 'longest', unit: 'seconds', value: 1484 }), '24m 44s');
  assert.equal(recordValue({ key: 'score', unit: 'count', value: 2245 }), '2,245');
  // The unit decides, not the key's name.
  assert.equal(recordValue({ key: 'longestStreak', unit: 'count', value: 90 }), '90');
  assert.equal(parserNote('1.4.0', 0), 'Read by parser 1.4.0.');
  assert.match(parserNote('1.4.0', 1), /1 part of the file isn't decoded yet/);
  assert.match(parserNote('1.4.0', 3), /3 parts of the file aren't decoded yet/);
  assert.doesNotMatch(parserNote('1.4.0', 3), /missing/, 'undecoded parts are normal, not a warning');
});

test('filenameFrom: the server\'s name, kept safe', () => {
  assert.equal(filenameFrom('attachment; filename="telemetry-7d.csv"', 'x.csv'), 'telemetry-7d.csv');
  assert.equal(filenameFrom('attachment; filename="../../evil.csv"', 'x.csv'), '_.._evil.csv');
  assert.equal(filenameFrom(null, 'telemetry-all.json'), 'telemetry-all.json');
  assert.equal(filenameFrom('attachment', 'x.csv'), 'x.csv');
});

test('the range picker offers exactly the server\'s ranges', () => {
  assert.deepEqual(RANGES.map((r) => r.id), [...SERVER_RANGES]);
});

test('chart: clean ticks from zero, whole steps for counts', () => {
  assert.deepEqual(niceTicks(6, 3), [0, 2, 4, 6]);
  assert.deepEqual(niceTicks(7, 3), [0, 3, 6, 9]);
  assert.deepEqual(niceTicks(1, 3), [0, 1]);
  assert.deepEqual(niceTicks(0, 3), [0, 1]);
  assert.deepEqual(niceTicks(2245, 3), [0, 1000, 2000, 3000]);
  assert.deepEqual(niceTicks(0.6, 3, { integer: false }), [0, 0.2, 0.4, 0.6]);
  for (const max of [1, 3, 5, 9, 13, 27, 99, 101, 1234, 9999, 25000]) {
    const t = niceTicks(max, 3);
    assert.equal(t[0], 0);
    assert.ok(t.at(-1) >= max, `top ${t.at(-1)} covers ${max}`);
    assert.ok(t.every((v) => Number.isInteger(v)), `whole steps for ${max}`);
    assert.ok(t.length <= 6, `few ticks for ${max}`);
  }
});

test('chart: compact axis numbers', () => {
  assert.equal(compact(0), '0');
  assert.equal(compact(3000), '3,000');
  assert.equal(compact(12000), '12K');
  assert.equal(compact(12500), '12.5K');
  assert.equal(compact(1500000), '1.5M');
  assert.equal(compact(Number.NaN), '');
});

test('chart: x positions and the crosshair snapping back to them', () => {
  assert.equal(xFor(0, 1, 40, 200), 140);
  assert.equal(xFor(0, 5, 40, 200), 40);
  assert.equal(xFor(4, 5, 40, 200), 240);
  for (let i = 0; i < 5; i++) assert.equal(nearestIndex(xFor(i, 5, 40, 200) + 10, 5, 40, 200), i);
  assert.equal(nearestIndex(-500, 5, 40, 200), 0);
  assert.equal(nearestIndex(5000, 5, 40, 200), 4);
  assert.equal(nearestIndex(123, 1, 40, 200), 0);
});

test('chart: kills and deaths share one scale; score has its own', () => {
  const points = [{ score: 2245, kills: 6, deaths: 2 }, { score: 300, kills: 1, deaths: 4 }];
  const tops = scaleTops(points, [{ key: 'score' }, { key: 'kills', group: 'n' }, { key: 'deaths', group: 'n' }]);
  assert.deepEqual(tops.kills, tops.deaths);
  assert.equal(tops.kills.at(-1), 6);
  assert.equal(tops.score.at(-1), 3000);
});

test('chart: x labels only where they change, never crowded', () => {
  const labels = ['8 Dec', '8 Dec', '9 Dec', '9 Dec', '9 Dec', '10 Dec'];
  const xs = [0, 20, 40, 60, 80, 100];
  assert.deepEqual(xLabelIndices(labels, xs, 30), [0, 2, 5]);
  assert.deepEqual(xLabelIndices(labels, xs, 50), [0, 5]);
  assert.deepEqual(xLabelIndices([], [], 30), []);
});

test('index.html: no inline script, style or handlers (the CSP allows none)', () => {
  const html = read('public', 'index.html');
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'no style attributes');
  assert.doesNotMatch(html, /<style/i, 'no style blocks');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline handlers');
  assert.doesNotMatch(html, /javascript:/i);
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    assert.match(attrs, /\bsrc="\/[\w.-]+\.js"/, 'scripts come from files');
    assert.equal(body.trim(), '', 'no inline script');
  }
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/, 'nothing from another site');
});

test('the page never builds markup from strings and never sets inline styles', () => {
  for (const f of PAGE_SCRIPTS) {
    const src = code('public', f);
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/, f);
    assert.doesNotMatch(src, /\.style\.[a-zA-Z]+\s*=(?!=)/, `${f}: style changes go through style.setProperty`);
    assert.doesNotMatch(src, /setAttribute\(\s*['"]style['"]/, f);
    assert.doesNotMatch(src, /\beval\(|new Function\(/, f);
  }
});

test('every element id the scripts use exists in index.html', () => {
  const html = read('public', 'index.html');
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const f of PAGE_SCRIPTS) {
    const src = code('public', f);
    const used = [...src.matchAll(/(?:\$|getElementById)\(\s*'([\w-]+)'\s*\)/g)].map((m) => m[1]);
    assert.ok(f !== 'app.js' || used.length > 40, 'app.js uses many ids');
    for (const id of used) assert.ok(ids.has(id), `${f} uses #${id}, which index.html lacks`);
  }
  // The views, found by name.
  for (const v of ['overview', 'battles', 'battle', 'vehicles', 'status']) assert.ok(ids.has(`view-${v}`), v);
  // Sprite icons used anywhere exist.
  const symbols = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  for (const [, ref] of html.matchAll(/<use href="#([^"]+)"/g)) assert.ok(symbols.has(ref), ref);
});

test('the page only talks to TELEMETRY\'s own API', () => {
  for (const f of PAGE_SCRIPTS) {
    // The SVG namespace is a name, not a request.
    const src = code('public', f).replaceAll("'http://www.w3.org/2000/svg'", "''");
    assert.doesNotMatch(src, /XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\//, f);
    const fetches = src.match(/\bfetch\(/g) ?? [];
    assert.equal(fetches.length, f === 'app.js' ? 1 : 0, `${f}: every request goes through api()`);
  }
  const app = code('public', 'app.js');
  assert.match(app, /'x-telemetry': '1'/);
  assert.match(app, /headers\['x-telemetry-token'\] = state\.token/);
  assert.match(app, /'content-type'\] = 'application\/json'/);
  for (const route of ['/api/session', '/api/overview', '/api/matches', '/api/vehicles', '/api/status', '/api/rescan', '/api/export']) {
    assert.ok(app.includes(route), route);
  }
});

test('honest wording: results as recorded, no per-vehicle kills, nothing the replay lacks', () => {
  const text = `${read('public', 'index.html')}\n${code('public', 'app.js')}`;
  assert.match(text, /as the replay records it/i);
  assert.match(text, /Kills in battles it was in your line-up/);
  assert.doesNotMatch(text, /accuracy|hit rate|win rate|winrate|\bnuke/i);
  const html = read('public', 'index.html');
  // The vehicles table never has a bare "Kills" heading.
  const vehicles = html.slice(html.indexOf('id="vehicles-table"'), html.indexOf('</table>', html.indexOf('id="vehicles-table"')));
  assert.doesNotMatch(vehicles, />Kills</);
});

test('public/ holds exactly the files the server serves', () => {
  const served = new Set(Object.values(STATIC).map(([f]) => f));
  const onDisk = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else onDisk.push(rel);
    }
  };
  walk('public');
  assert.deepEqual(onDisk.sort(), [...served].sort());
});

test('the service worker caches exactly what the server serves, and never the API', () => {
  const src = read('public', 'sw.js');
  assert.ok(src.includes("const BUILD = 'dev';"), 'the server stamps this line');
  const shell = JSON.parse(src.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  const served = Object.keys(STATIC).filter((p) => p !== '/index.html' && p !== '/sw.js');
  assert.deepEqual([...shell].sort(), served.sort());
  assert.ok(shell.every((p) => !p.startsWith('/api') && p !== '/health'));
  assert.match(src, /const LIVE = \/\^\\\/\(api\(\\\/\|\$\)\|health\$\)\//, 'API and /health go to the network');
  assert.match(src, /telemetry-shell-/);
  assert.doesNotMatch(src, /cache\.put\(/, 'the cache is only written on install');
});

test('the manifest and icons: installable, and the PNGs match tools/make-icons.mjs', () => {
  const manifest = JSON.parse(read('public', 'manifest.webmanifest'));
  assert.equal(manifest.name, 'JS SPEC // TELEMETRY');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  for (const size of SIZES) {
    const onDisk = fs.readFileSync(path.join(ROOT, 'public', 'icons', `icon-${size}.png`));
    assert.deepEqual([...onDisk.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG');
    assert.equal(onDisk.readUInt32BE(16), size);
    assert.equal(onDisk.readUInt32BE(20), size);
    assert.ok(onDisk.equals(draw(size)), `icon-${size}.png is out of date: run npm run icons`);
    assert.ok(manifest.icons.some((i) => i.sizes === `${size}x${size}` && i.src === `/icons/icon-${size}.png`));
  }
  const svg = read('public', 'favicon.svg');
  assert.match(svg, /^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(svg, /<script|\son[a-z]+=|href=/i);
});

test('headlines, quips and the hero line use only what the replay records', () => {
  assert.deepEqual(splitHeadline('Last 7 days'), ['Last 7 ', 'days']);
  assert.deepEqual(splitHeadline('Today.'), ['', 'Today']);
  assert.deepEqual(splitHeadline('  Old Quarry Works  '), ['Old Quarry ', 'Works']);
  assert.deepEqual(splitHeadline(null), ['', '']);
  assert.equal(quip(0, 0), 'Quiet one.');
  assert.equal(quip(2, 0), 'Untouched. Lovely.');
  assert.equal(quip(0, 3), 'Tough one. Next.');
  assert.equal(quip(6, 1), 'Cracking battle.');
  assert.equal(quip(3, 2), 'Not bad.');
  assert.equal(quip(2, 2), 'Even trade.');
  assert.equal(quip(2, 3), 'On to the next.');
  assert.equal(quip(null, 1), '');
  const kills = (total) => ({ air: 0, ground: total, naval: 0, total });
  assert.equal(heroLine({ map: 'Golden Quarry', me: { kills: kills(6), deaths: 1 } }), '6 kills, 1 death on Golden Quarry. Cracking battle.');
  assert.equal(heroLine({ map: 'Golden Quarry', me: { kills: kills(1), deaths: 0 } }), '1 kill, 0 deaths on Golden Quarry. Untouched. Lovely.');
  assert.match(heroLine({ level: 'some_level', me: null }), /no entry for you/);
  assert.match(heroLine(null), /No battles yet/);
  // Never a word about winning: the result's meaning isn't confirmed.
  for (const [k, d] of [[0, 0], [5, 0], [0, 5], [6, 1], [3, 2], [2, 2], [1, 4]]) assert.doesNotMatch(quip(k, d), /win|won|lost|victory|defeat/i);
});

test('records: under an all-time record, the picked range\'s best when it is smaller', () => {
  assert.match(inRangeText({ unit: 'count', value: 9563, inRange: { value: 4788, map: 'Soviet Range', startTime: 1792795140 } }, 'Last 7 days'), /^Last 7 days: 4,788 · Soviet Range · /);
  assert.match(inRangeText({ unit: 'seconds', value: 1860, inRange: { value: 900, map: 'Honolulu', startTime: 1792795140 } }, 'Today'), /^Today: 15m 00s/);
  assert.equal(inRangeText({ unit: 'count', value: 5 }, 'Today'), '');
});

test('the overview opens on All, so a week off never empties the page', () => {
  assert.match(code('public', 'app.js'), /ovRange: 'all'/);
  assert.doesNotMatch(code('public', 'app.js'), /ovRange: '(7d|30d|today|session)'/);
});

test('records: the line under the heading says which battles are left out', () => {
  assert.doesNotMatch(recordsSub(0), /Leaves out/);
  assert.match(recordsSub(1), /Leaves out your 64-player battle,/);
  assert.match(recordsSub(9), /Leaves out your 9 64-player battles, where scores run much higher than normal\.$/);
});

test('by map: the top 12 most played, with a button for the rest only when there are more', () => {
  const maps = Array.from({ length: 50 }, (_, i) => ({ map: `Map ${i}`, battles: 50 - i }));
  assert.equal(MAP_TOP, 12);
  assert.deepEqual(mapRows(maps, false).map((m) => m.map), maps.slice(0, 12).map((m) => m.map), 'keeps the server\'s order');
  assert.equal(mapRows(maps, true).length, 50);
  assert.deepEqual(mapRows(null, false), []);
  assert.equal(mapMoreText(50, false), 'Show all 50 maps');
  assert.equal(mapMoreText(50, true), 'Show the top 12');
  assert.equal(mapMoreText(12, false), '', 'no button when everything fits');
  assert.equal(mapMoreText(0, false), '');
});

test('the film: a frame for each battle, left to right, on film that is never flat', () => {
  for (const n of [1, 2, 4, 8]) {
    for (const roll of [true, false]) {
      const width = filmWidth(n, 1440, roll);
      const { centres, height } = filmLayout(n, width, { roll, seed: 7 });
      assert.equal(centres.length, n);
      assert.ok(centres.every((x, i) => x > (centres[i - 1] ?? 0) && x < width), `${n} frames in order`);
      assert.ok(Number.isFinite(height) && height > 100);
      const slopes = filmCurve(n, { roll, seed: 7 }).filter((p) => p.s >= 0 && p.s <= n * 270).map((p) => p.a);
      assert.ok(Math.max(...slopes) - Math.min(...slopes) > 0.1, 'it bends');
    }
  }
  assert.ok(filmWidth(8, 390, true) > 390, 'a long reel scrolls on a phone instead of shrinking');
});

test('the picture on a frame suits the battle', () => {
  const me = (air, ground, naval) => ({ kills: { air, ground, naval, total: air + ground + naval } });
  assert.equal(sceneFor({ mode: 'air_ground_Dom', map: 'Sweden', me: me(0, 3, 0) }), 'snow');
  assert.equal(sceneFor({ mode: 'air_ground_Dom', map: 'Sinai', me: me(3, 1, 0) }), 'jet');
  assert.equal(sceneFor({ mode: 'air_conq', map: 'Ladoga', me: null }), 'jet');
  assert.equal(sceneFor({ mode: 'naval_dom', me: null }), 'ship');
  assert.equal(sceneFor({}), 'field');
});

test('silhouettes: by family where the name is known, by type otherwise', () => {
  for (const [vehicle, type] of [['ussr_t_90m', 'tank'], ['x', 'SPAA'], ['x', 'fighter'], ['x', 'tank_destroyer'], [null, null]]) {
    assert.ok(SHAPE_NAMES.includes(silhouetteFor(vehicle, type)), `${vehicle} ${type}`);
  }
  assert.notEqual(silhouetteFor('x', 'tank'), silhouetteFor('x', 'fighter'));
  assert.equal(silhouetteFor('x', 'nothing known'), 'unknown');
});

test('the soundtrack is loudest at the best score and silent at nothing', () => {
  const heights = burstHeights([500, 2000, 0], 5);
  assert.equal(heights.length, 15);
  assert.equal(heights.indexOf(Math.max(...heights)), 7);
  assert.ok(Math.max(...heights) <= 1);
  assert.deepEqual(heights.slice(10), [0, 0, 0, 0, 0]);
  assert.deepEqual(burstHeights([], 5), []);
});

test('the reel title, its best frame, and battles by UK day', () => {
  assert.equal(reelTitle(4), 'Four battles on the last reel');
  assert.equal(reelTitle(1), 'One battle on the last reel');
  assert.equal(reelTitle(17), '17 battles on the last reel');
  assert.equal(reelTitle(0), 'No film yet');
  const m = (score, startTime = 0) => ({ me: score === null ? null : { score }, startTime });
  assert.equal(bestOf([m(10), m(30), m(20)]), 1);
  assert.equal(bestOf([m(30), m(30)]), -1, 'a tie has no best');
  assert.equal(bestOf([m(30)]), -1, 'one battle has nothing to beat');
  assert.equal(bestOf([m(null), m(0)]), -1);
  const late = Date.UTC(2026, 6, 1, 23, 30) / 1000; // 00:30 on 2 July in London
  assert.deepEqual(byDay([m(1, late), m(1, SUMMER), m(1, SUMMER - 60)]).map((d) => [d.day, d.battles.length]), [['Thursday 2 July', 1], ['Wednesday 1 July', 2]]);
});
