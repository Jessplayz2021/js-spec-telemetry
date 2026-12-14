// The server: who may talk to it, which routes exist, what each refuses, and that it hands the
// backend only checked values. The backend here is a recording stand-in; lib/backend.mjs has its
// own tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, REMOTE, startApp, request, reading, writing, viaServe, quietLog } from './helpers.mjs';
import {
  STATIC, SECURITY_HEADERS, DEFAULT_PORT, DEMO_PORT, APP, EXPORT_COLUMNS,
  bindProblem, healthCorsAllowed, defaultReplaysDir, defaultDbFile, csvCell, exportCsv, start,
} from '../server.mjs';

// Part 1 of 2: the page (public/) arrives in part 2, which removes this skip.
const PAGE_SKIP = !fs.existsSync(path.join(ROOT, 'public', 'index.html')) && 'the page (public/) arrives in part 2';

/** A stand-in backend that records what it was asked. */
function stub(overrides = {}) {
  const calls = [];
  const rec = (name, value) => (arg) => { calls.push([name, arg]); return typeof value === 'function' ? value(arg) : value; };
  const b = {
    calls,
    status: rec('status', { demo: false, folder: 'X:/replays', folderFound: true, watching: true, lastScan: 1, battles: 2, pending: 0, skipped: [], parserVersion: '0.1.1', firstBattle: 1, lastBattle: 2 }),
    overview: rec('overview', (a) => ({ range: a.range, empty: true })),
    matches: rec('matches', (a) => ({ total: 0, limit: a.limit, offset: a.offset, items: [] })),
    match: rec('match', (id) => (id === 7 ? { match: { id: 7 }, teams: [], parserVersion: '0.1.1', unknownParts: 0 } : null)),
    vehicles: rec('vehicles', (a) => ({ range: a.range, items: [] })),
    exportRows: rec('exportRows', [{ startTime: '2026-12-01T20:00:00.000Z', file: 'a,b.wrpl', map: '=HYPERLINK("x")', mode: 'Ground', mission: 'm', result: null, timePlayed: 600, team: 1, inSquad: false, score: 100, killsTotal: 3, killsAir: 1, killsGround: 2, killsNaval: 0, assists: 1, deaths: 1, captures: 0, lineup: 'a | b' }]),
    summary: rec('summary', { app: APP, headline: 'No battles yet', items: [] }),
    rescan: async () => { calls.push(['rescan']); return { imported: 1, skipped: 0, pending: 0, unchanged: 5 }; },
    ...overrides,
  };
  return b;
}

test('ports: 4195 for the app and 4205 for the demo', () => {
  assert.equal(DEFAULT_PORT, 4195);
  assert.equal(DEMO_PORT, 4205);
});

test('only ever listens on 127.0.0.1', () => {
  assert.equal(bindProblem('127.0.0.1'), null);
  for (const h of ['0.0.0.0', '::', 'localhost', '192.168.1.5', '100.64.1.1', '']) assert.match(bindProblem(h), /only listens on 127\.0\.0\.1/);
});

test('the replay folder and database: War Thunder\'s folder and data/, unless the settings say otherwise', () => {
  assert.equal(defaultReplaysDir({ LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }), path.join('C:\\Users\\x\\AppData\\Local', 'WarThunder', 'Replays'));
  assert.equal(defaultReplaysDir({ TELEMETRY_REPLAYS: 'D:\\wt' }), path.resolve('D:\\wt'));
  assert.equal(defaultDbFile({}), path.join(ROOT, 'data', 'telemetry.db'));
  assert.equal(defaultDbFile({ TELEMETRY_DB: 'D:\\t.db' }), path.resolve('D:\\t.db'));
});

test('every file in public/ is in STATIC, and every STATIC file exists', { skip: PAGE_SKIP }, () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
  const onDisk = walk(path.join(ROOT, 'public')).map((f) => path.relative(ROOT, f).split(path.sep).join('/')).sort();
  const served = [...new Set(Object.values(STATIC).map(([f]) => f))].sort();
  assert.deepEqual(served, onDisk);
});

