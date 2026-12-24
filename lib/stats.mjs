// Statistics, worked out from stored battles. Pure functions: no database, no clock of their own
// (callers pass `nowMs`). Every number that leaves here is finite; anything missing is null.
//
// A battle, as the store hands it over:
//   { id, file, startTime, level, map, mode, mission, timePlayed, result, team, inSquad, players,
//     me: { raw: { [counter]: number } } | null, lineup: [{ vehicle, type, rank }] }

import { modeLabel, vehicleLabel } from './labels.mjs';

export const SESSION_GAP = 45 * 60; // seconds between one battle's end and the next start
export const TREND_MAX = 200;
export const SESSIONS_MAX = 10;
/** Battles with more players than this (the 64-player night battles) score far higher than normal ones, so
 *  records leave them out. They still count everywhere else. */
export const RECORDS_MAX_PLAYERS = 32;
const inRecords = (b) => !(num(b.players) > RECORDS_MAX_PLAYERS);
export const RANGES = Object.freeze(['session', 'today', '7d', '30d', 'all']);
export const RANGE_LABELS = Object.freeze({ session: 'Last session', today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All battles' });
export const VEHICLES_NOTE = "Battles where this vehicle was in your line-up. The replay doesn't say which vehicle made each kill.";
const TIME_ZONE = 'Europe/London';
const DAY = 86400;

/** A finite number, else `fallback`. */
export const num = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const round2 = (v) => Math.round(v * 100) / 100;
const ratio = (a, b) => (b > 0 ? round2(a / b) : null);

// ---------------------------------------------------------------------------------------------
// Kill counters (see "Kill counters" in docs/api.md for how this mapping was checked):
// air = kills, ground = groundKills, naval = navalKills, total = their sum. The AI counters
// (aiKills, aiGroundKills, aiNavalKills), humanKills and teamKills stay in `raw` only.

/** -> Kills from the game's raw counters. */
export function killsOf(raw) {
  const air = num(raw?.kills);
  const ground = num(raw?.groundKills);
  const naval = num(raw?.navalKills);
  return { air, ground, naval, total: air + ground + naval };
}

/** -> MyStats from the game's raw counters (or null). */
export function statsOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const clean = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v;
  return { score: num(raw.score), kills: killsOf(raw), assists: num(raw.assists), deaths: num(raw.deaths), captures: num(raw.captureZone), raw: clean };
}

// ---------------------------------------------------------------------------------------------
// Time

const londonParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** London's offset from UTC at `ms`, in milliseconds (0 in winter, 3 600 000 in summer). */
function londonOffset(ms) {
  const p = Object.fromEntries(londonParts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return wall - Math.floor(ms / 1000) * 1000;
}

/** Unix seconds of midnight in London on the day containing `ms`. */
export function londonDayStart(ms) {
  const p = Object.fromEntries(londonParts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const midnightWall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  let t = midnightWall - londonOffset(midnightWall);
  t = midnightWall - londonOffset(t); // settle across a clock change
  return Math.floor(t / 1000);
}

/** The end of a battle (start + time played), Unix seconds. */
export const endOf = (b) => b.startTime + Math.max(0, Math.round(num(b.timePlayed)));

/** Battles (chronological) -> sessions (chronological): [{ from, to, battles: [...] }]. */
export function sessionsOf(battles) {
  const out = [];
  let cur = null;
  for (const b of battles) {
    if (cur && b.startTime - cur.to <= SESSION_GAP) {
      cur.battles.push(b);
      cur.to = Math.max(cur.to, endOf(b));
    } else {
      cur = { from: b.startTime, to: endOf(b), battles: [b] };
      out.push(cur);
    }
  }
  return out;
}

/** The battles (chronological) in `range`. Unknown ranges are treated as 'all'. */
export function inRange(battles, range, nowMs) {
  const nowS = Math.floor(nowMs / 1000);
  if (range === 'session') return sessionsOf(battles).at(-1)?.battles ?? [];
  if (range === 'today') { const from = londonDayStart(nowMs); return battles.filter((b) => b.startTime >= from); }
  if (range === '7d') return battles.filter((b) => b.startTime >= nowS - 7 * DAY);
  if (range === '30d') return battles.filter((b) => b.startTime >= nowS - 30 * DAY);
  return battles;
}

const rangeKey = (range) => (RANGES.includes(range) ? range : 'all');

// ---------------------------------------------------------------------------------------------
// Rows

/** A stored battle -> MatchRow. */
export function matchRow(b) {
  return {
    id: b.id,
    startTime: b.startTime,
    file: b.file,
    map: b.map,
    level: b.level,
    mode: b.mode,
    modeLabel: modeLabel(b.mode),
    mission: b.mission,
    timePlayed: b.timePlayed === null || b.timePlayed === undefined ? null : Math.round(num(b.timePlayed)),
    result: b.result === 'success' || b.result === 'fail' ? b.result : null,
    team: Number.isFinite(b.team) ? b.team : null,
    inSquad: Boolean(b.inSquad),
    players: num(b.players),
    me: b.me ? statsOf(b.me.raw) : null,
    lineup: (b.lineup ?? []).map((v) => ({ vehicle: v.vehicle, label: vehicleLabel(v.vehicle), type: v.type ?? null, rank: Number.isFinite(v.rank) ? v.rank : null })),
  };
}

const mine = (b) => (b.me ? statsOf(b.me.raw) : null);

// ---------------------------------------------------------------------------------------------
// Overview

function group(list, keyOf, extra) {
  const map = new Map();
  for (const b of list) {
    const key = keyOf(b);
    let g = map.get(key);
    if (!g) { g = { ...extra(b), battles: 0, kills: 0, deaths: 0, score: 0 }; map.set(key, g); }
    const s = mine(b);
    g.battles++;
    if (s) { g.kills += s.kills.total; g.deaths += s.deaths; g.score += s.score; }
  }
  return [...map.values()];
}

const RECORDS = [
  ['score', 'Best score in one battle', (s) => s.score],
  ['kills', 'Most kills in one battle', (s) => s.kills.total],
  ['groundKills', 'Most ground kills in one battle', (s) => s.kills.ground],
  ['airKills', 'Most air kills in one battle', (s) => s.kills.air],
  ['assists', 'Most assists in one battle', (s) => s.assists],
  ['captures', 'Most captures in one battle', (s) => s.captures],
];

/** The best battle for each record (value > 0 only), plus the longest battle. */
function recordsOf(battles) {
  const records = [];
  for (const [rkey, label, value] of RECORDS) {
    let best = null;
    for (const b of battles) {
      const s = mine(b);
      if (s && value(s) > 0 && (!best || value(s) > best.value)) best = { key: rkey, label, unit: 'count', value: value(s), matchId: b.id, startTime: b.startTime, map: b.map };
    }
    if (best) records.push(best);
  }
  let longest = null;
  for (const b of battles) {
    const t = Math.round(num(b.timePlayed));
    if (t > 0 && (!longest || t > longest.value)) longest = { key: 'longest', label: 'Longest battle', unit: 'seconds', value: t, matchId: b.id, startTime: b.startTime, map: b.map };
  }
  if (longest) records.push(longest);
  return records;
}

// A session report only totals a counter if that counter is present in every
// replay. Older imports sometimes lack the recorder or individual counters.
export function sessionReport({ battles, to }, nowMs) {
  const results = { success: 0, fail: 0, notRecorded: 0 };
  const complete = (value) => {
    let total = 0;
    for (const battle of battles) {
      const amount = value(battle);
      if (!Number.isFinite(amount)) return null;
      total += amount;
    }
    return Number.isFinite(total) ? total : null;
  };
  for (const b of battles) {
    if (b.result === 'success' || b.result === 'fail') results[b.result]++;
    else results.notRecorded++;
  }
  const played = complete((b) => b.timePlayed >= 0 ? b.timePlayed : null);
  const count = (key) => complete((b) => b.me?.raw?.[key]);
  const kills = complete((b) => {
    const raw = b.me?.raw;
    if (![raw?.kills, raw?.groundKills, raw?.navalKills].every(Number.isFinite)) return null;
    return killsOf(raw).total;
  });
  const deaths = count('deaths');
  const score = count('score');
  const assists = count('assists');
  return {
    // A later replay can still extend this session. Unknown length means no inferred finish.
    settled: played === null ? null : Math.floor(nowMs / 1000) - to > SESSION_GAP,
    played, results, kills, deaths, assists, captures: count('captureZone'),
    assistsPerBattle: assists === null ? null : ratio(assists, battles.length),
    kd: kills === null ? null : ratio(kills, deaths),
    killsPerBattle: kills === null ? null : ratio(kills, battles.length),
    scorePerBattle: score === null ? null : ratio(score, battles.length),
  };
}

/** -> Overview for `range` over all stored battles (chronological). Records ignore the range. */
export function overview(all, range, nowMs) {
  const key = rangeKey(range);
  const list = inRange(all, key, nowMs);
  const totals = { score: 0, kills: { air: 0, ground: 0, naval: 0, total: 0 }, assists: 0, deaths: 0, captures: 0 };
  const results = { success: 0, fail: 0, notRecorded: 0 };
  let timePlayed = 0;
  let withMe = 0;
  for (const b of list) {
    timePlayed += Math.max(0, Math.round(num(b.timePlayed)));
    if (b.result === 'success') results.success++;
    else if (b.result === 'fail') results.fail++;
    else results.notRecorded++;
    const s = mine(b);
    if (!s) continue;
    withMe++;
    totals.score += s.score;
    for (const k of ['air', 'ground', 'naval', 'total']) totals.kills[k] += s.kills[k];
    totals.assists += s.assists;
    totals.deaths += s.deaths;
    totals.captures += s.captures;
  }

  // Records are always your best ever, whatever the range. When a shorter range is picked, each
  // one also carries the best inside that range when that's a smaller one, so you see both.
  const records = recordsOf(all.filter(inRecords));
  if (key !== 'all') {
    const inside = new Map(recordsOf(list.filter(inRecords)).map((r) => [r.key, r]));
    for (const r of records) {
      const w = inside.get(r.key);
      if (w && w.value < r.value) r.inRange = { value: w.value, matchId: w.matchId, startTime: w.startTime, map: w.map };
    }
  }
  // When your most kills were all one kind, "most air kills" (or ground) would repeat the same
  // battle and number: show it once, as "Most kills in one battle, all air".
  const most = records.find((r) => r.key === 'kills');
  for (const [k, word] of [['airKills', 'air'], ['groundKills', 'ground']]) {
    const i = records.findIndex((r) => r.key === k);
    if (most && i >= 0 && records[i].matchId === most.matchId && records[i].value === most.value) {
      most.label = `Most kills in one battle, all ${word}`;
      records.splice(i, 1);
    }
  }

  const trend = list.filter((b) => b.me).slice(-TREND_MAX).map((b) => {
    const s = mine(b);
    return { matchId: b.id, startTime: b.startTime, map: b.map, score: s.score, kills: s.kills.total, deaths: s.deaths };
  });

  const byOrder = (a, b) => b.battles - a.battles || (a.label ?? a.map).localeCompare(b.label ?? b.map);
  const byMode = group(list, (b) => b.mode, (b) => ({ mode: b.mode, label: modeLabel(b.mode) })).sort(byOrder);
  const byMap = group(list, (b) => b.map, (b) => ({ map: b.map })).sort(byOrder);

  const sessions = sessionsOf(all).slice(-SESSIONS_MAX).reverse().map((ss) => {
    const g = group(ss.battles, () => 0, () => ({}))[0];
    // Score as your best battle and the average per battle, so no number here can beat a record
    // (a whole evening added up read as "a higher score than my best"). score stays the total.
    const scores = ss.battles.map(mine).filter(Boolean).map((s) => s.score);
    const bestScore = scores.length ? Math.max(...scores) : null;
    const avgScore = scores.length ? Math.round(g.score / scores.length) : null;
    return { from: ss.from, to: ss.to, battles: g.battles, kills: g.kills, deaths: g.deaths, score: g.score, bestScore, avgScore, report: sessionReport(ss, nowMs) };
  });

  return {
    range: key,
    label: RANGE_LABELS[key],
    from: list.length ? list[0].startTime : null,
    to: list.length ? list.at(-1).startTime : null,
    battles: list.length,
    timePlayed,
    totals,
    perBattle: {
      score: withMe ? round2(totals.score / withMe) : null,
      kills: withMe ? round2(totals.kills.total / withMe) : null,
      deaths: withMe ? round2(totals.deaths / withMe) : null,
      assists: withMe ? round2(totals.assists / withMe) : null,
    },
    kd: ratio(totals.kills.total, totals.deaths),
    results,
    records,
    recordsSkipped: all.filter((b) => !inRecords(b)).length,
    trend,
    byMode,
    byMap,
    sessions,
    empty: list.length === 0,
  };
}

// ---------------------------------------------------------------------------------------------
// Vehicles, export, summary

/** -> Vehicles for `range`. */
export function vehicles(all, range, nowMs) {
  const key = rangeKey(range);
  const map = new Map();
  for (const b of inRange(all, key, nowMs)) {
    const s = mine(b);
    const seen = new Set();
    for (const v of b.lineup ?? []) {
      if (typeof v.vehicle !== 'string' || seen.has(v.vehicle)) continue;
      seen.add(v.vehicle);
      let it = map.get(v.vehicle);
      if (!it) { it = { vehicle: v.vehicle, label: vehicleLabel(v.vehicle), type: null, battles: 0, lastSeen: 0, score: 0, kills: 0, deaths: 0 }; map.set(v.vehicle, it); }
      it.battles++;
      if (b.startTime >= it.lastSeen) { it.lastSeen = b.startTime; if (v.type) it.type = v.type; }
      if (!it.type && v.type) it.type = v.type;
      if (s) { it.score += s.score; it.kills += s.kills.total; it.deaths += s.deaths; }
    }
  }
  const items = [...map.values()].sort((a, b) => b.battles - a.battles || b.lastSeen - a.lastSeen || a.vehicle.localeCompare(b.vehicle));
  return { range: key, label: RANGE_LABELS[key], note: VEHICLES_NOTE, items };
}

/** -> [ExportRow], newest first (as the match list). */
export function exportRows(all, range, nowMs) {
  return [...inRange(all, rangeKey(range), nowMs)].reverse().map((b) => {
    const r = matchRow(b);
    const s = r.me;
    return {
      startTime: new Date(r.startTime * 1000).toISOString(),
      file: r.file, map: r.map, mode: r.mode, mission: r.mission, result: r.result, timePlayed: r.timePlayed, team: r.team, inSquad: r.inSquad,
      score: s ? s.score : null,
      killsTotal: s ? s.kills.total : null,
      killsAir: s ? s.kills.air : null,
      killsGround: s ? s.kills.ground : null,
      killsNaval: s ? s.kills.naval : null,
      assists: s ? s.assists : null,
      deaths: s ? s.deaths : null,
      captures: s ? s.captures : null,
      lineup: r.lineup.map((v) => v.vehicle).join(' | '),
    };
  });
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** -> Summary for the hub. Only the owner's own numbers; nothing about other players. */
export function summary(all, nowMs, app) {
  if (!all.length) return { app, headline: 'No battles yet', items: [] };
  const last = all.at(-1);
  const s = mine(last);
  const headline = s
    ? `Last battle: ${plural(s.kills.total, 'kill')}, ${plural(s.deaths, 'death')} on ${last.map}`
    : `Last battle on ${last.map}`;
  const today = inRange(all, 'today', nowMs).length;
  const week = overview(all, '7d', nowMs);
  const session = inRange(all, 'session', nowMs);
  let kd = '-';
  if (week.battles) kd = week.kd !== null ? String(week.kd) : (week.totals.kills.total > 0 ? 'No deaths' : '-');
  return {
    app,
    headline,
    items: [
      { label: 'Today', value: plural(today, 'battle') },
      { label: 'Last session', value: plural(session.length, 'battle') },
      { label: 'K/D (7 days)', value: kd },
      { label: 'Battles', value: String(all.length) },
    ],
  };
}
