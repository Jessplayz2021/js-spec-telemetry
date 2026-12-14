// The demo: about 60 made-up battles over the last three weeks, so every part of the page has
// something to show. Nothing real is read. Deterministic: the same `now` gives the same battles
// (a fixed seed; times are counted back from `now`). Every name is obviously made up.

import crypto from 'node:crypto';
import { PARSER_VERSION, PLAYER_STAT_KEYS } from './wrpl.js';
import { mapLabel } from './labels.mjs';

export const DEMO_AUTHOR = 'demo-0001';
export const DEMO_ME = 'Demo Pilot';
const SEED = 0x7e1e3e7a;

/** A small seeded random number generator (mulberry32). -> () => [0, 1) */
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

const GROUND_MAPS = ['avg_golden_quarry', 'avg_normandy', 'avg_fulda', 'avg_sweden', 'avg_hurtgen', 'avg_mozdok', 'avg_tunisia_desert', 'avg_alaska_town', 'avg_karpaty_passage'];
const AIR_MAPS = ['air_ladoga', 'air_kamchatka', 'air_israel'];
const GROUND_LINEUP = [
  ['demo_mbt_falcon', 'tank', 8], ['demo_mbt_heron', 'tank', 8], ['demo_mbt_kestrel', 'tank', 7],
  ['demo_spaa_lynx', 'SPAA', 8], ['demo_td_badger', 'tank_destroyer', 7], ['demo_jet_osprey', 'fighter', 8],
];
const AIR_LINEUP = [['demo_jet_osprey', 'fighter', 8], ['demo_jet_swift', 'fighter', 8], ['demo_jet_harrier', 'assault', 7]];
const SECOND_LINEUP = [['demo_mbt_otter', 'tank', 6], ['demo_mbt_stoat', 'tank', 6], ['demo_spaa_mink', 'SPAA', 6]];

function counters(values) {
  return Object.fromEntries(PLAYER_STAT_KEYS.map((k) => [k, values[k] ?? 0]));
}

