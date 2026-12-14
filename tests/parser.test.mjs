// TELEMETRY and CONVERT share one replay parser (IDM #180: "one parser, not two
// implementations"). lib/wrpl.js is an unchanged copy of js-spec-convert's
// public/convert/wrpl.js; fix the parser there, then run `npm run sync-parser` and update the
// hash and version below in the same pull request.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { PARSER_VERSION } from '../lib/wrpl.js';

export const WRPL_SHA256 = '7b8135587df9bdc8710477529b9cd881b1dd36fad33b94ec83965edbef9ffbdc';
export const WRPL_VERSION = '0.1.1';

test('lib/wrpl.js is the shared parser, unchanged', () => {
  const bytes = fs.readFileSync(path.join(ROOT, 'lib', 'wrpl.js'));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), WRPL_SHA256,
    'lib/wrpl.js differs from the copy this test knows. Change the parser in js-spec-convert, then `npm run sync-parser`.');
  assert.equal(PARSER_VERSION, WRPL_VERSION);
});

test('when CONVERT is next to TELEMETRY, the two copies are the same', { skip: !fs.existsSync(path.join(ROOT, '..', 'js-spec-convert', 'public', 'convert', 'wrpl.js')) && 'js-spec-convert is not next to this folder' }, () => {
  const ours = fs.readFileSync(path.join(ROOT, 'lib', 'wrpl.js'));
  const theirs = fs.readFileSync(path.join(ROOT, '..', 'js-spec-convert', 'public', 'convert', 'wrpl.js'));
  assert.ok(ours.equals(theirs), 'CONVERT has a different parser: run `npm run sync-parser`.');
});