test('the page and every file it needs are served, with the security headers', { skip: PAGE_SKIP }, async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  for (const route of Object.keys(STATIC)) {
    const r = await request(port, { path: route });
    assert.equal(r.status, 200, route);
    assert.equal(r.headers['content-type'], STATIC[route][1], route);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers[k.toLowerCase()], v, `${route} ${k}`);
  }
  const sw = await request(port, { path: '/sw.js' });
  assert.match(sw.text, /const BUILD = '[0-9a-f]{12}';/);
});

test('CSP: scripts, styles and requests only to TELEMETRY itself', () => {
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self';/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:|\*|blob:/);
});

test('nothing else on disk is reachable', async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  for (const p of ['/server.mjs', '/package.json', '/lib/wrpl.js', '/lib/backend.mjs', '/data/telemetry.db', '/../server.mjs', '/%2e%2e/server.mjs', '/public/app.js', '/tests/helpers.mjs', '/.git/config', '/docs/api.md']) {
    const r = await request(port, { path: p });
    assert.equal(r.status, 404, p);
  }
});

test('the door: a wrong Host, an absolute or // target, or a proxied request without Tailscale is refused', async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  for (const headers of [{ host: 'evil.example' }, { host: `127.0.0.1:${port + 1}` }, { host: `localhost:${port}`, 'x-forwarded-for': '1.2.3.4' }, { host: `${'pc.tailnet.ts.net'}:${port}` }]) {
    const r = await request(port, { path: '/health', headers });
    assert.equal(r.status, 421, JSON.stringify(headers));
  }
  for (const p of ['//evil.example/', 'http://evil.example/', '/\\evil']) {
    const r = await request(port, { path: p });
    assert.equal(r.status, 421, p);
  }
  assert.equal((await request(port, { path: '/health', headers: { host: `localhost:${port}` } })).status, 200);
});

