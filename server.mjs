// JS SPEC // TELEMETRY - your War Thunder battles, read from the game's own replays. Plain Node,
// no dependencies (SQLite is Node's built-in node:sqlite).
//   node server.mjs          then open http://127.0.0.1:4195
//   node server.mjs --demo   made-up battles on http://127.0.0.1:4205 (nothing real is read)
//
// Post-match only and offline: TELEMETRY reads finished replay files from the replay folder
// (read-only: never written, renamed or locked) and never touches the game, its process or the
// network. The backend (lib/backend.mjs) owns the database, the importer and the statistics;
// this file is the door: who may ask, which routes exist, and JSON in and out. See docs/api.md.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRemote, remoteConfigPath, remoteGate, remoteBanner, PRIVATE_MESSAGE, REMOTE_OFF } from './lib/remote.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const APP = 'JS SPEC // TELEMETRY';
export const VERSION = '1.0';
export const DEFAULT_PORT = 4195;
export const DEMO_PORT = 4205;
export const APP_HEADER = 'x-telemetry';
export const TOKEN_HEADER = 'x-telemetry-token';
export const RANGES = Object.freeze(['session', 'today', '7d', '30d', 'all']);
export const PHONE_READ_ONLY = 'The phone is read-only: rescan on the PC.';

const HTML = 'text/html; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';
const PNG = 'image/png';
const CSS = 'text/css; charset=utf-8';
const FONT = 'font/woff2';
const SW_FILE = 'public/sw.js';
const js = (name) => [`/${name}`, [`public/${name}`, JS]];

// Only these files are served - nothing else on disk is reachable. tests/server.test.mjs checks
// that every file in public/ is listed here and every file listed here exists.
export const STATIC = Object.freeze(Object.fromEntries([
  ['/', ['public/index.html', HTML]],
  ['/index.html', ['public/index.html', HTML]],
  ['/app.css', ['public/app.css', CSS]],
  ['/overview.css', ['public/overview.css', CSS]],
  ['/pages.css', ['public/pages.css', CSS]],
  js('app.js'),
  js('chart.js'),
  js('soundtrack.js'),
  js('film.js'),
  js('scenes.js'),
  js('silhouettes.js'),
  js('pwa.js'),
  js('sw.js'),
  ['/favicon.svg', ['public/favicon.svg', 'image/svg+xml']],
  ['/manifest.webmanifest', ['public/manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
  ['/apple-touch-icon.png', ['public/icons/icon-180.png', PNG]],
  ['/icons/icon-180.png', ['public/icons/icon-180.png', PNG]],
  ['/icons/icon-512.png', ['public/icons/icon-512.png', PNG]],
  ...['antonio', 'karla', 'permanent-marker', 'patrick-hand'].map((name) => [`/fonts/${name}.woff2`, [`public/fonts/${name}.woff2`, FONT]]),
  ['/fonts/LICENCES.txt', ['public/fonts/LICENCES.txt', 'text/plain; charset=utf-8']],
]));

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
});

const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost']);
const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** TELEMETRY only ever listens on 127.0.0.1. -> null if fine, else the message to print. */
export function bindProblem(host) {
  if (String(host) === '127.0.0.1') return null;
  return `Refusing to listen on HOST=${String(host).slice(0, 60)}: TELEMETRY only listens on 127.0.0.1. For your phone, use Tailscale Serve (see the README), never a LAN address.`;
}

/** Where War Thunder keeps its replays on Windows, unless TELEMETRY_REPLAYS says otherwise. */
export function defaultReplaysDir(env = process.env) {
  if (env.TELEMETRY_REPLAYS) return path.resolve(env.TELEMETRY_REPLAYS);
  const local = env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  return path.join(local, 'WarThunder', 'Replays');
}

/** The database, in this folder's data/ (kept out of Git), unless TELEMETRY_DB says otherwise. */
export function defaultDbFile(env = process.env) {
  return env.TELEMETRY_DB ? path.resolve(env.TELEMETRY_DB) : path.join(ROOT, 'data', 'telemetry.db');
}

