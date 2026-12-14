// Statistics and labels (lib/stats.mjs, lib/labels.mjs): pure functions over made-up battles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  killsOf, statsOf, londonDayStart, sessionsOf, inRange, overview, vehicles, exportRows, summary, matchRow,
  SESSION_GAP, VEHICLES_NOTE, TREND_MAX, SESSIONS_MAX,
} from '../lib/stats.mjs';
import { levelLabel, mapLabel, modeLabel, vehicleLabel, isReadableName } from '../lib/labels.mjs';
import { EXPORT_COLUMNS } from '../server.mjs';
import { jsonSafe } from './fixtures.mjs';

const H = 3600;
const T0 = Date.UTC(2026, 11, 1, 18, 0, 0) / 1000; // 1 Dec 2026 18:00 UTC = 18:00 in London

let nextId = 1;
/** A made-up stored battle. */
function battle({ start = T0, played = 600, result = 'success', mode = 'air_ground_Dom', map = 'Test Valley', raw = {}, me = true, lineup = [] } = {}) {
  return {
    id: nextId++, file: `made-up-${nextId}.wrpl`, startTime: start, level: 'levels/avg_test_valley.bin', map, mode, mission: 'test_valley_Dom',
    timePlayed: played, result, team: 1, inSquad: false, players: 32,
    me: me ? { raw: { kills: 0, groundKills: 0, navalKills: 0, deaths: 0, assists: 0, captureZone: 0, score: 0, ...raw } } : null,
    lineup,
  };
}

test('kills: air = kills, ground = groundKills, naval = navalKills; AI, human and team kills stay raw only', () => {
  const raw = { kills: 2, groundKills: 9, navalKills: 1, humanKills: 5, aiKills: 3, aiGroundKills: 4, aiNavalKills: 6, teamKills: 7 };
  assert.deepEqual(killsOf(raw), { air: 2, ground: 9, naval: 1, total: 12 });
  assert.deepEqual(killsOf({}), { air: 0, ground: 0, naval: 0, total: 0 });
  assert.deepEqual(killsOf(null), { air: 0, ground: 0, naval: 0, total: 0 });
  const s = statsOf({ ...raw, score: 1000, assists: 2, deaths: 3, captureZone: 1, weird: Number.NaN });
  assert.equal(s.captures, 1);
  assert.equal(s.raw.aiGroundKills, 4);
  assert.equal('weird' in s.raw, false, 'non-finite counters are dropped');
  assert.equal(statsOf(null), null);
});

test('London day boundaries, winter and summer time and the clock-change days', () => {
  // Winter: London = UTC.
  assert.equal(londonDayStart(Date.UTC(2026, 11, 1, 18, 0)), Date.UTC(2026, 11, 1) / 1000);
  assert.equal(londonDayStart(Date.UTC(2026, 11, 1, 0, 0)), Date.UTC(2026, 11, 1) / 1000);
  // Summer: 00:30 BST on 1 July is 23:30 UTC on 30 June; the day began at 23:00 UTC.
  assert.equal(londonDayStart(Date.UTC(2026, 5, 30, 23, 30)), Date.UTC(2026, 5, 30, 23, 0) / 1000);
  assert.equal(londonDayStart(Date.UTC(2026, 5, 30, 22, 30)), Date.UTC(2026, 5, 29, 23, 0) / 1000);
  // Clocks go forward on 29 March 2026 (01:00 UTC): that day still began at midnight UTC.
  assert.equal(londonDayStart(Date.UTC(2026, 2, 29, 12, 0)), Date.UTC(2026, 2, 29, 0, 0) / 1000);
  // Clocks go back on 25 October 2026: that day began at 23:00 UTC the day before.
  assert.equal(londonDayStart(Date.UTC(2026, 9, 25, 12, 0)), Date.UTC(2026, 9, 24, 23, 0) / 1000);
});

test('sessions split when more than 45 minutes pass between one battle ending and the next starting', () => {
  const a = battle({ start: T0, played: 600 });
  const b = battle({ start: T0 + 600 + SESSION_GAP, played: 600 }); // exactly 45 minutes: same session
  const c = battle({ start: b.startTime + 600 + SESSION_GAP + 1, played: 300 }); // one second more: new session
  const d = battle({ start: c.startTime + 100, played: null }); // overlapping, no time recorded
  const ss = sessionsOf([a, b, c, d]);
  assert.equal(ss.length, 2);
  assert.deepEqual(ss.map((x) => x.battles.length), [2, 2]);
  assert.equal(ss[0].from, a.startTime);
  assert.equal(ss[0].to, b.startTime + 600);
  assert.equal(ss[1].to, c.startTime + 300, 'the session ends when its last battle ends');
  assert.deepEqual(inRange([a, b, c, d], 'session', T0 * 1000).map((x) => x.id), [c.id, d.id]);
});

