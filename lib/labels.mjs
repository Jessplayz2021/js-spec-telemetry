// Readable names for maps, modes and vehicles. Kept small and honest: a name is only "known" when
// the replays themselves back it up; everything else is the game's own key, tidied (underscores
// to spaces, capital letters), never guessed.

/** Bumped whenever a label rule changes, so stored map names are worked out again on start. */
export const LABELS_VERSION = 1;

// battleClass keys checked against real replays (December 2026, 101 replays):
// - air_ground_Dom / _Conq / _Bttl: every one a tank mission (gamedata/missions/cta/tanks/...),
//   mission postfix _Dom, _Conq1-4 or _Bttl1-2: War Thunder's ground Domination, Conquest and
//   Battle modes.
const MODE_LABELS = Object.freeze({
  air_ground_Dom: 'Ground domination',
  air_ground_Conq: 'Ground conquest',
  air_ground_Bttl: 'Ground battle',
});

// Abbreviations in mode keys that the missions' own postfixes spell out (_Dom, _Conq, _Bttl).
const MODE_WORDS = Object.freeze({ dom: 'domination', conq: 'conquest', bttl: 'battle' });

// Level name prefixes that only say which kind of map it is (seen: avg_, air_, arcade_).
const LEVEL_PREFIXES = ['avg_', 'air_', 'arcade_'];

// Short words in vehicle ids that read better in capitals (nation prefixes and type letters).
const VEHICLE_CAPS = new Set(['ussr', 'usa', 'us', 'uk', 'usmc', 'germ', 'jp', 'cn', 'it', 'fr', 'sw', 'il', 'spaa', 'bmpt', 'mbt', 'ifv', 'apc', 'atgm']);

const clip = (s, n = 120) => (s.length > n ? s.slice(0, n) : s);
const cap = (w) => (w ? w[0].toUpperCase() + w.slice(1) : w);

/** True when a locName is words a person can read, not a localisation key like 'missions/_Dom;x/name'. */
export function isReadableName(s) {
  if (typeof s !== 'string') return false;
  const t = s.trim();
  if (!t || t.length > 80) return false;
  if (!/\p{L}/u.test(t)) return false;
  if (/[/\\;{}<>]/.test(t)) return false;
  if (/^[a-z0-9_.]+$/.test(t)) return false; // a bare key: lower-case with underscores
  return true;
}

/** 'levels/avg_golden_quarry.bin' -> 'Golden Quarry'. */
export function levelLabel(level) {
  if (typeof level !== 'string' || !level.trim()) return 'Unknown map';
  let base = level.trim().replace(/\\/g, '/').split('/').pop().replace(/\.bin$/i, '');
  for (const p of LEVEL_PREFIXES) if (base.toLowerCase().startsWith(p) && base.length > p.length) { base = base.slice(p.length); break; }
  const words = base.split(/[_\s]+/).filter(Boolean).map((w) => cap(w.toLowerCase()));
  return words.length ? clip(words.join(' ')) : 'Unknown map';
}

/** The map: locName if it's readable text, else tidied from the level. */
export function mapLabel(locName, level) {
  return isReadableName(locName) ? clip(locName.trim()) : levelLabel(level);
}

/** 'air_ground_Dom' -> 'Ground domination'; an unknown key is tidied: 'naval_Dom' -> 'Naval domination'. */
export function modeLabel(mode) {
  if (typeof mode !== 'string' || !mode.trim()) return 'Unknown mode';
  if (Object.hasOwn(MODE_LABELS, mode)) return MODE_LABELS[mode];
  const words = mode.trim().split(/[_\s]+/).filter(Boolean).map((w) => {
    const lower = w.toLowerCase();
    return Object.hasOwn(MODE_WORDS, lower) ? MODE_WORDS[lower] : lower;
  });
  return words.length ? clip(cap(words.join(' '))) : 'Unknown mode';
}

/** 'ussr_t_80bvm' -> 'USSR T 80BVM', 'f_16c_block_50' -> 'F 16C Block 50'. */
export function vehicleLabel(id) {
  if (typeof id !== 'string' || !id.trim()) return 'Unknown vehicle';
  const words = id.trim().split(/[_\s]+/).filter(Boolean).map((w) => {
    const lower = w.toLowerCase();
    if (/\d/.test(lower) || lower.length <= 2 || VEHICLE_CAPS.has(lower)) return lower.toUpperCase();
    return cap(lower);
  });
  return words.length ? clip(words.join(' ')) : 'Unknown vehicle';
}
