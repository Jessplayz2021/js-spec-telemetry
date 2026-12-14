// A stand-in for lib/backend.mjs, for developing and testing the page without real replays.
// fakeBackend() returns an object with the backend's methods (docs/api.md, "The backend object"),
// each returning shape-correct, made-up data: invented maps, vehicles and player names, a fixed
// seed so every run is the same. Nothing here reads a file or the network.

const DAY = 86400;
const SESSION_GAP = 45 * 60;

const MAPS = ['Amber Ridge', 'Cinder Valley', 'Frost Harbour', 'Saltmarsh Crossing', 'Old Quarry Works', 'Kestrel Plateau', 'Ironbridge', 'Willow Delta'];
const MODES = [
  { mode: 'air_ground_Dom', label: 'Ground domination' },
  { mode: 'air_ground_Conq', label: 'Ground conquest' },
  { mode: 'air_ground_Bttl', label: 'Ground battle' },
  { mode: 'air_Dom', label: 'Air domination' },
];
const VEHICLES = [
  { vehicle: 'tank_falcon_mk2', label: 'Falcon Mk II', type: 'medium_tank', rank: 4 },
  { vehicle: 'tank_bulwark_a', label: 'Bulwark A', type: 'heavy_tank', rank: 4 },
  { vehicle: 'tank_lynx_spg', label: 'Lynx SPG', type: 'tank_destroyer', rank: 4 },
  { vehicle: 'tank_wasp_aa', label: 'Wasp AA', type: 'spaa', rank: 3 },
  { vehicle: 'plane_harrier_c', label: 'Harrier C', type: 'fighter', rank: 4 },
  { vehicle: 'plane_osprey_b', label: 'Osprey B', type: 'attacker', rank: 3 },
  { vehicle: 'tank_mole_t', label: 'Mole T', type: 'light_tank', rank: 3 },
];
const SYLLABLES = ['ka', 'ro', 'vin', 'tel', 'mar', 'zu', 'quil', 'pen', 'dor', 'ash', 'lyn', 'bek', 'so', 'rix', 'nel'];
const RAW_NAMES = ['kills', 'groundKills', 'navalKills', 'humanKills', 'aiKills', 'aiGroundKills', 'aiNavalKills', 'assists',
  'deaths', 'captureZone', 'damageZone', 'score', 'awardDamage', 'missileEvades', 'shipKills', 'supportKills'];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const londonDay = (sec) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(sec * 1000));
const end = (m) => m.startTime + (m.timePlayed ?? 0);
const killsOf = (me) => me?.kills.total ?? 0;

function makeName(rand) {
  const n = 2 + Math.floor(rand() * 2);
  let s = '';
  for (let i = 0; i < n; i++) s += SYLLABLES[Math.floor(rand() * SYLLABLES.length)];
  return `${s[0].toUpperCase()}${s.slice(1)}${rand() < 0.4 ? `_${Math.floor(rand() * 99)}` : ''}`;
}

