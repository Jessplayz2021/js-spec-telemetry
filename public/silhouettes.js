// JS SPEC // TELEMETRY - black shapes for the vehicle spotter cards. A vehicle whose id matches a
// family gets that family's outline; anything else gets a plain one for its type. The card names the
// vehicle itself, so a shape is only ever a picture of the kind of thing it is.

const SVG = 'http://www.w3.org/2000/svg';
const GRID = 'M40 0v124M80 0v124M120 0v124M160 0v124M200 0v124M0 31h240M0 62h240M0 93h240';

const wheels = (from, to, n, y, r) => Array.from({ length: n }, (_, i) => [from + ((to - from) * i) / (n - 1), y, r]);

// Each: solid paths, then wheels as [x, y, radius] rings cut out of the tracks.
const SHAPES = {
  easternTank: { paths: ['M34 80 62 64h128l18 10-4 12H38z', 'M84 64l8-13q4-5 12-5h32q18 1 28 11l6 7z', 'M8 52h84v5H8z', 'M46 50h10v9H46z', 'M126 38h16v9h-16z', 'M150 47l4-26h1.500l-2 27z', 'M32 82q2-6 8-6h160q14 4 8 13l-14 14H54L34 90z'], wheels: wheels(62, 186, 6, 91, 10) },
  westernTank: { paths: ['M30 78 54 62h140l16 6v14H34z', 'M70 62 84 44h84l22 6v12z', 'M4 50h84v5H4z', 'M42 48h14v9H42z', 'M120 34h18v11h-18z', 'M172 45l3-28h1.500l-1 28z', 'M30 80h176q8 4 4 12l-14 11H50L32 92z'], wheels: wheels(58, 188, 7, 91, 9) },
  tank: { paths: ['M40 78 64 60h122l20 12v10H44z', 'M82 60l7-18q2-5 8-5h46q16 2 24 23z', 'M16 46h74v5H16z', 'M112 28h18v10h-18z', 'M34 80h170q8 5 3 13l-14 11H54L38 93z'], wheels: wheels(62, 184, 6, 92, 9.500) },
  supportTank: { paths: ['M34 80 62 64h128l18 10-4 12H38z', 'M92 64V52h62l10 12z', 'M104 52V38h40v14z', 'M30 42h78v3.500H30zM30 48h78v3.500H30z', 'M96 24h46v12H96z', 'M110 36h8v4h-8z', 'M32 82q2-6 8-6h160q14 4 8 13l-14 14H54L34 90z'], wheels: wheels(62, 186, 6, 91, 10) },
  destroyer: { paths: ['M34 82 72 52h100l34 20v12z', 'M8 58h72v6H8z', 'M118 42h22v11h-22z', 'M34 82h172q6 4 2 12l-14 10H54L38 93z'], wheels: wheels(62, 184, 6, 93, 9.500) },
  missileTruck: { paths: ['M22 72h38V56l6-10h26v32h120v12H22z', 'M112 78V58h64v20z', 'M100 28l58-14 5 18-58 15zM166 34l34-4 2 26-28 2z', 'M134 44h22v16h-22z', 'M178 58h6V22h-6z'], wheels: wheels(48, 192, 4, 94, 13) },
  antiAir: { paths: ['M34 78h170l8 8H30z', 'M84 78V54l10-10h56l12 12v22z', 'M88 50 36 20l3-4 56 30zM98 46 50 12l3-4 52 34z', 'M144 44V22q16 2 18 20z', 'M32 82h176q6 5 2 12l-14 9H52L36 94z'], wheels: wheels(60, 186, 6, 92, 9) },
  jet: { paths: ['M120 4q6 10 8 34l64 34v9l-62-7-2 18 28 13v7l-30-3-6 8-6-8-30 3v-7l28-13-2-18-62 7v-9l64-34q2-24 8-34z'] },
  twinTail: { paths: ['M120 3q6 10 8 28l12 12 54 27v10l-52-4 4 12 20 12v7l-28 2-6 6h-24l-6-6-28-2v-7l20-12 4-12-52 4V70l54-27 12-12q2-18 8-28z', 'M88 86l-6 20h7l8-18zM152 86l6 20h-7l-8-18z'] },
  attacker: { paths: ['M120 4q8 8 8 30h66q8 4 8 12h-74l-2 40h30v14H84V86h30l-2-40H38q0-8 8-12h66q0-22 8-30z', 'M96 54h13v26H96zM131 54h13v26h-13z', 'M78 82h7v20h-7zM155 82h7v20h-7z'] },
  bomber: { paths: ['M120 4q8 8 8 32l92 12v10l-92 6-2 32 26 8v8h-64v-8l26-8-2-32-92-6V48l92-12q0-24 8-32z', 'M62 32h10v22H62zM86 30h10v24H86zM144 30h10v24h-10zM168 32h10v22h-10z'] },
  helicopter: { paths: ['M44 66q2-22 34-24h36q18 2 24 14l72-6 10-20h8l-4 38-84 8q-8 14-26 14H70Q46 90 44 66z', 'M92 42V28h10v14z', 'M8 24h180v4H8z', 'M60 100h74v4H60zM76 88h4v14h-4zM112 88h4v14h-4z', 'M212 26h26v2.500h-26z'] },
  ship: { paths: ['M8 74h224l-14 22H26z', 'M80 74V54h16V38h18v36z', 'M103 38V14h2v24zM96 22h18v2H96z', 'M122 48h13v26h-13zM148 50h13v24h-13z', 'M52 62h16v12H52zM30 64h24v3H30zM176 62h16v12h-16zM190 64h24v3h-24z'] },
  unknown: { paths: ['M108 78h22v-8q0-7 9-13 13-9 13-24 0-24-32-24-28 0-32 26l22 3q2-10 10-10 9 0 9 8 0 5-8 11-13 9-13 23zM108 86h22v20h-22z'] },
};

