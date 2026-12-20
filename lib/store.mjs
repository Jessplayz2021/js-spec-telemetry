// The database: node:sqlite (DatabaseSync), one file (or ':memory:'). Every value goes in as a
// parameter; no SQL is ever built from data. Schema is versioned in the `meta` table.

import { DatabaseSync } from 'node:sqlite';
import { LABELS_VERSION, mapLabel } from './labels.mjs';

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- One row per battle (per replay content and per startTime + recording player).
CREATE TABLE IF NOT EXISTS battles (
  id            INTEGER PRIMARY KEY,
  file          TEXT NOT NULL,
  sha256        TEXT NOT NULL UNIQUE,
  startTime     INTEGER NOT NULL,
  authorUserId  TEXT,
  parserVersion TEXT NOT NULL,
  importedAt    INTEGER NOT NULL,
  level         TEXT NOT NULL,
  locName       TEXT NOT NULL,
  map           TEXT NOT NULL,
  mode          TEXT NOT NULL,
  mission       TEXT NOT NULL,
  environment   TEXT,
  weather       TEXT,
  timeLimit     INTEGER,
  scoreLimit    INTEGER,
  gameVersion   INTEGER,
  timePlayed    REAL,
  result        TEXT,
  team          INTEGER,
  inSquad       INTEGER NOT NULL,
  players       INTEGER NOT NULL,
  unknownParts  INTEGER NOT NULL,
  me            TEXT,           -- JSON { raw } of the recording player's counters, or NULL
  lineup        TEXT NOT NULL,  -- JSON [{ vehicle, type, rank }]
  roster        TEXT NOT NULL   -- JSON [{ name, clanTag, isMe, team, squadId, country, rank, raw }]
);
CREATE UNIQUE INDEX IF NOT EXISTS battles_key ON battles (startTime, authorUserId);
CREATE INDEX IF NOT EXISTS battles_start ON battles (startTime);
-- What the importer knows about each file in the replay folder.
CREATE TABLE IF NOT EXISTS files (
  name      TEXT PRIMARY KEY,
  size      INTEGER NOT NULL,
  mtimeMs   REAL NOT NULL,
  changedAt INTEGER NOT NULL,   -- ms: when this size and time were first seen
  state     TEXT NOT NULL,      -- 'pending' | 'imported' | 'skipped'
  attempted INTEGER NOT NULL DEFAULT 0,  -- 1: read at this size and time and found unfinished
  reason    TEXT,
  at        INTEGER,            -- Unix seconds the file was skipped
  battleId  INTEGER
);
`;

const BATTLE_COLUMNS = ['file', 'sha256', 'startTime', 'authorUserId', 'parserVersion', 'importedAt', 'level', 'locName', 'map', 'mode', 'mission',
  'environment', 'weather', 'timeLimit', 'scoreLimit', 'gameVersion', 'timePlayed', 'result', 'team', 'inSquad', 'players', 'unknownParts', 'me', 'lineup', 'roster'];

const LIST_COLUMNS = 'id, file, startTime, level, map, mode, mission, timePlayed, result, team, inSquad, players, me, lineup';

function parseJson(text, fallback) {
  if (typeof text !== 'string') return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

/** A database row -> a battle for lib/stats.mjs. */
function toBattle(row) {
  return {
    id: row.id,
    file: row.file,
    startTime: row.startTime,
    level: row.level,
    map: row.map,
    mode: row.mode,
    mission: row.mission,
    timePlayed: row.timePlayed,
    result: row.result,
    team: row.team,
    inSquad: row.inSquad === 1,
    players: row.players,
    me: parseJson(row.me, null),
    lineup: parseJson(row.lineup, []),
  };
}

const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Opens (and if needed creates) the database. -> store */
export function openStore(dbFile) {
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA busy_timeout = 5000');
  if (dbFile !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  const getMeta = db.prepare('SELECT value FROM meta WHERE key = ?');
  const setMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
  const found = getMeta.get('schemaVersion');
  if (found && Number(found.value) > SCHEMA_VERSION) {
    db.close();
    throw new Error(`The database was made by a newer TELEMETRY (schema ${found.value}); this one knows schema ${SCHEMA_VERSION}.`);
  }
  if (!found) setMeta.run('schemaVersion', String(SCHEMA_VERSION));

  const q = {
    insert: db.prepare(`INSERT INTO battles (${BATTLE_COLUMNS.join(', ')}) VALUES (${BATTLE_COLUMNS.map(() => '?').join(', ')})`),
    update: db.prepare(`UPDATE battles SET ${BATTLE_COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`),
    setFile: db.prepare('UPDATE battles SET file = ? WHERE id = ?'),
    bySha: db.prepare('SELECT id, file, parserVersion FROM battles WHERE sha256 = ?'),
    byKey: db.prepare('SELECT id, file, sha256, parserVersion FROM battles WHERE startTime = ? AND authorUserId IS ?'),
    byId: db.prepare('SELECT * FROM battles WHERE id = ?'),
    brief: db.prepare('SELECT id, file, parserVersion FROM battles WHERE id = ?'),
    all: db.prepare(`SELECT ${LIST_COLUMNS} FROM battles ORDER BY startTime, id`),
    count: db.prepare('SELECT COUNT(*) AS n, MIN(startTime) AS first, MAX(startTime) AS last FROM battles'),
    levels: db.prepare('SELECT id, level, locName FROM battles'),
    setMap: db.prepare('UPDATE battles SET map = ? WHERE id = ?'),
    file: db.prepare('SELECT * FROM files WHERE name = ?'),
    files: db.prepare('SELECT * FROM files'),
    putFile: db.prepare(`INSERT INTO files (name, size, mtimeMs, changedAt, state, attempted, reason, at, battleId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (name) DO UPDATE SET size = excluded.size, mtimeMs = excluded.mtimeMs, changedAt = excluded.changedAt, state = excluded.state,
      attempted = excluded.attempted, reason = excluded.reason, at = excluded.at, battleId = excluded.battleId`),
    dropFile: db.prepare('DELETE FROM files WHERE name = ?'),
    skipped: db.prepare("SELECT name, reason, at FROM files WHERE state = 'skipped' ORDER BY at DESC, name LIMIT ?"),
    pending: db.prepare("SELECT COUNT(*) AS n FROM files WHERE state = 'pending'"),
  };

  // Map names follow the label rules; when those change, work them out again from what's stored.
  const labels = getMeta.get('labelsVersion');
  if (!labels || Number(labels.value) !== LABELS_VERSION) {
    db.exec('BEGIN');
    try {
      for (const r of q.levels.all()) q.setMap.run(mapLabel(r.locName, r.level), r.id);
      setMeta.run('labelsVersion', String(LABELS_VERSION));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Node 22.13 and 22.14 lack DatabaseSync.isOpen. Track successful closes on those releases.
  let closed = false;
  const isOpen = () => db.isOpen ?? !closed;
  let cache = null; // all battles, chronological, until the next write
  const values = (rec) => BATTLE_COLUMNS.map((c) => {
    const v = rec[c];
    if (c === 'me') return v ? JSON.stringify(v) : null;
    if (c === 'lineup' || c === 'roster') return JSON.stringify(v ?? []);
    if (c === 'inSquad') return v ? 1 : 0;
    return v === undefined ? null : v;
  });

  return {
    db,
    getMeta: (key) => getMeta.get(key)?.value ?? null,
    setMeta: (key, value) => { setMeta.run(key, String(value)); },

    insertBattle(rec) { cache = null; return Number(q.insert.run(...values(rec)).lastInsertRowid); },
    updateBattle(id, rec) { cache = null; q.update.run(...values(rec), id); },
    setBattleFile(id, file) { cache = null; q.setFile.run(file, id); },
    findBySha: (sha) => q.bySha.get(sha) ?? null,
    findByKey: (startTime, authorUserId) => q.byKey.get(startTime, authorUserId ?? null) ?? null,
    battleBrief: (id) => q.brief.get(id) ?? null,

    /** One battle with everything (roster included), or null. */
    battle(id) {
      const row = q.byId.get(id);
      if (!row) return null;
      return {
        ...toBattle(row),
        environment: row.environment, weather: row.weather, timeLimit: row.timeLimit, scoreLimit: row.scoreLimit,
        gameVersion: row.gameVersion, parserVersion: row.parserVersion, unknownParts: row.unknownParts,
        roster: parseJson(row.roster, []),
      };
    },

    /** Every battle, chronological (cached until the next write). */
    allBattles() {
      if (!cache) cache = q.all.all().map(toBattle);
      return cache;
    },

    counts() {
      const r = q.count.get();
      return { battles: r.n, firstBattle: r.first ?? null, lastBattle: r.last ?? null };
    },

    /** MatchList filtering in SQL. -> { total, items: [battle] } newest first. */
    matches({ q: text = '', mode = '', map = '', result = '', limit = 50, offset = 0 } = {}) {
      const where = [];
      const args = [];
      if (text) {
        const like = `%${escapeLike(text)}%`;
        where.push("(map LIKE ? ESCAPE '\\' OR mission LIKE ? ESCAPE '\\' OR file LIKE ? ESCAPE '\\')");
        args.push(like, like, like);
      }
      if (mode) { where.push('mode = ?'); args.push(mode); }
      if (map) { where.push('map = ?'); args.push(map); }
      if (result === 'success' || result === 'fail') { where.push('result = ?'); args.push(result); }
      else if (result === 'none') where.push('result IS NULL');
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = db.prepare(`SELECT COUNT(*) AS n FROM battles ${w}`).get(...args).n;
      const rows = db.prepare(`SELECT ${LIST_COLUMNS} FROM battles ${w} ORDER BY startTime DESC, id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
      return { total, items: rows.map(toBattle) };
    },

    file: (name) => q.file.get(name) ?? null,
    files: () => q.files.all(),
    putFile(f) {
      q.putFile.run(f.name, f.size, f.mtimeMs, f.changedAt, f.state, f.attempted ? 1 : 0, f.reason ?? null, f.at ?? null, f.battleId ?? null);
    },
    dropFile(name) { q.dropFile.run(name); },
    skipped: (limit = 50) => q.skipped.all(limit).map((r) => ({ file: r.name, reason: r.reason ?? 'Could not be read.', at: r.at ?? 0 })),
    pendingCount: () => q.pending.get().n,

    /** Runs `fn` in one transaction. */
    transaction(fn) {
      db.exec('BEGIN');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    close() {
      if (!isOpen()) return;
      db.close();
      closed = true;
    },
    get isOpen() { return isOpen(); },
  };
}
