// Synthetic War Thunder replays for the backend tests, built byte by byte (the writer comes from
// js-spec-convert's tests/wrpl.test.mjs). Every name, id and number here is made up.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HEADER_SIZE, PLAYER_STAT_KEYS } from '../lib/wrpl.js';

export const quietLog = { info() {}, warn() {}, error() {}, log() {} };
export const AUTHOR_ID = '10000001';
/** 1 Dec 2026, 18:30 UTC (a Tuesday evening in London, winter time). */
export const START = Date.UTC(2026, 11, 1, 18, 30, 0) / 1000;

const te = new TextEncoder();

function uleb(n) {
  const out = [];
  do {
    let x = n % 128;
    n = Math.floor(n / 128);
    if (n) x |= 0x80;
    out.push(x);
  } while (n);
  return out;
}

export const s = (v) => ['s', v];
export const i = (v) => ['i', v];
export const f = (v) => ['f', v];
export const b = (v) => ['b', v];

/**
 * A node { params: [[name, [kind, value]]], blocks: [[name, node]] } -> FAT BLK bytes.
 * kind: s string, i int, f float, b bool, n string by name index, x [typeCode, rawU32].
 */
export function writeBlk(root) {
  const names = [];
  const nameId = (n) => {
    let k = names.indexOf(n);
    if (k < 0) k = names.push(n) - 1;
    return k;
  };
  const order = [{ name: null, node: root }];
  for (let k = 0; k < order.length; k++) for (const [name, node] of order[k].node.blocks ?? []) order.push({ name, node });
  const data = [];
  const params = [];
  for (const { node } of order) {
    for (const [name, [kind, v]] of node.params ?? []) {
      const id = nameId(name);
      let type;
      let raw;
      if (kind === 's') { type = 1; raw = data.length; data.push(...te.encode(v), 0); }
      else if (kind === 'n') { type = 1; raw = (nameId(v) | 0x80000000) >>> 0; }
      else if (kind === 'i') { type = 2; raw = v >>> 0; }
      else if (kind === 'f') { type = 3; const dv = new DataView(new ArrayBuffer(4)); dv.setFloat32(0, v, true); raw = dv.getUint32(0, true); }
      else if (kind === 'b') { type = 9; raw = v ? 1 : 0; }
      else { [type, raw] = v; }
      params.push((id | (type << 24)) >>> 0, raw >>> 0);
    }
  }
  const blockBytes = [];
  let next = 1;
  for (const { name, node } of order) {
    const nb = node.blocks?.length ?? 0;
    blockBytes.push(...uleb(name === null ? 0 : nameId(name) + 1), ...uleb(node.params?.length ?? 0), ...uleb(nb));
    if (nb) { blockBytes.push(...uleb(next)); next += nb; }
  }
  const nameBytes = names.flatMap((n) => [...te.encode(n), 0]);
  const paramBytes = new Uint8Array(params.length * 4);
  const dv = new DataView(paramBytes.buffer);
  params.forEach((v, k) => dv.setUint32(k * 4, v, true));
  return Uint8Array.from([1, ...uleb(names.length), ...uleb(nameBytes.length), ...nameBytes, ...uleb(order.length), ...uleb(params.length / 2), ...uleb(data.length), ...data, ...paramBytes, ...blockBytes]);
}

/** One zstd frame holding `payload` as a raw block (valid framing; never decompressed). */
export function zstdFrame(payload) {
  const n = payload.length;
  const h = (n << 3) | 1;
  return Uint8Array.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x50, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff, ...payload]);
}

/** The default made-up players: the recorder, a squadmate, and two on the other team. */
export function defaultPlayers() {
  return [
    { id: AUTHOR_ID, name: 'Test Pilot', clan: 'TST', team: 1, squad: 1001, stats: { kills: 1, groundKills: 4, deaths: 2, assists: 3, captureZone: 1, score: 2100, aiGroundKills: 2 }, country: 'country_testland', rank: 30, crafts: [['test_tank_a', 'tank', 7], ['test_tank_b', 'tank', 7], ['test_spaa_c', 'SPAA', 6]] },
    { id: '10000002', name: 'Sample Mate', clan: 'TST', team: 1, squad: 1001, stats: { groundKills: 2, deaths: 3, score: 900 }, country: 'country_testland', rank: 28, crafts: [['test_tank_d', 'tank', 7]] },
    { id: '10000003', name: 'Fake Rival', clan: '', team: 2, squad: 2001, stats: { groundKills: 3, deaths: 4, score: 1400 }, country: 'country_otherland', rank: 33, crafts: [['test_tank_e', 'tank', 7]] },
    { id: '10000004', name: '=Formula Rival', clan: 'A,B', team: 2, squad: 0, stats: { kills: 1, deaths: 2, score: 600 }, country: null, rank: null, crafts: null },
  ];
}

function settingsNode({ level, locName }) {
  return {
    params: [
      ['level', s(level)], ['type', s('domination')], ['locName', s(locName)],
      ['scoreLimit', i(12000)], ['timeLimit', i(25)], ['deathPenaltyMul', f(1)], ['postfix', s('_Dom')],
    ],
    blocks: [['mission', { params: [['difficulty', s('realistic')], ['scoreLimit', i(16000)]] }]],
  };
}