// The service worker's cache name follows the files it caches: its BUILD line is stamped with a
// hash of every file served from STATIC, so any change to the page gives the browser a new worker.
const SW_BUILD_LINE = "const BUILD = 'dev';";
export async function serviceWorkerSource(root = ROOT) {
  const hash = crypto.createHash('sha256');
  for (const file of [...new Set(Object.values(STATIC).map(([f]) => f))].sort()) {
    hash.update(`${file}\0`).update(await fs.readFile(path.join(root, file)));
  }
  const src = await fs.readFile(path.join(root, SW_FILE), 'utf8');
  if (!src.includes(SW_BUILD_LINE)) throw new Error(`${SW_FILE} has no BUILD line to stamp.`);
  return src.replace(SW_BUILD_LINE, `const BUILD = '${hash.digest('hex').slice(0, 12)}';`);
}

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extra });
  res.end(payload);
}

/**
 * The door. On the PC: Host exactly 127.0.0.1:<port> or localhost:<port>, from a loopback
 * connection, with no proxy headers. From the phone: Tailscale Serve, a host from remote.json and
 * an allowed Tailscale-User-Login (lib/remote.mjs, shared with the family).
 * -> { ok: true, remote: false } | { ok: true, remote: true, login } | { ok: false, status }
 */
export function hostGate(req, port, remote = REMOTE_OFF) {
  if (!LOOPBACK_PEERS.has(req.socket?.remoteAddress)) return { ok: false, status: 421 };
  const host = String(req.headers.host ?? '').toLowerCase();
  const name = host.replace(/:\d+$/, '');
  const loopbackOk = LOOPBACK_NAMES.has(name) && host === `${name}:${port}`;
  return remoteGate({ loopbackOk, headers: req.headers, port, remote });
}

/** Origins that may read /health cross-origin: the hub on another local port, or the tailnet name. */
export function healthCorsAllowed(origin, remote = REMOTE_OFF) {
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return true;
  const m = /^https:\/\/([^/:]+)(:\d+)?$/.exec(origin);
  return Boolean(m && remote?.enabled && remote.hosts.includes(m[1].toLowerCase()));
}

/** A fresh random token for this run of the server: handed to the page, kept in memory only. */
export function createSession(token = crypto.randomBytes(32).toString('base64url')) {
  const want = Buffer.from(token);
  return {
    token,
    check(given) {
      if (typeof given !== 'string') return false;
      const got = Buffer.from(given);
      return got.length === want.length && crypto.timingSafeEqual(got, want);
    },
  };
}

const SESSION_ENDED = 'This page\'s session has ended (TELEMETRY restarted). Reload.';

/**
 * Every API read but the hub's /api/summary: our header (another site can't send it without a
 * CORS preflight, which this server never answers) and no cross-site Sec-Fetch-Site.
 * `needsToken` for everything except /api/session, which hands the token out.
 */
export function readProblem(req, { session, needsToken }) {
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return { status: 403, error: 'Refused: cross-site request.' };
  if (req.headers[APP_HEADER] !== '1') return { status: 403, error: 'Missing app header.' };
  if (needsToken && !session.check(req.headers[TOKEN_HEADER])) return { status: 403, code: 'session', error: SESSION_ENDED };
  return null;
}

/** This page's own origin: http://127.0.0.1:<port> or http://localhost:<port> on the PC, https://<tailnet host>:<port> on the phone. */
const pageOrigin = (req, gate) => `${gate?.remote ? 'https' : 'http'}://${String(req.headers.host ?? '').toLowerCase()}`;

// The JSON Content-Types a write may have, lower-cased with spaces removed (as QUOTES, IDM #117).
const JSON_TYPES = new Set(['application/json', 'application/json;charset=utf-8', 'application/json;charset="utf-8"']);