function generate({ nowSec, count, seed }) {
  const rand = rng(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const out = [];
  // Work backwards from 25 minutes ago in sessions of 2-7 battles, a few hours to a day or two apart.
  let t = nowSec - 25 * 60;
  let id = count;
  while (out.length < count) {
    const inSession = Math.min(int(2, 7), count - out.length);
    for (let i = 0; i < inSession; i++) {
      const timePlayed = int(320, 1500);
      const startTime = t - timePlayed;
      t = startTime - int(60, 900);
      const mode = rand() < 0.8 ? MODES[int(0, 2)] : MODES[3];
      const map = pick(MAPS);
      const ground = mode.mode === 'air_Dom' ? 0 : Math.max(0, Math.round(rand() * 6 - 1));
      const air = Math.max(0, Math.round(rand() * (mode.mode === 'air_Dom' ? 5 : 1.6) - 0.6));
      const deaths = int(mode.mode === 'air_Dom' ? 0 : 1, 4);
      const assists = int(0, 3);
      const captures = mode.mode === 'air_Dom' ? 0 : int(0, 3);
      const kills = { air, ground, naval: 0, total: air + ground };
      const score = Math.round(kills.total * 220 + assists * 90 + captures * 160 + rand() * 600);
      const r = rand();
      const result = r < 0.43 ? 'success' : r < 0.75 ? 'fail' : null;
      const raw = Object.fromEntries(RAW_NAMES.map((n) => [n, 0]));
      Object.assign(raw, { kills: air, groundKills: ground, humanKills: kills.total, assists, deaths, captureZone: captures, score, damageZone: int(0, 2), awardDamage: int(0, 900) });
      const lineup = [...new Set(Array.from({ length: int(1, 4) }, () => pick(mode.mode === 'air_Dom' ? VEHICLES.filter((v) => v.type === 'fighter' || v.type === 'attacker') : VEHICLES)))]
        .map(({ vehicle, label, type, rank }) => ({ vehicle, label, type, rank }));
      const d = new Date(startTime * 1000);
      const p2 = (n) => String(n).padStart(2, '0');
      out.push({
        id: id--,
        startTime,
        file: `#${d.getUTCFullYear()}.${p2(d.getUTCMonth() + 1)}.${p2(d.getUTCDate())} ${p2(d.getUTCHours())}.${p2(d.getUTCMinutes())}.${p2(d.getUTCSeconds())}.wrpl`,
        map,
        level: `levels/${map.toLowerCase().replace(/\s+/g, '_')}.bin`,
        mode: mode.mode,
        modeLabel: mode.label,
        mission: `${map.toLowerCase().replace(/\s+/g, '_')}_${mode.mode.replace('air_ground_', '').toLowerCase()}`,
        timePlayed,
        result,
        team: int(1, 2),
        inSquad: rand() < 0.3,
        players: int(16, 32),
        me: { score, kills, assists, deaths, captures, raw },
        lineup,
        timeLimit: 1500,
        scoreLimit: mode.mode === 'air_Dom' ? null : 25000,
        environment: pick(['day', 'evening', 'morning', null]),
        weather: pick(['clear', 'cloudy', 'hazy', null]),
        gameVersion: 2.43,
        seed: int(1, 1e9),
      });
    }
    t -= int(3 * 3600, 40 * 3600);
    // Sessions start in the evening (UTC, close enough to UK time for made-up data).
    const d = new Date(t * 1000);
    if (d.getUTCHours() < 17) t = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - 1, 22, int(0, 59)) / 1000);
  }
  return out; // newest first
}

function sessionsOf(chrono) {
  const runs = [];
  for (const m of chrono) {
    const last = runs.at(-1);
    if (last && m.startTime - end(last.at(-1)) <= SESSION_GAP) last.push(m);
    else runs.push([m]);
  }
  return runs;
}

const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const per = (total, n) => (n ? Math.round((total / n) * 100) / 100 : null);