test('the phone: an allowed Tailscale login reads, anyone else gets "private"', async (t) => {
  const { port } = await startApp(t, { backend: stub(), remote: REMOTE });
  const ok = await request(port, { path: '/api/session', headers: { ...viaServe(port), 'x-telemetry': '1' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.from, 'phone');
  assert.equal(ok.json.canWrite, false);
  const other = await request(port, { path: '/api/session', headers: { ...viaServe(port, 'someone@else.example'), 'x-telemetry': '1' } });
  assert.equal(other.status, 403);
  assert.equal(other.text, 'This app is private.');
});

test('/health and /api/summary need no header; /health allows the hub to read it', async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  const h = await request(port, { path: '/health', headers: { origin: 'http://127.0.0.1:4180' } });
  assert.deepEqual(h.json, { ok: true, app: APP, version: '1.0', demo: false });
  assert.equal(h.headers['access-control-allow-origin'], 'http://127.0.0.1:4180');
  const evil = await request(port, { path: '/health', headers: { origin: 'https://evil.example' } });
  assert.equal(evil.headers['access-control-allow-origin'], undefined);
  const s = await request(port, { path: '/api/summary' });
  assert.equal(s.status, 200);
  assert.equal(s.json.headline, 'No battles yet');
  assert.equal(healthCorsAllowed('https://pc.tailnet.ts.net', REMOTE), true);
  assert.equal(healthCorsAllowed('https://pc.tailnet.ts.net'), false);
});

test('the hub\'s summary still answers if the backend throws', async (t) => {
  const { port } = await startApp(t, { backend: stub({ summary: () => { throw new Error('not ready'); } }) });
  const s = await request(port, { path: '/api/summary' });
  assert.equal(s.status, 200);
  assert.equal(s.json.app, APP);
});

test('reads: the app header is needed everywhere, the token everywhere but /api/session', async (t) => {
  const b = stub();
  const { port } = await startApp(t, { backend: b });
  const s = await request(port, { path: '/api/session', headers: { 'x-telemetry': '1' } });
  assert.equal(s.status, 200);
  assert.deepEqual(Object.keys(s.json).sort(), ['app', 'canWrite', 'demo', 'from', 'token', 'version']);
  assert.equal(s.json.token, 'test-token-0123456789');
  assert.equal(s.json.canWrite, true);
  assert.equal((await request(port, { path: '/api/session' })).status, 403);
  for (const p of ['/api/status', '/api/overview', '/api/matches', '/api/matches/7', '/api/vehicles', '/api/export']) {
    assert.equal((await request(port, { path: p })).status, 403, `${p} no header`);
    const noToken = await request(port, { path: p, headers: { 'x-telemetry': '1' } });
    assert.equal(noToken.status, 403, `${p} no token`);
    assert.equal(noToken.json.code, 'session');
    assert.equal((await request(port, { path: p, headers: reading('wrong-token-0123456789') })).status, 403, `${p} wrong token`);
    assert.equal((await request(port, { path: p, headers: { ...reading(), 'sec-fetch-site': 'cross-site' } })).status, 403, `${p} cross-site`);
    assert.equal((await request(port, { path: p, headers: reading() })).status, 200, p);
  }
  // Each route reached the backend exactly once, and only once every check had passed.
  assert.deepEqual(b.calls.map(([n]) => n), ['status', 'overview', 'matches', 'match', 'vehicles', 'exportRows']);
});

test('reads: the query is checked before the backend sees it', async (t) => {
  const b = stub();
  const { port } = await startApp(t, { backend: b });
  const get = (p) => request(port, { path: p, headers: reading() });
  assert.equal((await get('/api/overview')).json.range, '7d');
  assert.equal((await get('/api/overview?range=session')).json.range, 'session');
  assert.equal((await get('/api/vehicles')).json.range, 'all');
  for (const p of ['/api/overview?range=1y', '/api/overview?range=ALL', '/api/matches?limit=0', '/api/matches?limit=201', '/api/matches?limit=-1',
    '/api/matches?limit=1e3', '/api/matches?offset=x', '/api/matches?result=win', `/api/matches?q=${'a'.repeat(101)}`, '/api/matches?q=a%00b',
    '/api/export?format=xlsx', '/api/vehicles?range=x']) {
    const r = await get(p);
    assert.equal(r.status, 400, p);
    assert.equal(typeof r.json.error, 'string', p);
  }
  b.calls.length = 0;
  await get('/api/matches?q=%20golden%20&mode=air_ground_Dom&result=none&limit=20&offset=40');
  assert.deepEqual(b.calls, [['matches', { q: 'golden', mode: 'air_ground_Dom', map: '', result: 'none', limit: 20, offset: 40 }]]);
  b.calls.length = 0;
  await get('/api/matches');
  assert.deepEqual(b.calls, [['matches', { q: '', mode: '', map: '', result: '', limit: 50, offset: 0 }]]);
});

test('a battle by number, or a 404', async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  assert.equal((await request(port, { path: '/api/matches/7', headers: reading() })).json.match.id, 7);
  assert.equal((await request(port, { path: '/api/matches/8', headers: reading() })).status, 404);
  for (const p of ['/api/matches/7a', '/api/matches/-1', '/api/matches/1234567890', '/api/matches/7/x', '/api/nope']) {
    assert.equal((await request(port, { path: p, headers: reading() })).status, 404, p);
  }
});

test('export: CSV with a fixed column order, spreadsheet formulas made inert; JSON as rows', async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  const csv = await request(port, { path: '/api/export?format=csv&range=7d', headers: reading() });
  assert.equal(csv.status, 200);
  assert.equal(csv.headers['content-type'], 'text/csv; charset=utf-8');
  assert.equal(csv.headers['content-disposition'], 'attachment; filename="telemetry-7d.csv"');
  const lines = csv.text.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  assert.equal(lines[0], EXPORT_COLUMNS.join(','));
  assert.match(lines[1], /^2026-12-01T20:00:00\.000Z,"a,b\.wrpl","'=HYPERLINK\(""x""\)",Ground,m,,600,1,false,100,3,1,2,0,1,1,0,a \| b$/);
  const json = await request(port, { path: '/api/export?format=json', headers: reading() });
  assert.equal(json.headers['content-disposition'], 'attachment; filename="telemetry-all.json"');
  assert.equal(json.json[0].killsTotal, 3);
});

