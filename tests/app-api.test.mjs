// The requests the page makes, sent to the real server.mjs around tests/fake-backend.mjs, and
// checks that the fake's answers have the shapes in docs/api.md (so the page is built against the
// contract, not against the fake). Loopback only, test ports 5620-5649.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startApp, request, reading, writing } from './helpers.mjs';
import { fakeBackend } from './fake-backend.mjs';
import { matchQuery } from '../public/app.js';

const NOW = Date.UTC(2026, 11, 14, 21, 0);
const backend = (opts = {}) => fakeBackend({ now: () => NOW, ...opts });
const KILLS = ['air', 'ground', 'naval', 'total'];
const keys = (o) => Object.keys(o).sort();

function assertMatchRow(m) {
  assert.deepEqual(keys(m), ['file', 'id', 'inSquad', 'level', 'lineup', 'map', 'me', 'mission', 'mode', 'modeLabel', 'players', 'result', 'startTime', 'team', 'timePlayed'].sort());
  assert.ok([null, 'success', 'fail'].includes(m.result));
  assert.deepEqual(keys(m.me.kills), [...KILLS].sort());
  assert.deepEqual(keys(m.me), ['assists', 'captures', 'deaths', 'kills', 'raw', 'score'].sort());
  for (const v of m.lineup) assert.deepEqual(keys(v), ['label', 'rank', 'type', 'vehicle']);
}

test('the page\'s session: token, then reads with it', async (t) => {
  const { port } = await startApp(t, { backend: backend() });
  const s = await request(port, { path: '/api/session', headers: { 'x-telemetry': '1', 'sec-fetch-site': 'same-origin' } });
  assert.equal(s.status, 200);
  assert.equal(s.json.canWrite, true);
  assert.equal(s.json.demo, false);
  const h = reading(s.json.token);
  for (const range of ['session', 'today', '7d', '30d', 'all']) {
    const o = await request(port, { path: `/api/overview?range=${range}`, headers: h });
    assert.equal(o.status, 200, range);
    assert.deepEqual(keys(o.json), ['battles', 'byMap', 'byMode', 'empty', 'from', 'kd', 'label', 'perBattle', 'range', 'records', 'recordsSkipped', 'results', 'sessions', 'timePlayed', 'to', 'totals', 'trend'].sort());
    assert.deepEqual(keys(o.json.results), ['fail', 'notRecorded', 'success']);
    assert.deepEqual(keys(o.json.totals.kills), [...KILLS].sort());
    for (const p of o.json.trend) assert.deepEqual(keys(p), ['deaths', 'kills', 'map', 'matchId', 'score', 'startTime']);
    for (let i = 1; i < o.json.trend.length; i++) assert.ok(o.json.trend[i].startTime >= o.json.trend[i - 1].startTime, 'trend is chronological');
    for (const r of o.json.records) {
      assert.deepEqual(keys(r).filter((k) => k !== 'inRange'), ['key', 'label', 'map', 'matchId', 'startTime', 'unit', 'value']);
      if (r.inRange) assert.ok(range !== 'all' && r.inRange.value < r.value, 'inRange only on a shorter range, and only when smaller');
    }
    assert.ok(o.json.sessions.length <= 10);
  }
  const list = await request(port, { path: `/api/matches?${matchQuery({ result: 'none' })}`, headers: h });
  assert.equal(list.status, 200);
  assert.ok(list.json.items.length > 0);
  for (const m of list.json.items) {
    assertMatchRow(m);
    assert.equal(m.result, null);
  }
  const one = await request(port, { path: `/api/matches/${list.json.items[0].id}`, headers: h });
  assert.equal(one.status, 200);
  assert.deepEqual(keys(one.json), ['match', 'parserVersion', 'teams', 'unknownParts']);
  for (const k of ['timeLimit', 'scoreLimit', 'environment', 'weather', 'gameVersion']) assert.ok(k in one.json.match, k);
  assert.equal(one.json.teams[0].players.filter((p) => p.isMe).length, 1, 'your team first, you in it once');
  const v = await request(port, { path: '/api/vehicles?range=all', headers: h });
  assert.equal(v.status, 200);
  assert.match(v.json.note, /doesn't say which vehicle made each kill/);
  const st = await request(port, { path: '/api/status', headers: h });
  assert.equal(st.status, 200);
  assert.ok(Array.isArray(st.json.skipped));
  const csv = await request(port, { path: '/api/export?format=csv&range=7d', headers: h });
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-disposition'], /filename="telemetry-7d\.csv"/);
  const rescan = await request(port, { method: 'POST', path: '/api/rescan', headers: writing(port, s.json.token), body: {} });
  assert.equal(rescan.status, 200);
  assert.deepEqual(keys(rescan.json), ['imported', 'pending', 'skipped', 'unchanged']);
});

test('an old token gets code "session", which the page turns into "reload"', async (t) => {
  const { port } = await startApp(t, { backend: backend() });
  const r = await request(port, { path: '/api/overview', headers: reading('an-old-token-from-before-a-restart') });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'session');
});

test('the demo says so, and can\'t rescan', async (t) => {
  const { port } = await startApp(t, { backend: backend({ demo: true }), demo: true });
  const s = await request(port, { path: '/api/session', headers: { 'x-telemetry': '1' } });
  assert.equal(s.json.demo, true);
  assert.equal(s.json.canWrite, false);
});

test('no battles: the overview is empty and every list is empty', async (t) => {
  const { port, session } = await startApp(t, { backend: backend({ count: 0 }) });
  const h = reading(session.token);
  const o = await request(port, { path: '/api/overview?range=7d', headers: h });
  assert.equal(o.json.empty, true);
  assert.equal(o.json.kd, null);
  assert.equal(o.json.perBattle.kills, null);
  assert.deepEqual(o.json.trend, []);
  const list = await request(port, { path: '/api/matches', headers: h });
  assert.equal(list.json.total, 0);
});