/**
 * The one write (rescan): a POST with our header, a JSON body, an Origin that is exactly this
 * page's own, no Sec-Fetch-Site other than same-origin, and the session token. -> null or a refusal.
 */
export function writeProblem(req, gate, session) {
  if (req.headers[APP_HEADER] !== '1') return { status: 403, error: 'Missing app header.' };
  const type = String(req.headers['content-type'] ?? '').toLowerCase().replace(/\s+/g, '');
  if (!JSON_TYPES.has(type)) return { status: 415, error: 'Send JSON (Content-Type: application/json).' };
  const host = String(req.headers.host ?? '').toLowerCase();
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !host || origin.toLowerCase() !== pageOrigin(req, gate)) return { status: 403, error: 'Refused: this request did not come from the TELEMETRY page itself.' };
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') return { status: 403, error: 'Refused: cross-site request.' };
  if (!session.check(req.headers[TOKEN_HEADER])) return { status: 403, code: 'session', error: SESSION_ENDED };
  return null;
}

/** Reads and throws away a small body (rescan takes none); refuses anything over `max` bytes. */
function drainBody(req, max = 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        req.pause();
        reject(Object.assign(new Error('Request too big.'), { status: 413 }));
      }
    });
    req.on('end', resolve);
    req.on('error', () => reject(Object.assign(new Error('The request was cut off.'), { status: 400 })));
  });
}

class BadRequest extends Error {
  constructor(message) { super(message); this.status = 400; }
}

/** `range` from a query string: one of RANGES, default `fallback`. Anything else is a 400. */
export function parseRange(params, fallback = '7d') {
  const r = params.get('range');
  if (r === null || r === '') return fallback;
  if (!RANGES.includes(r)) throw new BadRequest(`range must be one of ${RANGES.join(', ')}.`);
  return r;
}

/** A whole number in [min, max] from a query string, default `fallback`. Anything else is a 400. */
export function parseInt10(params, name, { min, max, fallback }) {
  const v = params.get(name);
  if (v === null || v === '') return fallback;
  if (!/^\d{1,9}$/.test(v)) throw new BadRequest(`${name} must be a whole number.`);
  const n = Number(v);
  if (n < min || n > max) throw new BadRequest(`${name} must be between ${min} and ${max}.`);
  return n;
}

/** A short free-text filter (search, mode, map): trimmed, at most 100 characters, no control characters. */
export function parseText(params, name) {
  const v = params.get(name);
  if (v === null) return '';
  const t = v.trim();
  if (t.length > 100) throw new BadRequest(`${name} is too long (100 characters at most).`);
  if (/[\u0000-\u001f\u007f]/.test(t)) throw new BadRequest(`${name} has a control character in it.`);
  return t;
}

/** The match filters for /api/matches. */
export function parseMatchQuery(params) {
  const result = params.get('result') ?? '';
  if (!['', 'success', 'fail', 'none'].includes(result)) throw new BadRequest('result must be success, fail or none.');
  return {
    q: parseText(params, 'q'),
    mode: parseText(params, 'mode'),
    map: parseText(params, 'map'),
    result,
    limit: parseInt10(params, 'limit', { min: 1, max: 200, fallback: 50 }),
    offset: parseInt10(params, 'offset', { min: 0, max: 1_000_000, fallback: 0 }),
  };
}

// The export's columns, in order (docs/api.md, ExportRow).
export const EXPORT_COLUMNS = Object.freeze(['startTime', 'file', 'map', 'mode', 'mission', 'result', 'timePlayed', 'team', 'inSquad',
  'score', 'killsTotal', 'killsAir', 'killsGround', 'killsNaval', 'assists', 'deaths', 'captures', 'lineup']);