test('csvCell: quotes what needs quoting and defuses formulas, numbers untouched', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(-3), '-3');
  assert.equal(csvCell('-3'), "'-3");
  assert.equal(csvCell('+x'), "'+x");
  assert.equal(csvCell('@x'), "'@x");
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell('a\nb'), '"a\nb"');
  assert.equal(exportCsv([]).replace(/^\uFEFF/, ''), `${EXPORT_COLUMNS.join(',')}\r\n`);
});

test('rescan: only from the page itself, on the PC, with every write check', async (t) => {
  const b = stub();
  const { port } = await startApp(t, { backend: b });
  const post = (headers, body = '{}') => request(port, { method: 'POST', path: '/api/rescan', headers, body });
  const good = writing(port);
  const refusals = [
    [{ ...good, 'x-telemetry': undefined }, 403],
    [{ ...good, 'content-type': 'text/plain' }, 415],
    [{ ...good, 'content-type': 'application/json; charset=latin1' }, 415],
    [{ ...good, origin: undefined }, 403],
    [{ ...good, origin: 'http://evil.example' }, 403],
    [{ ...good, origin: `http://127.0.0.1:${port + 1}` }, 403],
    [{ ...good, 'sec-fetch-site': 'same-site' }, 403],
    [{ ...good, 'sec-fetch-site': 'none' }, 403],
    [{ ...good, 'x-telemetry-token': 'nope' }, 403],
  ];
  for (const [headers, status] of refusals) assert.equal((await post(headers)).status, status, JSON.stringify(headers));
  assert.equal(b.calls.length, 0);
  const tooBig = await post(good, JSON.stringify({ pad: 'x'.repeat(5000) }));
  assert.equal(tooBig.status, 413);
  const r = await post(good);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { imported: 1, skipped: 0, pending: 0, unchanged: 5 });
  assert.deepEqual(b.calls, [['rescan']]);
  assert.equal((await request(port, { path: '/api/rescan', headers: reading() })).status, 405);
});

test('rescan: the phone is read-only, and the demo has nothing to scan', async (t) => {
  const b = stub();
  const { port } = await startApp(t, { backend: b, remote: REMOTE });
  const phone = await request(port, { method: 'POST', path: '/api/rescan', headers: { ...viaServe(port), ...reading(), 'content-type': 'application/json', origin: `https://pc.tailnet.ts.net:${port}` }, body: '{}' });
  assert.equal(phone.status, 403);
  assert.equal(phone.json.code, 'read-only');
  const d = await startApp(t, { backend: stub(), demo: true });
  const demo = await request(d.port, { method: 'POST', path: '/api/rescan', headers: writing(d.port), body: '{}' });
  assert.equal(demo.status, 409);
  assert.equal(demo.json.code, 'demo');
  assert.equal((await request(d.port, { path: '/api/session', headers: { 'x-telemetry': '1' } })).json.canWrite, false);
  assert.equal(b.calls.length, 0);
});

test('every other method is refused; HEAD answers with no body', async (t) => {
  const { port } = await startApp(t, { backend: stub() });
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    for (const p of ['/', '/api/status', '/health']) assert.equal((await request(port, { method, path: p, headers: reading() })).status, 405, `${method} ${p}`);
  }
  const head = await request(port, { method: 'HEAD', path: '/api/status', headers: reading() });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
});

test('a backend error is a plain 500, without the details', async (t) => {
  const errors = [];
  const { port } = await startApp(t, { backend: stub({ status: () => { throw new Error('SQLITE secret detail'); } }), log: { ...quietLog, error: (e) => errors.push(e) } });
  const r = await request(port, { path: '/api/status', headers: reading() });
  assert.equal(r.status, 500);
  assert.doesNotMatch(r.text, /secret/);
  assert.equal(errors.length, 1);
});

test('start(): refuses any host but 127.0.0.1, and runs a given backend', async (t) => {
  await assert.rejects(start({ HOST: '0.0.0.0', PORT: 0, backend: stub(), log: quietLog }), /only listens on 127\.0\.0\.1/);
  const { server, port } = await start({ PORT: 0, backend: stub(), remote: { enabled: false, hosts: [], allowedLogins: [] }, log: quietLog });
  t.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));
  assert.equal((await request(port, { path: '/health' })).status, 200);
});
