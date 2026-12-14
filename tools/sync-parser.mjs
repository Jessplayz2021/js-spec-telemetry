// Copies the replay parser from js-spec-convert into lib/wrpl.js, unchanged. TELEMETRY and
// CONVERT share one parser (IDM #180: "one parser, not two implementations"): fix it in CONVERT,
// then run this and update WRPL_SHA256 in tests/parser.test.mjs.
//   node tools/sync-parser.mjs [path to js-spec-convert]   (default: ../js-spec-convert)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const convert = path.resolve(process.argv[2] ?? path.join(ROOT, '..', 'js-spec-convert'));
const from = path.join(convert, 'public', 'convert', 'wrpl.js');
const to = path.join(ROOT, 'lib', 'wrpl.js');
const bytes = fs.readFileSync(from);
fs.writeFileSync(to, bytes);
const version = /PARSER_VERSION\s*=\s*'([^']+)'/.exec(bytes.toString('utf8'))?.[1] ?? '?';
console.log(`Copied ${from}\n    -> ${to}\n  parser ${version}, sha256 ${crypto.createHash('sha256').update(bytes).digest('hex')}`);