export function fakeBackend({ now = () => Date.now(), count = 140, seed = 7, demo = false } = {}) {
  const nowSec = () => Math.floor(now() / 1000);
  const all = generate({ nowSec: nowSec(), count, seed }); // newest first
  const chrono = [...all].reverse();

  function inRange(range) {
    const n = nowSec();
    if (range === 'all') return chrono;
    if (range === 'session') return sessionsOf(chrono).at(-1) ?? [];
    if (range === 'today') return chrono.filter((m) => londonDay(m.startTime) === londonDay(n));
    const days = range === '30d' ? 30 : 7;
    return chrono.filter((m) => m.startTime >= n - days * DAY);
  }
  const label = (range) => ({ session: 'Last session', today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All battles' })[range];
  const row = ({ seed: _s, timeLimit: _a, scoreLimit: _b, environment: _c, weather: _d, gameVersion: _e, ...r }) => r;

  function groupBy(list, key) {
    const map = new Map();
    for (const m of list) {
      const k = key(m);
      map.set(k, [...(map.get(k) ?? []), m]);
    }
    return [...map];
  }

  return {
    status() {
      return {
        demo,
        folder: demo ? null : 'C:\\Users\\Example\\AppData\\Local\\WarThunder\\Replays',
        folderFound: !demo,
        watching: !demo,
        lastScan: nowSec() - 40,
        battles: all.length,
        pending: 1,
        skipped: [
          { file: '#2026.11.30 21.14.02.wrpl', reason: 'The file ends early (truncated) and hasn\'t changed for 24 hours.', at: nowSec() - 3 * DAY },
          { file: '#2026.11.02 18.40.51.wrpl', reason: 'Too big: over 64 MB.', at: nowSec() - 20 * DAY },
        ],
        parserVersion: '1.4.0',
        firstBattle: chrono[0]?.startTime ?? null,
        lastBattle: all[0]?.startTime ?? null,
      };
    },

    overview({ range = '7d' } = {}) {
      const list = inRange(range);
      const kills = { air: sum(list, (m) => m.me.kills.air), ground: sum(list, (m) => m.me.kills.ground), naval: 0, total: sum(list, (m) => killsOf(m.me)) };
      const deaths = sum(list, (m) => m.me.deaths);
      const score = sum(list, (m) => m.me.score);
      const assists = sum(list, (m) => m.me.assists);
      const best = (key, lab, f) => {
        const top = [...list].sort((a, b) => f(b) - f(a) || b.startTime - a.startTime)[0];
        return top && f(top) > 0 ? { key, label: lab, unit: key === 'longest' ? 'seconds' : 'count', value: f(top), matchId: top.id, startTime: top.startTime, map: top.map } : null;
      };
      const agg = (ms) => ({ battles: ms.length, kills: sum(ms, (m) => killsOf(m.me)), deaths: sum(ms, (m) => m.me.deaths), score: sum(ms, (m) => m.me.score) });
      return {
        range,
        label: label(range),
        from: list[0]?.startTime ?? null,
        to: list.at(-1)?.startTime ?? null,
        battles: list.length,
        timePlayed: sum(list, (m) => m.timePlayed ?? 0),
        totals: { score, kills, assists, deaths, captures: sum(list, (m) => m.me.captures) },
        perBattle: { score: per(score, list.length), kills: per(kills.total, list.length), deaths: per(deaths, list.length), assists: per(assists, list.length) },
        kd: deaths ? Math.round((kills.total / deaths) * 100) / 100 : null,
        results: { success: list.filter((m) => m.result === 'success').length, fail: list.filter((m) => m.result === 'fail').length, notRecorded: list.filter((m) => m.result === null).length },
        recordsSkipped: 0,
        records: [
          best('score', 'Best score in one battle', (m) => m.me.score),
          best('kills', 'Most kills in one battle', (m) => killsOf(m.me)),
          best('groundKills', 'Most ground kills in one battle', (m) => m.me.kills.ground),
          best('airKills', 'Most air kills in one battle', (m) => m.me.kills.air),
          best('assists', 'Most assists in one battle', (m) => m.me.assists),
          best('captures', 'Most captures in one battle', (m) => m.me.captures),
          best('longest', 'Longest battle', (m) => m.timePlayed ?? 0),
        ].filter(Boolean),
        trend: list.slice(-200).map((m) => ({ matchId: m.id, startTime: m.startTime, map: m.map, score: m.me.score, kills: killsOf(m.me), deaths: m.me.deaths })),
        byMode: groupBy(list, (m) => m.mode).map(([mode, ms]) => ({ mode, label: ms[0].modeLabel, ...agg(ms) })).sort((a, b) => b.battles - a.battles),
        byMap: groupBy(list, (m) => m.map).map(([map, ms]) => ({ map, ...agg(ms) })).sort((a, b) => b.battles - a.battles),
        sessions: sessionsOf(chrono).reverse().slice(0, 10).map((ms) => ({ from: ms[0].startTime, to: end(ms.at(-1)), ...agg(ms), bestScore: Math.max(...ms.map((m) => m.me.score)), avgScore: Math.round(sum(ms, (m) => m.me.score) / ms.length) })),
        empty: list.length === 0,
      };
    },

    matches({ q = '', mode = '', map = '', result = '', limit = 50, offset = 0 } = {}) {
      const needle = q.toLowerCase();
      const hits = all.filter((m) => (!needle || [m.map, m.mission, m.file].some((s) => s.toLowerCase().includes(needle)))
        && (!mode || m.mode === mode) && (!map || m.map === map)
        && (!result || (result === 'none' ? m.result === null : m.result === result)));
      return { total: hits.length, limit, offset, items: hits.slice(offset, offset + limit).map(row) };
    },

    match(id) {
      const m = all.find((x) => x.id === Number(id));
      if (!m) return null;
      const rand = rng(m.seed);
      const size = Math.floor(m.players / 2);
      const player = (isMe, team) => {
        const kills = isMe ? m.me.kills : { air: Math.round(rand() * 1.2), ground: Math.round(rand() * 4), naval: 0, total: 0 };
        if (!isMe) kills.total = kills.air + kills.ground;
        return {
          name: isMe ? 'Owl_Example' : makeName(rand),
          clanTag: rand() < 0.4 ? `=${makeName(rand).slice(0, 4).toUpperCase()}=` : '',
          isMe,
          squadId: isMe && m.inSquad ? 3 : rand() < 0.25 ? Math.floor(rand() * 6) + 1 : null,
          country: ['country_a', 'country_b', 'country_c'][team % 3],
          rank: Math.floor(rand() * 3) + 3,
          score: isMe ? m.me.score : Math.round(kills.total * 220 + rand() * 900),
          kills,
          assists: isMe ? m.me.assists : Math.floor(rand() * 3),
          deaths: isMe ? m.me.deaths : Math.floor(rand() * 4),
          captures: isMe ? m.me.captures : Math.floor(rand() * 3),
        };
      };
      const mine = [player(true, m.team), ...Array.from({ length: size - 1 }, () => player(false, m.team))];
      const other = Array.from({ length: m.players - size }, () => player(false, 3 - m.team));
      const byScore = (a, b) => b.score - a.score;
      return {
        match: { ...row(m), timeLimit: m.timeLimit, scoreLimit: m.scoreLimit, environment: m.environment, weather: m.weather, gameVersion: m.gameVersion },
        teams: [{ team: m.team, players: mine.sort(byScore) }, { team: 3 - m.team, players: other.sort(byScore) }],
        parserVersion: '1.4.0',
        unknownParts: m.id % 9 === 0 ? 2 : 0,
      };
    },

    vehicles({ range = 'all' } = {}) {
      const list = inRange(range);
      const map = new Map();
      for (const m of list) {
        for (const v of m.lineup) {
          const e = map.get(v.vehicle) ?? { vehicle: v.vehicle, label: v.label, type: v.type, battles: 0, lastSeen: 0, score: 0, kills: 0, deaths: 0 };
          e.battles++;
          e.lastSeen = Math.max(e.lastSeen, m.startTime);
          e.score += m.me.score;
          e.kills += killsOf(m.me);
          e.deaths += m.me.deaths;
          map.set(v.vehicle, e);
        }
      }
      return {
        range,
        label: label(range),
        note: 'Battles where this vehicle was in your line-up. The replay doesn\'t say which vehicle made each kill.',
        items: [...map.values()].sort((a, b) => b.battles - a.battles),
      };
    },

    exportRows({ range = 'all' } = {}) {
      return [...inRange(range)].reverse().map((m) => ({
        startTime: new Date(m.startTime * 1000).toISOString(), file: m.file, map: m.map, mode: m.mode, mission: m.mission,
        result: m.result, timePlayed: m.timePlayed, team: m.team, inSquad: m.inSquad, score: m.me.score,
        killsTotal: m.me.kills.total, killsAir: m.me.kills.air, killsGround: m.me.kills.ground, killsNaval: m.me.kills.naval,
        assists: m.me.assists, deaths: m.me.deaths, captures: m.me.captures, lineup: m.lineup.map((v) => v.vehicle).join(' | '),
      }));
    },

    summary() {
      const last = all[0];
      return {
        app: 'JS SPEC // TELEMETRY',
        headline: last ? `Last battle: ${last.me.kills.total} kills, ${last.me.deaths} deaths on ${last.map}` : 'No battles yet',
        items: [{ label: 'Battles', value: String(all.length) }],
      };
    },

    async rescan() {
      return { imported: 0, skipped: 0, pending: 1, unchanged: all.length };
    },
  };
}