test('ranges: today in London, rolling 7 and 30 days, all', () => {
  const nowMs = Date.UTC(2026, 6, 10, 12, 0); // 10 July, 13:00 BST
  const list = [
    battle({ start: Date.UTC(2026, 5, 1) / 1000 }), // 39 days ago
    battle({ start: Date.UTC(2026, 5, 20) / 1000 }), // 20 days ago
    battle({ start: Date.UTC(2026, 6, 5) / 1000 }), // 5 days ago
    battle({ start: Date.UTC(2026, 6, 9, 22, 30) / 1000 }), // 23:30 BST on the 9th: yesterday
    battle({ start: Date.UTC(2026, 6, 9, 23, 30) / 1000 }), // 00:30 BST on the 10th: today
  ];
  assert.equal(inRange(list, 'today', nowMs).length, 1);
  assert.equal(inRange(list, '7d', nowMs).length, 3);
  assert.equal(inRange(list, '30d', nowMs).length, 4);
  assert.equal(inRange(list, 'all', nowMs).length, 5);
});

test('overview: totals, per battle, K/D, results, records, groups, and nothing undefined or NaN', () => {
  const list = [
    battle({ start: T0, raw: { kills: 1, groundKills: 4, deaths: 2, assists: 1, captureZone: 1, score: 1500 }, result: 'success', map: 'Golden Quarry' }),
    battle({ start: T0 + 900, raw: { groundKills: 11, deaths: 3, assists: 2, score: 3700 }, result: 'fail', map: 'Golden Quarry' }),
    battle({ start: T0 + 1800, played: 1300, raw: { kills: 3, deaths: 0, score: 900 }, result: null, mode: 'ground_strike', map: 'Ladoga' }),
    battle({ start: T0 + 3600, me: false, result: null, mode: 'mystery_mode_Conq', map: 'Ladoga' }),
  ];
  const o = overview(list, 'all', (T0 + 4 * H) * 1000);
  assert.equal(o.label, 'All battles');
  assert.equal(o.battles, 4);
  assert.equal(o.from, T0);
  assert.equal(o.to, T0 + 3600);
  assert.deepEqual(o.totals.kills, { air: 4, ground: 15, naval: 0, total: 19 });
  assert.equal(o.totals.deaths, 5);
  assert.equal(o.kd, 3.8);
  assert.deepEqual(o.perBattle, { score: 2033.33, kills: 6.33, deaths: 1.67, assists: 1 });
  assert.deepEqual(o.results, { success: 1, fail: 1, notRecorded: 2 });
  assert.equal(o.timePlayed, 600 + 600 + 1300 + 600);
  const rec = Object.fromEntries(o.records.map((r) => [r.key, r]));
  assert.equal(rec.kills.value, 11);
  assert.equal(rec.kills.map, 'Golden Quarry');
  assert.equal(rec.airKills.value, 3);
  assert.equal(rec.longest.value, 1300);
  assert.equal(rec.longest.unit, 'seconds');
  assert.ok(o.records.filter((r) => r.key !== 'longest').every((r) => r.unit === 'count'));
  assert.ok(o.trend.every((p) => typeof p.map === 'string' && p.map.length > 0), 'every trend point names its map');
  assert.equal(rec.captures.value, 1);
  assert.equal(o.trend.length, 3, 'battles without your entry are left out of the trend');
  assert.deepEqual(o.byMode.map((m) => [m.mode, m.label, m.battles]), [['air_ground_Dom', 'Ground domination', 2], ['ground_strike', 'Ground strike', 1], ['mystery_mode_Conq', 'Mystery mode conquest', 1]]);
  assert.deepEqual(o.byMap.map((m) => [m.map, m.battles, m.kills]), [['Golden Quarry', 2, 16], ['Ladoga', 2, 3]]);
  assert.equal(o.sessions.length, 1);
  assert.equal(o.empty, false);
  assert.deepEqual(jsonSafe(o), []);
  assert.deepEqual(JSON.parse(JSON.stringify(o)), o);
});

