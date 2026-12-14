// The importer: reads finished replays from the replay folder into the store, one at a time.
//
// Read-only: the folder is only listed (readdir), stat'ed and read (readFile). Nothing is ever
// written, renamed, locked or created there. Only `*.wrpl` files directly in the folder are
// looked at (replays.wdb, other files and subfolders are ignored). Replay files are untrusted:
// every parser error is caught per file and recorded, so one bad file never stops a scan.
// Rules: "Importing, safely" in docs/api.md.

import crypto from 'node:crypto';
import nodeFs from 'node:fs/promises';
import path from 'node:path';
import { PARSER_VERSION, parseReplay } from './wrpl.js';
import { mapLabel } from './labels.mjs';

export const MAX_BYTES = 64 * 1024 * 1024;
export const SETTLE_MS = 10_000;            // unchanged between two scans at least this far apart
export const GIVE_UP_MS = 24 * 60 * 60 * 1000;
const UNFINISHED = new Set(['truncated', 'no-results']);
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EMFILE', 'ENFILE']);

const clip = (v, n) => (typeof v === 'string' ? (v.length > n ? v.slice(0, n) : v) : '');
const int = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/** Only whole-number counters survive (the game's 16, plus any a game update adds). */
function counters(stats) {
  const out = {};
  for (const [k, v] of Object.entries(stats ?? {})) {
    if (typeof v === 'number' && Number.isFinite(v) && Object.keys(out).length < 64) out[clip(k, 64)] = v;
  }
  return out;
}

/** parseReplay's output -> the record the store keeps. Nothing outside the docs/api.md shapes. */
export function normalize(parsed, { file, sha256, importedAt }) {
  const m = parsed.meta ?? {};
  const players = Array.isArray(parsed.players) ? parsed.players : [];
  const me = players.find((p) => p.isAuthor) ?? null;
  const myTeam = me ? int(me.team) : null;
  const mySquad = me ? int(me.squadId) : null;
  const inSquad = Boolean(me && mySquad && players.some((p) => p !== me && int(p.team) === myTeam && int(p.squadId) === mySquad));
  const crafts = Array.isArray(me?.crafts) ? me.crafts : [];
  const lineup = crafts
    .filter((c) => c && typeof c.name === 'string' && c.name)
    .map((c, k) => ({ slot: int(c.slot) ?? k, vehicle: clip(c.name, 120), type: typeof c.type === 'string' ? clip(c.type, 40) : null, rank: int(c.rank) }))
    .sort((a, b) => a.slot - b.slot)
    .map(({ vehicle, type, rank }) => ({ vehicle, type, rank }));
  const roster = players.map((p) => ({
    name: clip(p.name ?? '', 64),
    clanTag: clip(p.clanTag ?? '', 32),
    isMe: p.isAuthor === true,
    team: int(p.team),
    squadId: int(p.squadId),
    country: typeof p.info?.country === 'string' ? clip(p.info.country, 60) : null,
    rank: int(p.info?.rank),
    raw: counters(p.stats),
  }));
  const level = clip(m.level, 260);
  const locName = clip(m.locName, 260);
  return {
    file: clip(file, 260),
    sha256,
    startTime: int(m.startTime) ?? 0,
    authorUserId: typeof m.authorUserId === 'string' ? clip(m.authorUserId, 40) : null,
    parserVersion: parsed.parserVersion ?? PARSER_VERSION,
    importedAt,
    level,
    locName,
    map: mapLabel(locName, level),
    mode: clip(m.battleClass, 128),
    mission: clip(m.missionName, 128),
    environment: typeof m.environment === 'string' && m.environment ? clip(m.environment, 128) : null,
    weather: typeof m.weather === 'string' && m.weather ? clip(m.weather, 64) : null,
    timeLimit: int(m.timeLimit),
    scoreLimit: int(m.scoreLimit),
    gameVersion: int(parsed.format?.version),
    timePlayed: typeof m.timePlayed === 'number' && Number.isFinite(m.timePlayed) && m.timePlayed >= 0 ? m.timePlayed : null,
    result: m.status === 'success' || m.status === 'fail' ? m.status : null,
    team: myTeam,
    inSquad,
    players: players.length,
    unknownParts: Array.isArray(parsed.unknown) ? parsed.unknown.length : 0,
    me: me ? { raw: counters(me.stats) } : null,
    lineup,
    roster,
  };
}

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/**
 * One scan of `dir`. -> { folderFound, imported, skipped, pending, unchanged, waiting }
 * imported: read (or re-read) this scan; skipped, pending, unchanged: the folder's files now.
 * `waiting` is true when a file only needs another scan after SETTLE_MS to be read.
 */
