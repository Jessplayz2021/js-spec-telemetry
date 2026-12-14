// The demo (lib/demo.mjs through the backend): made-up battles, deterministic, enough to show
// every part of the page, and nothing real read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackend } from '../lib/backend.mjs';
import { demoBattles } from '../lib/demo.mjs';
import { quietLog, jsonSafe } from './fixtures.mjs';

const NOW = Date.UTC(2026, 11, 14, 20, 30); // a Monday evening in London

async function demo(t, now = NOW) {
  const be = await createBackend({ dbFile: 'ignored-in-the-demo.db', replaysDir: 'C:/not/read', demo: true, now: () => now, log: quietLog });
  t.after(() => be.stop());
  await be.start();
  return be;
}

test('the demo is deterministic for a given now and moves with now', () => {
  const a = demoBattles(NOW);
  const b = demoBattles(NOW);
  assert.deepEqual(a, b);
  const later = demoBattles(NOW + 86_400_000);
  assert.equal(later.length, a.length);
  assert.equal(later[0].startTime - a[0].startTime, 86_400);
});

test('about 60 made-up battles over the last three weeks, ending shortly before now', () => {
  const list = demoBattles(NOW);
  assert.ok(list.length >= 55 && list.length <= 70, `${list.length} battles`);
  const nowS = NOW / 1000;
  assert.ok(list[0].startTime >= nowS - 24 * 86400, 'within about three weeks');
  assert.ok(list[0].startTime <= nowS - 10 * 86400, 'spread over more than ten days');
  assert.ok(list.at(-1).startTime < nowS && list.at(-1).startTime > nowS - 4 * 3600);
  for (let k = 1; k < list.length; k++) assert.ok(list[k].startTime > list[k - 1].startTime);
  const names = new Set(list.flatMap((b) => b.roster.map((p) => p.name)));
  for (const n of names) assert.match(n, /^Demo /, 'every name is obviously made up');
  assert.ok(list.every((b) => b.roster.filter((p) => p.isMe).length === 1 && b.roster.find((p) => p.isMe).name === 'Demo Pilot'));
});

test('the demo backend fills every part of the page', async (t) => {
  const be = await demo(t);
  const st = be.status();
  assert.equal(st.demo, true);
  assert.equal(st.folder, null, 'nothing real is read');
  assert.equal(st.folderFound, false);
  assert.equal(st.watching, false);
  assert.equal(st.pending, 0);
  assert.deepEqual(st.skipped, []);
  assert.ok(st.battles >= 55);

  const all = be.overview({ range: 'all' });
  assert.ok(all.sessions.length >= 5);
  assert.ok(all.results.success > 0 && all.results.fail > 0 && all.results.notRecorded > 0);
  assert.ok(all.byMode.length >= 4);
  assert.ok(all.byMap.length >= 6);
  assert.deepEqual(all.records.map((r) => r.key), ['score', 'kills', 'groundKills', 'airKills', 'assists', 'captures', 'longest']);
  assert.ok(all.totals.kills.air > 0 && all.totals.kills.ground > 0);
  assert.ok(all.kd > 0);
  assert.ok(all.trend.length === st.battles);
  assert.ok(be.matches({ map: 'Golden Quarry' }).items.some((m) => m.me.kills.total === 11), 'the remembered 11-kill Golden Quarry battle');

  for (const range of ['session', 'today', '7d', '30d']) assert.equal(be.overview({ range }).empty, false, range);
  assert.ok(be.vehicles({ range: 'all' }).items.length >= 6);
  const page = be.matches({ limit: 10 });
  assert.equal(page.items.length, 10);
  const d = be.match(page.items[0].id);
  assert.equal(d.teams.length, 2);
  assert.equal(d.teams[0].players.some((p) => p.isMe), true);
  assert.ok(be.matches({ result: 'none' }).total > 0);
  assert.match(be.summary().headline, /^Last battle: /);
  assert.equal(be.exportRows({ range: 'all' }).length, st.battles);
  assert.deepEqual(await be.rescan(), { imported: 0, skipped: 0, pending: 0, unchanged: 0 });

  const everything = { st, all, v: be.vehicles({}), m: be.matches({}), d, s: be.summary(), e: be.exportRows({}) };
  assert.deepEqual(jsonSafe(everything), []);
  assert.deepEqual(JSON.parse(JSON.stringify(everything)), everything);
});

test('the demo early in the morning still has a last session, just not one today', async (t) => {
  const be = await demo(t, Date.UTC(2026, 11, 15, 0, 20));
  assert.equal(be.overview({ range: 'session' }).empty, false);
  assert.ok(be.overview({ range: '7d' }).battles > 0);
});