test('overview: K/D is null with no deaths; an empty range is empty with nulls, not NaN', () => {
  const list = [battle({ start: T0, raw: { kills: 2, deaths: 0 } })];
  assert.equal(overview(list, 'all', T0 * 1000).kd, null);
  const e = overview(list, 'today', (T0 + 5 * 86400) * 1000);
  assert.equal(e.empty, true);
  assert.equal(e.battles, 0);
  assert.deepEqual(e.perBattle, { score: null, kills: null, deaths: null, assists: null });
  assert.equal(e.kd, null);
  assert.equal(e.from, null);
  assert.deepEqual(e.records.map((r) => [r.key, r.value, r.inRange]), [['kills', 2, undefined], ['longest', 600, undefined]], 'records are all-time even when the range is empty');
  assert.equal(e.sessions.length, 1, 'sessions are listed whatever the range');
  assert.deepEqual(jsonSafe(e), []);
  const none = overview([], 'session', T0 * 1000);
  assert.equal(none.empty, true);
  assert.equal(none.label, 'Last session');
  assert.deepEqual(jsonSafe(none), []);
});

test('overview: at most 200 trend points and 10 sessions, most recent session first', () => {
  const list = [];
  for (let k = 0; k < 250; k++) list.push(battle({ start: T0 + k * 2 * H, raw: { score: k } }));
  const o = overview(list, 'all', (T0 + 600 * H) * 1000);
  assert.equal(o.trend.length, TREND_MAX);
  assert.equal(o.trend.at(-1).score, 249);
  assert.equal(o.trend[0].score, 50);
  assert.equal(o.sessions.length, SESSIONS_MAX);
  assert.equal(o.sessions[0].from, list.at(-1).startTime);
  assert.ok(o.sessions[0].from > o.sessions[1].from);
});

test('vehicles: battles where each vehicle was in the line-up, most first, with the fixed note', () => {
  const lu = (...ids) => ids.map((v) => ({ vehicle: v, type: 'tank', rank: 7 }));
  const list = [
    battle({ start: T0, raw: { groundKills: 2, deaths: 1, score: 500 }, lineup: lu('test_tank_a', 'test_tank_b') }),
    battle({ start: T0 + H, raw: { groundKills: 1, deaths: 2, score: 300 }, lineup: lu('test_tank_a', 'test_tank_a') }),
    battle({ start: T0 + 2 * H, me: false, lineup: lu('test_tank_c') }),
  ];
  const v = vehicles(list, 'all', T0 * 1000);
  assert.equal(v.note, VEHICLES_NOTE);
  assert.equal(v.note, "Battles where this vehicle was in your line-up. The replay doesn't say which vehicle made each kill.");
  assert.deepEqual(v.items.map((x) => [x.vehicle, x.battles, x.kills, x.deaths, x.score]), [['test_tank_a', 2, 3, 3, 800], ['test_tank_c', 1, 0, 0, 0], ['test_tank_b', 1, 2, 1, 500]]);
  assert.equal(v.items[0].label, 'Test Tank A');
  assert.equal(v.items[0].lastSeen, T0 + H);
  assert.deepEqual(jsonSafe(v), []);
});

test('export rows: the server\'s columns in order, newest first, ISO times, line-up joined', () => {
  const list = [
    battle({ start: T0, raw: { kills: 1, groundKills: 2, score: 700 }, lineup: [{ vehicle: 'test_tank_a' }, { vehicle: 'test_tank_b' }] }),
    battle({ start: T0 + H, me: false, result: null }),
  ];
  const rows = exportRows(list, 'all', T0 * 1000).reverse();
  assert.deepEqual(Object.keys(rows[0]), [...EXPORT_COLUMNS]);
  assert.equal(rows[0].startTime, '2026-12-01T18:00:00.000Z');
  assert.equal(rows[0].lineup, 'test_tank_a | test_tank_b');
  assert.equal(rows[0].killsTotal, 3);
  assert.equal(rows[1].score, null);
  assert.equal(rows[1].result, null);
  assert.deepEqual(jsonSafe(rows), []);
});