export async function scanFolder({ store, dir, nowMs, log = console, fs = nodeFs, settleMs = SETTLE_MS, giveUpMs = GIVE_UP_MS, maxBytes = MAX_BYTES, stopped = () => false }) {
  const out = { folderFound: false, imported: 0, skipped: 0, pending: 0, unchanged: 0, waiting: false };
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (!['ENOENT', 'ENOTDIR'].includes(err?.code)) log.warn?.(`TELEMETRY: can't list the replay folder (${err?.code ?? 'error'}).`);
    return out;
  }
  out.folderFound = true;
  const names = entries.filter((e) => e.isFile() && /\.wrpl$/i.test(e.name)).map((e) => e.name).sort();
  const present = new Set(names);
  for (const f of store.files()) if (!present.has(f.name)) store.dropFile(f.name);

  for (const name of names) {
    if (stopped()) return out;
    const full = path.join(dir, name);
    let st;
    try {
      st = await fs.stat(full);
    } catch (err) {
      if (err?.code === 'ENOENT') { store.dropFile(name); continue; }
      out.pending++;
      continue;
    }
    if (stopped()) return out;
    const now = nowMs();
    const prev = store.file(name);
    const size = st.size;
    const mtimeMs = st.mtimeMs;
    const keep = { name, size, mtimeMs, battleId: prev?.battleId ?? null };

    // New or changed since the last scan: wait for it to settle.
    if (!prev || prev.size !== size || prev.mtimeMs !== mtimeMs) {
      store.putFile({ ...keep, changedAt: now, state: 'pending', attempted: false });
      out.pending++;
      out.waiting = true;
      continue;
    }
    if (prev.state === 'skipped') { out.skipped++; continue; }
    if (prev.state === 'imported') {
      const b = prev.battleId ? store.battleBrief(prev.battleId) : null;
      if (b && b.parserVersion === PARSER_VERSION) { out.unchanged++; continue; }
      // Parser upgrade (or the battle went missing): read it again below.
    } else {
      // pending
      if (now - prev.changedAt < settleMs) { out.pending++; out.waiting = true; continue; }
      if (prev.attempted) {
        if (now - prev.changedAt >= giveUpMs) {
          store.putFile({ ...prev, attempted: true, state: 'skipped', reason: `Still unfinished after 24 hours: ${prev.reason ?? 'it never finished being written.'}`, at: Math.floor(now / 1000) });
          out.skipped++;
        } else {
          out.pending++;
        }
        continue;
      }
    }

    const res = await readOne({ store, name, full, prev, keep, size, now, present, fs, log, maxBytes, stopped });
    if (res) out[res]++;
  }
  store.setMeta('lastScan', Math.floor(nowMs() / 1000));
  return out;
}

/** Reads, parses and stores one file. -> 'imported' | 'unchanged' | 'skipped' | 'pending' | null */
async function readOne({ store, name, full, prev, keep, size, now, present, fs, log, maxBytes, stopped }) {
  const at = Math.floor(now / 1000);
  const skip = (reason) => { store.putFile({ ...keep, changedAt: prev.changedAt, state: 'skipped', attempted: false, reason, at }); return 'skipped'; };
  const unfinished = (reason) => { store.putFile({ ...keep, changedAt: prev.changedAt, state: 'pending', attempted: true, reason }); return 'pending'; };

  if (size > maxBytes) return skip(`Bigger than ${Math.round(maxBytes / 1024 / 1024)} MB, so it wasn't read.`);
  if (size === 0) return unfinished('The file is empty.');

  let bytes;
  try {
    bytes = await fs.readFile(full);
  } catch (err) {
    if (err?.code === 'ENOENT') { store.dropFile(name); return null; }
    if (TRANSIENT.has(err?.code)) return 'pending'; // in use: try again next scan
    return skip(`Couldn't be read (${clip(String(err?.code ?? 'error'), 20)}).`);
  }
  if (stopped()) return null;
  if (bytes.length !== size) {
    // It changed while we looked: wait for it to settle again.
    store.putFile({ ...keep, size: bytes.length, changedAt: now, state: 'pending', attempted: false });
    return 'pending';
  }
  if (bytes.length > maxBytes) return skip(`Bigger than ${Math.round(maxBytes / 1024 / 1024)} MB, so it wasn't read.`);

  const hash = sha(bytes);
  let parsed;
  try {
    parsed = await parseReplay(bytes);
  } catch (err) {
    if (err?.name === 'ReplayError') {
      if (UNFINISHED.has(err.code)) return unfinished(clip(err.message, 200));
      return skip(clip(err.message, 200));
    }
    log.warn?.(`TELEMETRY: a replay couldn't be read (${clip(String(err?.name ?? 'error'), 40)}).`);
    return skip('Couldn\'t be read: something in it surprised the reader.');
  }
  bytes = null;
  if (stopped()) return null;

  let rec;
  try {
    rec = normalize(parsed, { file: name, sha256: hash, importedAt: at });
  } catch {
    return skip('Couldn\'t be read: something in it surprised the reader.');
  }
  const imported = (battleId, wasRead = true) => {
    store.putFile({ ...keep, changedAt: prev.changedAt, state: 'imported', attempted: false, reason: null, at: null, battleId });
    return wasRead ? 'imported' : 'unchanged';
  };

  // Same content already stored?
  const same = store.findBySha(hash);
  if (same) {
    if (same.file === name || !present.has(same.file)) {
      // This file, or a renamed copy whose old name is gone: same battle.
      if (same.parserVersion !== PARSER_VERSION) { store.updateBattle(same.id, rec); return imported(same.id); }
      if (same.file !== name) store.setBattleFile(same.id, name);
      return imported(same.id, false);
    }
    return skip('A copy of a battle that is already imported.');
  }
  // Same battle (start time and recording player) already stored from other bytes?
  const twin = rec.authorUserId !== null ? store.findByKey(rec.startTime, rec.authorUserId) : null;
  if (twin) {
    if (twin.file === name || !present.has(twin.file) || prev.battleId === twin.id) {
      store.updateBattle(twin.id, rec);
      return imported(twin.id);
    }
    return skip('The same battle as another replay that is already imported.');
  }
  return imported(store.insertBattle(rec));
}
