# Recover your TELEMETRY history

**If history has disappeared, stop TELEMETRY with Ctrl+C.** Keep the current database
and any matching `-wal`, `-shm` and `-journal` files together and untouched. Check the
launcher's `TELEMETRY_DB` setting and whether you started the in-memory demo. A wrong
path can open an empty database. For a known good backup, go to [Restore](#restore).

## What to keep

The PC owner should take a snapshot after a session and before upgrades. Keep at least
two verified generations on separate, encrypted storage outside this checkout. A
snapshot restores history up to its creation time. Decide how much newer play you can
afford to lose and how quickly you need the app back. Time a restore before retiring
the older copy.

- **Database** — `data\telemetry.db` under the app folder, unless `TELEMETRY_DB` points
  elsewhere. This holds the battles, player rosters, import state and schema. CSV and
  JSON downloads are reports. The app cannot restore the database from them.
- **Replays** — copy the finished `.wrpl` files separately after closing the game.
  Use the folder shown on **Status**, normally `%LOCALAPPDATA%\WarThunder\Replays`.
  Keep dated copies before the game rotates files. The importer ignores `replays.wdb`
  and subfolders. A replay index cannot reconstruct a missing file.
- **Recovery notes** — save the date, app revision, launch settings, **Status** battle
  count, first and latest battle, parser version, and any pending or skipped files.
  Keep this record private. The files can reveal player names and chat. Never upload
  them to Git, issue threads or shared logs.

## Back up

Close the game. On **Status**, use **Rescan**, wait at least ten seconds and check again
for pending files. Stop the app with Ctrl+C and wait for it to exit. Close other database
tools. Use PowerShell in the app folder with Node 22.13 or newer. Set `$source` to the
actual database path and `$folder` to a **new** folder on your private backup drive.
The example uses drive D. Run each block as a whole. Stop on any error.

```powershell
$ErrorActionPreference = 'Stop'
$source = '.\data\telemetry.db'
$folder = 'D:\Telemetry backups\session-01'
$source = (Get-Item -LiteralPath $source).FullName
$folder = (New-Item -ItemType Directory -Path $folder).FullName
$snapshot = Join-Path $folder 'telemetry.db'
@'
const { DatabaseSync } = require('node:sqlite');
const [source, snapshot] = process.argv.slice(2);
const db = new DatabaseSync(source, { readOnly: true });
try {
  db.prepare('VACUUM INTO ?').run(snapshot);
} finally { db.close(); }
const copy = new DatabaseSync(snapshot, { readOnly: true });
try {
  const rows = copy.prepare('PRAGMA integrity_check').all();
  if (rows.length !== 1 || rows[0].integrity_check !== 'ok') throw Error('Integrity check failed');
  console.log(copy.prepare('SELECT count(*) AS battles, min(startTime) AS firstBattle, max(startTime) AS lastBattle FROM battles').get());
} finally { copy.close(); }
'@ | node --input-type=commonjs - $source $snapshot
if ($LASTEXITCODE -ne 0) { throw 'Snapshot failed. Keep the previous backup.' }
(Get-FileHash -Algorithm SHA256 -LiteralPath $snapshot).Hash
```

SQLite's `VACUUM INTO` includes committed writes still in the write-ahead log. Save
the printed count, first and last times (UTC seconds) and SHA-256 in your private
notes. Check the count against **Status**. If it differs, keep the previous backup
and check the source path and last scan before trusting this one.

## Restore

1. Stop the app. Preserve the old database and its side files. Use the same app
   revision as the backup if possible. Choose a new local folder on private storage.
   Never mix SQLite side files from different copies.
2. In PowerShell in the app folder, set the paths and paste the hash you recorded
   when backing up. This checks a fresh working copy without starting a server or
   scanning the game folder. The backend may update the copy when opening it.

```powershell
$ErrorActionPreference = 'Stop'
$snapshot = 'D:\Telemetry backups\session-01\telemetry.db'
$expected = 'paste the saved SHA-256 here'
$work = (New-Item -ItemType Directory -Path 'C:\Private\Telemetry-restore-01').FullName
$restored = Join-Path $work 'telemetry.db'
[IO.File]::Copy($snapshot, $restored, $false)
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $restored).Hash -ne $expected) {
  throw 'Wrong or damaged copy. Stop and check the backup.'
}
@'
import { createBackend } from './lib/backend.mjs';
const app = await createBackend({ dbFile: process.argv[2], replaysDir: null });
try {
  await app.start();
  const { battles, firstBattle, lastBattle } = app.status();
  console.log({ battles, firstBattle, lastBattle });
} finally { await app.stop(); }
'@ | node --input-type=module - $restored
if ($LASTEXITCODE -ne 0) { throw 'Stop. Check the app version and backup.' }
```

3. Compare all three values with your notes. If the schema is too new, use the
   matching app version. Never edit the version number. On mismatch, stop and try a
   previous verified snapshot in another new folder.
4. Only after the checks pass, run `$env:TELEMETRY_DB = $restored` and then `npm start`
   in the same shell with demo mode off. This resumes replay scanning. Reload the page.
   Check **Status**, the replay path and a known battle under **Battles**. New imports
   can increase the count. Stop and restart once to verify persistence. Record the
   elapsed time and the latest battle recovered.
5. Set the verified database path in your usual launch environment before future
   starts. A PowerShell setting lasts only in that window and its child processes.
   **Rollback** by stopping the app, preserving the trial copy and reopening a fresh
   shell with the previous launch settings and a known good database.

## When only replays remain

Point `TELEMETRY_DB` at a new database in a fresh folder and `TELEMETRY_REPLAYS` at a
private folder of copied `.wrpl` files. Keep them directly inside that folder and
avoid overwriting same-named files. Start the app, wait for two scans at least ten
seconds apart and review **Status** for skips. Repeated content and duplicate battles
can be skipped. Return to the normal replay path for future imports. Battles absent
from both the database backups and retained replays cannot be recovered this way.