/** One CSV cell: quoted when needed, and a leading = + - @ (or tab/CR) made inert for spreadsheets. */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(rows) {
  const lines = [EXPORT_COLUMNS.join(',')];
  for (const r of rows) lines.push(EXPORT_COLUMNS.map((c) => csvCell(r[c])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** The hub's widget, with a fallback when the backend isn't ready. Nothing about other players. */
function safeSummary(backend) {
  try {
    return backend.summary();
  } catch {
    return { app: APP, headline: 'Starting up', items: [] };
  }
}

/**
 * The HTTP server around a backend (lib/backend.mjs or a test double). `canRescan` is false in the
 * demo, which has nothing to scan.
 */
export function createServer({ backend, remote = REMOTE_OFF, demo = false, session = createSession(), log = console } = {}) {
  if (!backend) throw new Error('createServer needs a backend.');
  const server = http.createServer(async (req, res) => {
    try {
      // Only origin-form targets ("/path"): an absolute-form one or "*" names no page of ours,
      // whatever the Host says; nor does "//..." (or "/\"), which a URL parser reads as another host.
      if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//') || req.url.startsWith('/\\')) return send(res, 421, { error: 'Unknown host.' });
      const url = new URL(req.url, 'http://local');
      if (url.host !== 'local') return send(res, 421, { error: 'Unknown host.' });
      const gate = hostGate(req, server.address()?.port, remote);
      if (gate.status === 403) return send(res, 403, PRIVATE_MESSAGE, 'text/plain; charset=utf-8');
      if (!gate.ok) return send(res, 421, { error: 'Unknown host.' });
      const route = url.pathname;
      const head = req.method === 'HEAD';

      if (route === '/api/rescan') {
        if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' }, undefined, { Allow: 'POST' });
        const bad = writeProblem(req, gate, session);
        if (bad) return send(res, bad.status, { error: bad.error, ...(bad.code ? { code: bad.code } : {}) }, undefined, { Connection: 'close' });
        if (gate.remote) return send(res, 403, { error: PHONE_READ_ONLY, code: 'read-only' }, undefined, { Connection: 'close' });
        await drainBody(req);
        if (demo) return send(res, 409, { error: 'The demo has nothing to scan.', code: 'demo' });
        return send(res, 200, await backend.rescan());
      }
      if (req.method !== 'GET' && !head) return send(res, 405, { error: 'Only reading here.' }, undefined, { Allow: 'GET, HEAD', Connection: 'close' });

      if (route === '/health') {
        const origin = String(req.headers.origin ?? '');
        const cors = healthCorsAllowed(origin, remote) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
        return send(res, 200, head ? '' : { ok: true, app: APP, version: VERSION, demo }, undefined, cors);
      }
      if (route === '/api/summary') return send(res, 200, head ? '' : safeSummary(backend));

      if (route.startsWith('/api/')) {
        const bad = readProblem(req, { session, needsToken: route !== '/api/session' });
        if (bad) return send(res, bad.status, { error: bad.error, ...(bad.code ? { code: bad.code } : {}) });
        const p = url.searchParams;
        const json = (body) => send(res, 200, head ? '' : body);
        if (route === '/api/session') {
          return json({ app: APP, version: VERSION, demo, token: session.token, from: gate.remote ? 'phone' : 'pc', canWrite: !gate.remote && !demo });
        }
        if (route === '/api/status') return json(backend.status());
        if (route === '/api/overview') return json(backend.overview({ range: parseRange(p, '7d') }));
        if (route === '/api/matches') return json(backend.matches(parseMatchQuery(p)));
        const m = /^\/api\/matches\/(\d{1,9})$/.exec(route);
        if (m) {
          const detail = backend.match(Number(m[1]));
          return detail ? json(detail) : send(res, 404, { error: 'No battle with that number.' });
        }
        if (route === '/api/vehicles') return json(backend.vehicles({ range: parseRange(p, 'all') }));
        if (route === '/api/export') {
          const format = p.get('format') ?? 'csv';
          if (format !== 'csv' && format !== 'json') throw new BadRequest('format must be csv or json.');
          const range = parseRange(p, 'all');
          const rows = backend.exportRows({ range });
          const name = `telemetry-${range}.${format}`;
          const disposition = { 'Content-Disposition': `attachment; filename="${name}"` };
          if (format === 'json') return send(res, 200, head ? '' : JSON.stringify(rows, null, 2), 'application/json; charset=utf-8', disposition);
          return send(res, 200, head ? '' : exportCsv(rows), 'text/csv; charset=utf-8', disposition);
        }
        return send(res, 404, { error: 'No such API route.' });
      }

      const entry = STATIC[route];
      if (!entry) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      const body = entry[0] === SW_FILE ? await serviceWorkerSource() : await fs.readFile(path.join(ROOT, entry[0]));
      return send(res, 200, head ? '' : body, entry[1]);
    } catch (err) {
      if (err?.status && err.status < 500) {
        if (!res.headersSent && !res.destroyed) send(res, err.status, { error: err.message }, undefined, { Connection: 'close' });
        return;
      }
      log.error?.(err?.stack ?? err);
      if (!res.headersSent && !res.destroyed) send(res, 500, { error: 'Something broke on the server - check the window TELEMETRY runs in.' });
    }
  });
  return server;
}

/** Starts TELEMETRY. Used by the command line and the startup tests. -> { server, port, backend } */
export async function start({
  HOST = '127.0.0.1', PORT = DEFAULT_PORT, demo = false, remote = null, env = process.env, log = console,
  backend = null, replaysDir = undefined, dbFile = undefined,
} = {}) {
  const bad = bindProblem(HOST);
  if (bad) throw new Error(bad);
  // ~/.jsspec/remote.json, shared by the family (JSSPEC_REMOTE points elsewhere). Never in the demo.
  const rem = demo ? REMOTE_OFF : (remote ?? loadRemote(remoteConfigPath(env)));
  let be = backend;
  if (!be) {
    const { createBackend } = await import('./lib/backend.mjs');
    const folder = demo ? null : (replaysDir === undefined ? defaultReplaysDir(env) : replaysDir);
    const file = demo ? ':memory:' : (dbFile ?? defaultDbFile(env));
    if (file !== ':memory:') await fs.mkdir(path.dirname(file), { recursive: true });
    be = await createBackend({ dbFile: file, replaysDir: folder, demo, log });
    await be.start();
  }
  const server = createServer({ backend: be, remote: rem, demo, log });
  server.on('close', () => { if (!backend) be.stop?.().catch(() => {}); });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, () => { server.off('error', reject); resolve(); });
  });
  const port = server.address().port;
  const st = be.status();
  log.info?.(`\n  JS SPEC // TELEMETRY${demo ? ' - DEMO MODE (made-up battles)' : ''}`);
  log.info?.(`  Page:        http://127.0.0.1:${port}`);
  if (!demo) log.info?.(`  Replays:     ${st.folder ?? '(none)'}${st.folderFound ? ' (read-only)' : ' - not found yet'}`);
  log.info?.(`  Battles:     ${st.battles}`);
  log.info?.(`  ${remoteBanner(port, rem)}`);
  log.info?.('  Ctrl+C to stop.\n');
  return { server, port, backend: be };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2);
  const demo = argv.includes('--demo') || process.env.TELEMETRY_DEMO === '1';
  const HOST = process.env.HOST ?? '127.0.0.1';
  if (bindProblem(HOST)) {
    console.error(`\n  ${bindProblem(HOST)}\n`);
    process.exit(1);
  }
  const PORT = Number(process.env.PORT ?? (demo ? DEMO_PORT : DEFAULT_PORT));
  let running = null;
  const stop = async () => {
    try { await running?.backend?.stop?.(); } finally { process.exit(0); }
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    running = await start({ HOST, PORT, demo });
  } catch (err) {
    if (err.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is busy - TELEMETRY is probably already running. Try http://127.0.0.1:${PORT}\n`);
    else console.error(`\n  ${err.message}\n`);
    process.exit(1);
  }
}