const FAMILIES = [
  ['supportTank', /bmpt/],
  ['missileTruck', /pantsyr|tor_m|buk|crotale|itpsv|flarakrad|iris/],
  ['easternTank', /(^|_)(t_?(54|55|62|64|72|80|90)|ztz|object|type_?59)/],
  ['westernTank', /abrams|m1a|leopard|challenger|leclerc|type_?(10|16|90)|strv_12|ariete|merkava|kf_?51/],
  ['attacker', /(^|_)(a_10|a10|su_25|su_39|a_6|a_7|tornado)/],
  ['twinTail', /(^|_)(f_14|f_15|fa_18|f_18|mig_29|su_27|su_30|su_33|su_34|su_35|f_22)/],
];
const TYPES = [
  ['destroyer', /tank_?destroyer|spg/], ['antiAir', /spaa|anti_?air/], ['tank', /tank/],
  ['helicopter', /heli/], ['bomber', /bomber/], ['attacker', /assault|attack/], ['jet', /fighter|aircraft|plane|jet/],
  ['ship', /ship|boat|destroyer|cruiser|frigate|naval|barge|ferry|submarine/],
];

/** Which outline a vehicle gets, from its id and the game's own type for it. */
export function silhouetteFor(vehicle, type) {
  const id = String(vehicle ?? '').toLowerCase();
  const kind = String(type ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  return (FAMILIES.find(([, m]) => m.test(id)) ?? TYPES.find(([, m]) => m.test(kind)) ?? ['unknown'])[0];
}

/** The outline on its squared card, as an SVG element (decoration: the card has the name). */
export function silhouette(vehicle, type) {
  const make = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const { paths, wheels: rings = [] } = SHAPES[silhouetteFor(vehicle, type)];
  const svg = make('svg', { viewBox: '0 0 240 124', class: 'silhouette', 'aria-hidden': 'true', focusable: 'false' });
  const lift = make('g', { transform: 'translate(0 6)' });
  for (const d of paths) lift.append(make('path', { d }));
  for (const [cx, cy, r] of rings) lift.append(make('circle', { class: 'wheel', cx, cy, r }));
  svg.append(make('path', { class: 'squares', d: GRID }), lift);
  return svg;
}

export const SHAPE_NAMES = Object.freeze(Object.keys(SHAPES));