function resultsNode({ players, status, timePlayed, authorUserId }) {
  const author = players.find((p) => p.id === authorUserId);
  const player = (p) => ['player', {
    params: [
      ['name', s(p.name)], ['clanTag', s(p.clan ?? '')],
      ...PLAYER_STAT_KEYS.map((k) => [k, i(p.stats?.[k] ?? 0)]),
      ['userId', s(p.id)], ['squadId', i(p.squad ?? 0)], ['autoSquad', b(false)], ['team', i(p.team)],
    ],
  }];
  const info = (p) => [`__int_${p.id}`, {
    params: [['name', s(p.name)], ['team', i(p.team)], ['id', i(Number(p.id))], ...(p.country ? [['country', s(p.country)]] : []), ['platform', s('win64')], ...(p.rank !== null && p.rank !== undefined ? [['rank', i(p.rank)]] : []), ['squad', i(p.squad ?? 0)]],
    blocks: [
      ['crafts', { params: p.crafts.map(([c], k) => [String(k), s(c)]) }],
      ['crafts_info', { params: [['__array', b(true)]], blocks: p.crafts.map(([c, type, rank], k) => [`array${k}`, { params: [['slot', i(k)], ['name', s(c)], ['type', s(type)], ['rank', i(rank)]] }]) }],
    ],
  }];
  const params = [];
  if (status !== null) params.push(['status', s(status)]);
  if (timePlayed !== null) params.push(['timePlayed', f(timePlayed)]);
  params.push(['authorUserId', s(authorUserId)], ['author', s(author?.name ?? 'Nobody Here')]);
  return {
    params,
    blocks: [
      ['matchingInfo', {}],
      ...players.map(player),
      ['uiScriptsData', { blocks: [['playersInfo', { blocks: players.filter((p) => p.crafts).map(info) }]] }],
    ],
  };
}

function putText(out, at, size, text) {
  const t = te.encode(text);
  if (t.length >= size) throw new Error('fixture text too long');
  out.set(t, at);
}

/**
 * A complete made-up replay. -> Uint8Array
 * `noResults: true` writes a replay whose results aren't there yet (as one still being recorded).
 * `pad` adds that many bytes to the event stream (to make files of different contents).
 */
export function makeReplay({
  startTime = START, level = 'levels/avg_test_valley.bin', locName = 'missions/_Dom;test_valley/name',
  battleClass = 'air_ground_Dom', missionName = 'test_valley_Dom', status = 'success', timePlayed = 600.5,
  authorUserId = AUTHOR_ID, players = defaultPlayers(), version = 101000, noResults = false, pad = 0,
} = {}) {
  const settings = writeBlk(settingsNode({ level, locName }));
  const results = noResults ? new Uint8Array(0) : writeBlk(resultsNode({ players, status, timePlayed, authorUserId }));
  const stream = zstdFrame(Uint8Array.from({ length: 40 + pad }, (_, k) => k & 0xff));
  const head = new Uint8Array(HEADER_SIZE);
  const dv = new DataView(head.buffer);
  head.set([0xe5, 0xac, 0x00, 0x10], 0);
  dv.setUint32(4, version, true);
  putText(head, 0x008, 128, level);
  putText(head, 0x088, 260, 'gamedata/missions/cta/tanks/test_valley/test_valley_dom.blk');
  putText(head, 0x18c, 128, missionName);
  putText(head, 0x20c, 128, 'noon');
  putText(head, 0x28c, 32, 'cloudy');
  putText(head, 0x30c, 128, locName);
  putText(head, 0x3c8, 128, battleClass);
  dv.setUint32(0x2ac, noResults ? 0 : HEADER_SIZE + settings.length + stream.length, true);
  dv.setUint32(0x2ec, settings.length, true);
  dv.setUint32(0x38c, startTime, true);
  dv.setUint32(0x390, 25, true);
  dv.setUint32(0x394, 16000, true);
  const out = new Uint8Array(HEADER_SIZE + settings.length + stream.length + results.length);
  out.set(head, 0);
  out.set(settings, HEADER_SIZE);
  out.set(stream, HEADER_SIZE + settings.length);
  out.set(results, HEADER_SIZE + settings.length + stream.length);
  return out;
}

/** A fresh empty folder under the OS temp folder, removed after the test. */
export async function tempDir(t, prefix = 'telemetry-test-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A clock the test moves by hand. -> { now(), advance(ms), set(ms) } */
export function fakeClock(start = START * 1000 + 3 * 3600 * 1000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; }, set: (ms) => { t = ms; } };
}

/** True when `value` survives a JSON round trip unchanged (no undefined, NaN or Infinity anywhere). */
export function jsonSafe(value) {
  const seen = [];
  const walk = (v, where) => {
    if (v === undefined) seen.push(`${where}: undefined`);
    else if (typeof v === 'number' && !Number.isFinite(v)) seen.push(`${where}: ${v}`);
    else if (Array.isArray(v)) v.forEach((x, k) => walk(x, `${where}[${k}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${where}.${k}`);
  };
  walk(value, '$');
  return seen;
}