test('summary: the owner\'s own numbers only', () => {
  assert.deepEqual(summary([], T0 * 1000, 'APP'), { app: 'APP', headline: 'No battles yet', items: [] });
  const list = [battle({ start: T0, raw: { kills: 1, groundKills: 5, deaths: 1 }, map: 'Golden Quarry' })];
  const s = summary(list, (T0 + H) * 1000, 'APP');
  assert.equal(s.headline, 'Last battle: 6 kills, 1 death on Golden Quarry');
  assert.deepEqual(s.items, [
    { label: 'Today', value: '1 battle' }, { label: 'Last session', value: '1 battle' },
    { label: 'K/D (7 days)', value: '6' }, { label: 'Battles', value: '1' },
  ]);
  const noDeaths = summary([battle({ start: T0, raw: { kills: 2 } })], T0 * 1000, 'APP');
  assert.equal(noDeaths.items[2].value, 'No deaths');
  assert.deepEqual(jsonSafe(s), []);
});

test('matchRow: null-safe and labelled', () => {
  const r = matchRow({ ...battle({ me: false, played: null, result: 'something else' }), team: null, lineup: [{ vehicle: 'ussr_t_80bvm', type: null }] });
  assert.equal(r.timePlayed, null);
  assert.equal(r.result, null);
  assert.equal(r.me, null);
  assert.deepEqual(r.lineup, [{ vehicle: 'ussr_t_80bvm', label: 'USSR T 80BVM', type: null, rank: null }]);
  assert.deepEqual(jsonSafe(r), []);
});

test('labels: maps from readable locNames or tidied levels; modes only named when checked; vehicles tidied', () => {
  assert.equal(levelLabel('levels/avg_golden_quarry.bin'), 'Golden Quarry');
  assert.equal(levelLabel('levels/air_ladoga.bin'), 'Ladoga');
  assert.equal(levelLabel('levels/arcade_mediterranean.bin'), 'Mediterranean');
  assert.equal(levelLabel('levels/honolulu.bin'), 'Honolulu');
  assert.equal(levelLabel(''), 'Unknown map');
  assert.equal(mapLabel('missions/_Dom;golden_quarry/name', 'levels/avg_golden_quarry.bin'), 'Golden Quarry');
  assert.equal(mapLabel('Test Valley Proving Ground', 'levels/avg_whatever.bin'), 'Test Valley Proving Ground');
  assert.equal(mapLabel('golden_quarry', 'levels/avg_golden_quarry.bin'), 'Golden Quarry', 'a bare key is not readable text');
  assert.equal(isReadableName('Карьер'), true);
  assert.equal(isReadableName('123'), false);
  assert.equal(modeLabel('air_ground_Dom'), 'Ground domination');
  assert.equal(modeLabel('air_ground_Conq'), 'Ground conquest');
  assert.equal(modeLabel('air_ground_Bttl'), 'Ground battle');
  assert.equal(modeLabel('ground_strike'), 'Ground strike');
  assert.equal(modeLabel('air_conq'), 'Air conquest');
  assert.equal(modeLabel('base_dom'), 'Base domination');
  assert.equal(modeLabel('naval_mystery'), 'Naval mystery');
  assert.equal(modeLabel(''), 'Unknown mode');
  assert.equal(vehicleLabel('f_16c_block_50'), 'F 16C Block 50');
  assert.equal(vehicleLabel('us_m1a1_abrams'), 'US M1A1 Abrams');
  assert.equal(vehicleLabel('ussr_pantsyr_s1'), 'USSR Pantsyr S1');
  assert.equal(vehicleLabel(''), 'Unknown vehicle');
  assert.equal(modeLabel('__proto__'), 'Proto');
});

test('records are your best ever whatever the range, with the range\'s own best underneath when smaller (the "4,788 is my best?" mix-up)', () => {
  const old = battle({ start: T0 - 40 * 86400, map: 'Honolulu', played: 1800, raw: { score: 9563, kills: 25, deaths: 1 } });
  const recent = battle({ start: T0, map: 'Soviet Range', played: 900, raw: { score: 4788, kills: 6, deaths: 2 } });
  const recentAssists = battle({ start: T0 + 3600, raw: { score: 100, assists: 5, deaths: 1 } });
  const all = [old, recent, recentAssists];
  const week = overview(all, '7d', (T0 + 7200) * 1000);
  const rec = Object.fromEntries(week.records.map((r) => [r.key, r]));
  assert.equal(rec.score.value, 9563, 'the record is the best ever, not the best this week');
  assert.equal(rec.score.map, 'Honolulu');
  assert.deepEqual(rec.score.inRange, { value: 4788, matchId: recent.id, startTime: recent.startTime, map: 'Soviet Range' });
  assert.equal(rec.kills.value, 25);
  assert.equal(rec.kills.inRange.value, 6);
  assert.equal(rec.longest.value, 1800);
  assert.equal(rec.longest.inRange.value, 900);
  assert.equal(rec.assists.inRange, undefined, 'nothing underneath when the range holds the best ever');
  const ever = overview(all, 'all', (T0 + 7200) * 1000);
  assert.deepEqual(ever.records, week.records.map(({ inRange, ...r }) => r), 'same records on every range');
  assert.ok(ever.records.every((r) => !('inRange' in r)), 'never on "all"');
  assert.deepEqual(JSON.parse(JSON.stringify(week)), week);
});

