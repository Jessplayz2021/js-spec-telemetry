// Local, synthetic battle summaries. No replay files or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { overview, SESSION_GAP } from '../lib/stats.mjs';
import { reportLines } from '../public/app.js';

const now = Date.UTC(2026, 5, 1, 16) / 1000;
function battle(offset, edit = {}, overrides = {}) {
  return {
    id: 8001, startTime: now + offset, timePlayed: 300, result: null, map: 'Fictional Heights',
    mode: 'arcade', file: 'private-name.wrpl',
    me: { raw: { score: 400, kills: 1, groundKills: 2, navalKills: 0, aiKills: 21,
      assists: 2, deaths: 1, captureZone: 1, ...edit } },
    ...overrides,
  };
}
const sessions = (battles, tick = now + 6000) => overview(battles, 'all', tick * 1000).sessions;

test('the provisional window includes exactly 45 minutes since the last end', () => {
  const list = [battle(0), battle(600)];
  assert.equal(sessions(list, now + 900 + SESSION_GAP)[0].report.settled, false);
  assert.equal(sessions(list, now + 901 + SESSION_GAP)[0].report.settled, true);
  assert.equal(sessions([battle(0, {}, { timePlayed: null })])[0].report.settled, null);
  assert.deepEqual(sessions([]), []);
});

test('session reports use battle time, verified counters and result coverage regardless of overview range', () => {
  const list = [battle(0, {}, { result: 'fail' }), battle(800, { score: 801, navalKills: 1, deaths: 2 }, { result: 'success' }), battle(1200)];
  const [s] = overview(list, 'today', (now + 86400) * 1000).sessions;
  assert.deepEqual(s.report, {
    settled: true, played: 900, results: { success: 1, fail: 1, notRecorded: 1 }, kills: 10, deaths: 4, assists: 6, captures: 3,
    kd: 2.5, killsPerBattle: 3.33, scorePerBattle: 533.67, assistsPerBattle: 2,
  });
});

test('unknown counters, missing recorder and zero deaths never invent ratios or a zero', () => {
  const [partial] = sessions([battle(0), battle(500, { navalKills: undefined })]);
  assert.equal(partial.report.killsPerBattle, null);
  assert.equal(partial.report.kd, null);
  assert.equal(partial.report.assists, 4);
  const [none] = sessions([battle(0, {}, { me: null })]);
  for (const k of ['kd', 'kills', 'deaths', 'assists', 'captures', 'scorePerBattle', 'killsPerBattle', 'assistsPerBattle']) {
    assert.equal(none.report[k], null, k);
  }
  const [zero] = sessions([battle(0, { deaths: 0 })]);
  assert.equal(zero.report.deaths, 0);
  assert.equal(zero.report.kd, null);
  assert.equal(reportLines(zero, none).metrics.find((m) => m.label === 'K/D').delta, 'No comparison');
});

test('export compares adjacent sessions, tags demo data, uses UK time and excludes private fields', () => {
  const [latest, prior] = sessions([battle(0), battle(4000, { score: 800, kills: 0 })]);
  const lines = reportLines(latest, prior, true);
  assert.deepEqual(lines.metrics.map((m) => m.delta), ['+400.00', '-1.00', 'Unchanged', '-1.00']);
  assert.match(lines.text, /DEMO/);
  assert.match(lines.text, /18:06/); // BST
  assert.match(lines.text, /0 Lost · 1 not recorded/);
  assert.doesNotMatch(lines.text, /private-name|wrpl|8001|Fictional Heights|undefined|NaN/);
  assert.doesNotMatch(reportLines(prior).text, /DEMO/);
  assert.match(reportLines(prior).text, /No earlier session/);
});