/** -> made-up records in the store's shape (see lib/importer.mjs normalize), oldest first. */
export function demoBattles(nowMs) {
  const r = rng(SEED);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const between = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const nowS = Math.floor(nowMs / 1000);

  // Sessions, newest first, counted back from now: the last ends about 40 minutes ago.
  const plan = [];
  let cursor = nowS - 40 * 60;
  let total = 0;
  for (let s = 0; total < 60; s++) {
    const count = s === 0 ? 4 : between(3, 8);
    const battles = [];
    for (let k = 0; k < count; k++) battles.push({ duration: between(300, 1300), gap: between(60, 600) });
    const length = battles.reduce((a, b) => a + b.duration + b.gap, 0);
    plan.push({ start: cursor - length, battles });
    total += count;
    cursor = cursor - length - (s === 0 ? 20 * 3600 : between(14, 60) * 3600);
  }

  const out = [];
  let n = 0;
  for (const session of plan.reverse()) {
    let t = session.start;
    for (const { duration, gap } of session.battles) {
      n++;
      // The one the owner would remember: 11 kills on Golden Quarry, first in the second-to-last session.
      const special = session === plan.at(-2) && t === session.start;
      const air = !special && r() < 0.18;
      const mode = special ? 'air_ground_Dom' : air ? pick(['ground_strike', 'ground_strike', 'air_conq']) : pick(['air_ground_Dom', 'air_ground_Dom', 'air_ground_Dom', 'air_ground_Conq', 'air_ground_Bttl']);
      const levelKey = special ? 'avg_golden_quarry' : air ? pick(AIR_MAPS) : pick(GROUND_MAPS);
      const level = `levels/${levelKey}.bin`;
      const roll = r();
      const result = roll < 0.5 ? 'success' : roll < 0.75 ? 'fail' : null;

      let mine;
      if (air) {
        const k = between(0, 7);
        const ai = between(0, 4);
        const d = between(0, 3);
        mine = { kills: k, aiGroundKills: ai, aiKills: r() < 0.2 ? 1 : 0, deaths: d, assists: between(0, 2), missileEvades: between(0, 12), score: k * 220 + ai * 90 + between(80, 400) };
      } else {
        const gk = between(0, 6) + (r() < 0.12 ? between(2, 5) : 0);
        const k = r() < 0.25 ? between(1, 2) : 0;
        const cz = between(0, 3);
        const as = between(0, 4);
        mine = { groundKills: gk, kills: k, deaths: between(1, 6), assists: as, captureZone: cz, shellIntgerceptions: r() < 0.2 ? 1 : 0, score: gk * 300 + k * 250 + as * 120 + cz * 200 + between(100, 600) };
      }
      if (special) {
        Object.assign(mine, { groundKills: 9, kills: 2, deaths: 3, assists: 2, captureZone: 2, score: 4250 });
      }
      const raw = counters(mine);
      const team = between(1, 2);
      const squad = r() < 0.4;
      const lineup = (air ? AIR_LINEUP : (r() < 0.8 ? GROUND_LINEUP : SECOND_LINEUP)).map(([vehicle, type, rank]) => ({ vehicle, type, rank }));
      const roster = [{ name: DEMO_ME, clanTag: 'DEMO', isMe: true, team, squadId: squad ? 1001 : 0, country: 'country_demoland', rank: 42, raw }];
      if (squad) roster.push({ name: 'Demo Wingman', clanTag: 'DEMO', isMe: false, team, squadId: 1001, country: 'country_demoland', rank: 40, raw: counters({ groundKills: between(0, 4), deaths: between(1, 4), score: between(300, 2500) }) });
      for (let p = roster.length; p < 16; p++) {
        const sameTeam = p < 8;
        const gk = between(0, 4);
        roster.push({
          name: sameTeam ? `Demo Ally ${p}` : `Demo Rival ${p - 7}`,
          clanTag: r() < 0.3 ? 'MADE' : '',
          isMe: false,
          team: sameTeam ? team : 3 - team,
          squadId: 0,
          country: sameTeam ? 'country_demoland' : 'country_otherland',
          rank: between(20, 60),
          raw: counters({ groundKills: gk, kills: r() < 0.15 ? 1 : 0, deaths: between(1, 5), assists: between(0, 3), score: gk * 300 + between(50, 900) }),
        });
      }
      const timePlayed = r() < 0.05 ? null : duration + Math.round(r() * 10) / 10;
      out.push({
        file: `demo-${String(n).padStart(3, '0')}.wrpl`,
        sha256: crypto.createHash('sha256').update(`telemetry-demo-${n}`).digest('hex'),
        startTime: t,
        authorUserId: DEMO_AUTHOR,
        parserVersion: PARSER_VERSION,
        importedAt: t + duration + 30,
        level,
        locName: `missions/_demo;${levelKey}/name`,
        map: mapLabel(`missions/_demo;${levelKey}/name`, level),
        mode,
        mission: `${levelKey}_${mode.split('_').pop()}`,
        environment: pick(['day', 'noon', 'evening', 'morning']),
        weather: pick(['clear', 'cloudy', 'hazy']),
        timeLimit: 25,
        scoreLimit: air ? 26 : 75,
        gameVersion: 101000,
        timePlayed,
        result,
        team,
        inSquad: squad,
        players: roster.length,
        unknownParts: 14,
        me: { raw },
        lineup,
        roster,
      });
      t += duration + gap;
    }
  }
  return out;
}

/** Fills an empty store with the demo battles. -> how many */
export function fillDemo(store, nowMs) {
  const list = demoBattles(nowMs);
  store.transaction(() => { for (const rec of list) store.insertBattle(rec); });
  store.setMeta('lastScan', Math.floor(nowMs / 1000));
  return list.length;
}
