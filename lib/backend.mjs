// TELEMETRY's backend: the database, the importer, the watcher and the statistics, behind the
// object docs/api.md describes. No HTTP here (that's server.mjs).

import nodeFs from 'node:fs/promises';
import path from 'node:path';
import { PARSER_VERSION } from './wrpl.js';
import { openStore } from './store.mjs';
import { scanFolder, SETTLE_MS, GIVE_UP_MS, MAX_BYTES } from './importer.mjs';
import { createWatcher } from './watch.mjs';
import { fillDemo } from './demo.mjs';
import * as stats from './stats.mjs';

export const APP = 'JS SPEC // TELEMETRY';
export const SCAN_INTERVAL_MS = 30_000;

const ZERO = Object.freeze({ imported: 0, skipped: 0, pending: 0, unchanged: 0 });
const int = (v, fallback, min, max) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : fallback);
const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 100) : '');

/**
 * -> the backend object (docs/api.md). Options past the contract's are for tests:
 * scanIntervalMs, settleMs, giveUpMs, maxBytes, debounceMs, watch (false: no fs.watch),
 * fs (the promise-based fs the importer uses: readdir, stat, readFile).
 */
export async function createBackend({
  dbFile = ':memory:', replaysDir = null, demo = false, now = () => Date.now(), log = console,
  scanIntervalMs = SCAN_INTERVAL_MS, settleMs = SETTLE_MS, giveUpMs = GIVE_UP_MS, maxBytes = MAX_BYTES,
  debounceMs = 1500, watch = true, fs = nodeFs,
} = {}) {
  const folder = demo || !replaysDir ? null : path.resolve(replaysDir);
  const nowMs = () => {
    const t = Number(now());
    return Number.isFinite(t) ? t : Date.now();
  };
  let store = null;
  let started = false;
  let stopped = false;
  let folderFound = false;
  let interval = null;
  let followUp = null;
  let chain = Promise.resolve();
  let queued = null;
  let last = ZERO;
  const watcher = folder && watch ? createWatcher({ dir: folder, onChange: () => { request().catch(() => {}); }, debounceMs, log }) : null;

  const need = () => {
    if (!store || !store.isOpen) throw new Error('The backend is not running.');
    return store;
  };

  async function scanOnce() {
    if (stopped || !store) return ZERO;
    let res;
    try {
      res = await scanFolder({ store, dir: folder, nowMs, log, fs, settleMs, giveUpMs, maxBytes, stopped: () => stopped });
    } catch (err) {
      if (stopped) return ZERO;
      log.error?.(`TELEMETRY: the scan stopped early (${err?.message ?? err}).`);
      return last;
    }
    if (stopped) return ZERO;
    folderFound = res.folderFound;
    if (watcher) {
      if (folderFound) watcher.start();
      else watcher.stop();
    }
    // A file that only needs to sit still for a moment: look again soon rather than in 30 s.
    if (res.waiting && !followUp) {
      followUp = setTimeout(() => { followUp = null; request().catch(() => {}); }, settleMs + 500);
    }
    last = { imported: res.imported, skipped: res.skipped, pending: res.pending, unchanged: res.unchanged };
    return last;
  }

  /** Queues a scan (one at a time; requests while one waits share it). */
  function request() {
    if (!folder || stopped) return Promise.resolve(ZERO);
    if (queued) return queued;
    const p = chain.then(() => { queued = null; return scanOnce(); });
    queued = p;
    chain = p.catch(() => {});
    return p;
  }

  const battles = () => need().allBattles();

  return {
    async start() {
      if (started) return;
      started = true;
      store = openStore(demo ? ':memory:' : dbFile);
      if (demo) {
        fillDemo(store, nowMs());
        return;
      }
      if (!folder) return;
      await request();
      if (stopped) return;
      interval = setInterval(() => { request().catch(() => {}); }, scanIntervalMs);
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      if (interval) clearInterval(interval);
      if (followUp) clearTimeout(followUp);
      interval = null;
      followUp = null;
      await chain.catch(() => {});
      await watcher?.stop();
      store?.close();
    },

    status() {
      const s = need();
      const c = s.counts();
      const lastScan = s.getMeta('lastScan');
      return {
        demo: Boolean(demo),
        folder,
        folderFound: Boolean(folder) && folderFound,
        watching: Boolean(folder) && started && !stopped && folderFound,
        lastScan: lastScan === null ? null : Number(lastScan),
        battles: c.battles,
        pending: folder ? s.pendingCount() : 0,
        skipped: folder ? s.skipped(50) : [],
        parserVersion: PARSER_VERSION,
        firstBattle: c.firstBattle,
        lastBattle: c.lastBattle,
      };
    },

    overview({ range = '7d' } = {}) {
      return stats.overview(battles(), range, nowMs());
    },

    matches({ q = '', mode = '', map = '', result = '', limit = 50, offset = 0 } = {}) {
      const lim = int(limit, 50, 1, 200);
      const off = int(offset, 0, 0, 1_000_000_000);
      const res = need().matches({ q: text(q), mode: text(mode), map: text(map), result: ['success', 'fail', 'none'].includes(result) ? result : '', limit: lim, offset: off });
      return { total: res.total, limit: lim, offset: off, items: res.items.map(stats.matchRow) };
    },

    match(id) {
      if (!Number.isInteger(id) || id < 1) return null;
      const b = need().battle(id);
      if (!b) return null;
      const row = stats.matchRow(b);
      const teams = new Map();
      for (const p of b.roster) {
        const s = stats.statsOf(p.raw) ?? stats.statsOf({});
        const key = Number.isInteger(p.team) ? p.team : null;
        if (!teams.has(key)) teams.set(key, []);
        teams.get(key).push({
          name: typeof p.name === 'string' ? p.name : '',
          clanTag: typeof p.clanTag === 'string' ? p.clanTag : '',
          isMe: p.isMe === true,
          squadId: Number.isInteger(p.squadId) ? p.squadId : null,
          country: typeof p.country === 'string' ? p.country : null,
          rank: Number.isInteger(p.rank) ? p.rank : null,
          score: s.score, kills: s.kills, assists: s.assists, deaths: s.deaths, captures: s.captures,
        });
      }
      const order = (t) => (t === row.team ? -1 : t === null ? Number.MAX_SAFE_INTEGER : t);
      return {
        match: {
          ...row,
          timeLimit: Number.isInteger(b.timeLimit) ? b.timeLimit : null,
          scoreLimit: Number.isInteger(b.scoreLimit) ? b.scoreLimit : null,
          environment: b.environment ?? null,
          weather: b.weather ?? null,
          gameVersion: Number.isInteger(b.gameVersion) ? b.gameVersion : null,
        },
        teams: [...teams.entries()]
          .sort((a, c) => order(a[0]) - order(c[0]))
          .map(([team, players]) => ({ team, players: players.sort((a, c) => c.score - a.score || a.name.localeCompare(c.name)) })),
        parserVersion: b.parserVersion,
        unknownParts: Number.isInteger(b.unknownParts) ? b.unknownParts : 0,
      };
    },

    vehicles({ range = 'all' } = {}) {
      return stats.vehicles(battles(), range, nowMs());
    },

    exportRows({ range = 'all' } = {}) {
      return stats.exportRows(battles(), range, nowMs());
    },

    summary() {
      return stats.summary(battles(), nowMs(), APP);
    },

    async rescan() {
      need();
      if (demo || !folder) return { ...ZERO };
      const r = await request();
      return { imported: r.imported, skipped: r.skipped, pending: r.pending, unchanged: r.unchanged };
    },
  };
}
