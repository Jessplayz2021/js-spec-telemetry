// Watching the replay folder: fs.watch where it works (a hint that something changed), with the
// periodic scan in lib/backend.mjs as the safety net. Watching never opens a file for writing.

import nodeFs from 'node:fs';

/**
 * Watches `dir` (not recursive) and calls `onChange()` after things settle for `debounceMs`.
 * -> { start() -> boolean, stop(), active }
 */
export function createWatcher({ dir, onChange, debounceMs = 1500, log = console, watch = nodeFs.watch }) {
  let watcher = null;
  let timer = null;
  const fire = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; onChange(); }, debounceMs);
  };
  const api = {
    get active() { return watcher !== null; },
    /** Starts watching if not already. -> true if watching. */
    start() {
      if (watcher) return true;
      try {
        const w = watch(dir, { persistent: true, recursive: false });
        w.on('change', (_type, name) => {
          // Only replay files matter; the index (replays.wdb) changes too but is never read.
          if (name === null || name === undefined || /\.wrpl$/i.test(String(name))) fire();
        });
        w.on('error', () => {
          // The folder went away or can't be watched: the periodic scan carries on.
          api.stop();
        });
        watcher = w;
        return true;
      } catch (err) {
        if (err?.code !== 'ENOENT') log.warn?.(`TELEMETRY: can't watch the replay folder (${err?.code ?? 'error'}); checking it every so often instead.`);
        watcher = null;
        return false;
      }
    },
    /** Stops watching. -> a promise that settles once the watcher has really closed. */
    stop() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!watcher) return Promise.resolve();
      const w = watcher;
      watcher = null;
      return new Promise((resolve) => {
        // The handle itself goes once libuv has run its close callbacks: a moment after 'close'.
        w.once('close', () => setTimeout(resolve, 5));
        try { w.close(); } catch { resolve(); }
      });
    },
  };
  return api;
}