test('records: most kills and most air (or ground) kills from the same battle show once, not twice', () => {
  const air = battle({ start: T0, map: 'Honolulu', raw: { score: 9563, kills: 72, deaths: 5 } });
  const ground = battle({ start: T0 + 3600, map: 'Sector Montmedy', raw: { score: 7141, groundKills: 46, deaths: 1 } });
  const o = overview([air, ground], 'all', (T0 + 7200) * 1000);
  const keys = o.records.map((r) => r.key);
  assert.ok(!keys.includes('airKills'), 'the repeat is gone');
  assert.ok(keys.includes('groundKills'), 'a different battle stays');
  const kills = o.records.find((r) => r.key === 'kills');
  assert.equal(kills.value, 72);
  assert.equal(kills.label, 'Most kills in one battle, all air');
  const mixed = battle({ start: T0 + 7200, raw: { kills: 40, groundKills: 40, deaths: 1 } });
  const m = overview([air, ground, mixed], 'all', (T0 + 9000) * 1000);
  assert.deepEqual(m.records.filter((r) => /Kills$|^kills$/.test(r.key)).map((r) => [r.key, r.label, r.value]),
    [['kills', 'Most kills in one battle', 80], ['groundKills', 'Most ground kills in one battle', 46], ['airKills', 'Most air kills in one battle', 72]], 'mixed kills keep every card');
});

test('sessions: best and average score per battle beside the totals, so a session never out-scores a record', () => {
  const list = [
    battle({ start: T0, raw: { score: 9563, kills: 10, deaths: 1 } }),
    battle({ start: T0 + 900, raw: { score: 4000, kills: 2, deaths: 3 } }),
    battle({ start: T0 + 1800, raw: { score: 2000, kills: 1, deaths: 1 } }),
    battle({ start: T0 + 2700, me: false }),
  ];
  const [s] = overview(list, 'all', (T0 + 4 * H) * 1000).sessions;
  assert.equal(s.battles, 4);
  assert.equal(s.score, 15563, 'the total stays in the API');
  assert.equal(s.bestScore, 9563);
  assert.equal(s.avgScore, 5188, 'averaged over the battles you were in');
  const [none] = overview([battle({ start: T0, me: false })], 'all', (T0 + H) * 1000).sessions;
  assert.equal(none.bestScore, null);
  assert.equal(none.avgScore, null);
});

test('records leave out battles with more than 32 players (the 64-player night ones), which still count everywhere else', () => {
  const big = { ...battle({ start: T0, map: 'Honolulu', raw: { score: 9563, kills: 72, deaths: 5 } }), players: 64 };
  const normal = battle({ start: T0 + 3600, map: 'Soviet Range', raw: { score: 4788, groundKills: 11, deaths: 2 } });
  const o = overview([big, normal], 'all', (T0 + 7200) * 1000);
  const rec = Object.fromEntries(o.records.map((r) => [r.key, r]));
  assert.equal(rec.score.value, 4788);
  assert.equal(rec.score.map, 'Soviet Range');
  assert.equal(rec.kills.value, 11);
  assert.equal(rec.airKills, undefined, 'the 72 air kills were all in the big battle');
  assert.equal(o.recordsSkipped, 1);
  assert.equal(o.battles, 2, 'the big battle still counts');
  assert.equal(o.totals.score, 9563 + 4788);
  assert.equal(o.trend.length, 2);
  const week = overview([big, normal], '7d', (T0 + 7200) * 1000);
  assert.ok(week.records.every((r) => !r.inRange), 'the range\'s best skips it too');
  assert.equal(overview([normal], 'all', (T0 + 7200) * 1000).recordsSkipped, 0);
});
