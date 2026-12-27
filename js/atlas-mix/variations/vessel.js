// Vessel Atlas — the mix as a pot thrown on a wheel. Its outline is the energy of
// the set. One turn of the wheel is a whole number of bars, so kicks stack into flutes.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { FRAME, paintPen } from '../mix-frame.js';
import { BAR, STEPS, blur, finale, gridOf, mixOf, oncePerMix, spanLabel } from '../mix-grid.js';
import { levelAt, smooth, startedAt } from '../mix-model.js';

const TAU = Math.PI * 2;
const CX = 960, FOOT = 952, TALL = 826, TILT = .2;     // where the pot stands, its height, and how far it is seen from above
const CLOSE = 1.75, PULLED_BACK = .62;                 // the view starts this much closer, and is wide at this share of the mix
const STRETCH = .45, FIRST = .004;                     // early turns stand further apart, so a young pot fills the frame too
const TURN_BARS = [64, 32, 16, 8, 4, 2, 1], FEWEST_TURNS = 120, POINTS = 384;
const SAMPLES = 600, SWELL = 15, FACET = .1;           // measurements of the energy, how far a kick stands out, and beats its slope is measured over
const NAMES = { near: 430, far: 640, clear: 58, top: 96, bottom: 938, gap: 30 };

const readAt = (list, share) => { const at = clamp(share) * (list.length - 1), i = Math.min(list.length - 2, Math.floor(at)); return mixOf(list[i], list[i + 1], at - i); };

function makePot(A, mix) {
  const grid = gridOf(A, mix), bars = TURN_BARS.find(count => grid.bars / count >= FEWEST_TURNS) ?? TURN_BARS.at(-1), beats = bars * BAR, turns = grid.total / beats;
  // The outline: the long arc of the set, with its swells on top, a foot and a rim.
  const energy = Array.from({ length: SAMPLES }, (_, i) => grid.energy((i + .5) / SAMPLES * A.duration)), spread = Math.max(.05, Math.max(...energy) - Math.min(...energy));
  const broad = blur(energy, 34), fine = blur(energy, 7), low = Math.min(...broad), high = Math.max(low + .02, ...broad);
  const radiusAt = share => 150 + 250 * clamp((readAt(broad, share) - low) / (high - low)) ** .9 + 124 * (readAt(fine, share) - readAt(broad, share)) / spread
    - 34 * smooth(1 - share / .05) + 34 * smooth((share - .95) / .05);
  const kick = beat => Math.max(grid.peak(0, beat * STEPS), grid.peak(0, beat * STEPS + 1)) ** 1.4;
  const wallAt = beat => { const whole = Math.floor(beat); return kick(whole) * Math.sin(Math.PI * clamp((beat - whole) * 1.02)) ** 1.6; };

  const perTurn = Math.max(POINTS, beats * 6), step = beats / perTurn, facet = Math.max(FACET, step / 2), count = Math.ceil(grid.total / step), ink = createInk(count + 1);
  const louds = Array.from({ length: Math.ceil(grid.bars / 4) }, (_, i) => grid.loudness(i * 4 * BAR, (i + 1) * 4 * BAR)), starts = grid.parts.map(part => part.index ? grid.beatAt(part.start) : -Infinity);
  // Every track begins with a white turn, a softer one where tracks have few turns.
  const white = clamp(turns / grid.parts.length / 10, .3, 1), tints = grid.parts.map(({ shares }) => shares.map(share => share * (1 - white)));
  let part = 0;
  for (let i = 0; i <= count; i++) {
    // x: angle on the wheel, y: height from 0 to 1, z: radius, u: which way the wall faces.
    const beat = Math.min(grid.total, i * step), time = grid.timeOf(beat), share = time / A.duration;
    while (part < starts.length - 1 && starts[part + 1] <= beat) part++;
    const loud = louds[Math.min(louds.length - 1, Math.floor(beat / BAR / 4))], first = beat - starts[part] < beats, slope = (wallAt(beat + facet) - wallAt(Math.max(0, beat - facet))) / facet / 2;
    ink.add(beat / beats * TAU, share, radiusAt(share) + wallAt(beat) * SWELL, time, first ? tints[part] : grid.parts[part].shares, mixOf(.5 + .45 * loud, 1, first ? white : 0), mixOf(1.25 + .4 * loud, 2, first ? white : 0), i < count, .5 + slope * .5);
  }
  const widest = Float32Array.from({ length: SAMPLES }, (_, i) => radiusAt(i / (SAMPLES - 1)) + SWELL);
  for (let i = 1; i < SAMPLES; i++) widest[i] = Math.max(widest[i], widest[i - 1]);
  return { grid, bars, beats, turns, radiusAt, wallAt, widest, ink: ink.finish() };
}

export default {
  id: 'vessel', name: 'Vessel Atlas', names: 'vessel', patch: .8,
  create({ lines, board }) {
    const strokes = lines.strokes({
      declare: 'uniform float uSpin, uTop, uFloor, uTall, uSize, uSpeed, uReach, uEnd;',
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float a = p.x + uSpin, s = sin(a), co = cos(a), front = smoothstep(-.12, .2, s);
        float below = max(0., uTop - p.y) * uTall, fresh = exp(-(uNow - p.w) / 40.);
        // Light falls from the left. The far side shows only through the open mouth.
        vec2 facing = normalize(vec2(co, s) - (e.z * 2. - 1.) * 1.5 * vec2(-s, co));
        float lit = pow(sat(.5 + .5 * dot(facing, normalize(vec2(-.8, .6)))), 2.6), back = (1. - front) * exp(-below / 70.) * .34;
        float wave = pulse(below / uSpeed) * exp(-below / uReach);
        c.rgb = mix(c.rgb, vec3(1.), sat(.4 * fresh * front + .3 * wave));
        c.a = min(1., c.a * (front * (.16 + 1.02 * lit + .55 * fresh + .9 * wave + .3 * uEnd) + back));
        w *= mix(.8, 1.12, lit) * (1. + .35 * wave * front);
        return vec2(${CX}. + p.z * uSize * co, uFloor - p.y * uTall + p.z * uSize * s * ${TILT});
      }`,
      values: { uSpin: 0, uTop: 0, uFloor: 0, uTall: TALL, uSize: 1, uSpeed: 1, uReach: 1, uEnd: 0 },
    });
    let pot = null, picture = null;

    function clear() { picture?.dispose(); pot = picture = null; }

    /** Track names at the height where each one was thrown, on alternating sides.
     * They keep a distance from each other; when a side is full, its oldest go. */
    function namesOf(s, { time, text, textTop }) {
      const digits = board.measure('0'.repeat(Math.max(2, String(s.tracks.length).length)), { size: text.number.size }), space = 14 * Math.max(1, text.name.size / 18);
      const gap = Math.max(NAMES.gap, 1.35 * text.name.size, 1.1 * text.number.size), bottom = Math.min(NAMES.bottom, textTop - 26), fits = Math.max(1, Math.floor((bottom - NAMES.top) / gap)), out = [];
      const x = clamp(readAt(pot.widest, s.share) * s.size + NAMES.clear, NAMES.near, NAMES.far), room = CX - x - FRAME.left - digits - space;
      for (const side of [-1, 1]) {
        const rows = s.tracks.filter((part, i) => part.start <= time && (i % 2 ? 1 : -1) === side).map(part => {
          const share = part.start / s.duration;
          return { part, side, share, seen: smooth((time - part.start) / 6), wall: s.floor - share * s.tall, y: 0, x: CX + side * x, digits, space, room };
        }).slice(-fits);
        rows.forEach((row, i) => { row.y = Math.min(row.wall, i ? rows[i - 1].y - gap * row.seen : bottom); });
        for (let i = rows.length - 1, least = NAMES.top; i >= 0; i--) { rows[i].y = Math.max(rows[i].y, least); least = rows[i].y + gap; }
        out.push(...rows);
      }
      return out;
    }

    function update(env) {
      const { A, time, mix, glow, duration } = env;
      if (!A) { strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'vessel', () => makePot(A, mix));
      if (next !== pot) { clear(); pot = next; picture = lines.load(pot.ink); strokes.show(picture); }
      const beat = pot.grid.beatAt(time), share = time / duration, size = Math.min(CLOSE, mixOf(CLOSE, 1, smooth(share / PULLED_BACK))), tall = TALL * Math.max(FIRST, share) ** -STRETCH, floor = FOOT - pot.radiusAt(0) * size * TILT;
      strokes.set({ uSpin: Math.PI / 2 - beat / pot.beats * TAU, uTop: share, uFloor: floor, uTall: tall, uSize: size, uSpeed: 760 * glow.speed, uReach: 420 * glow.reach, uEnd: finale(duration, time) });
      const radius = (pot.radiusAt(share) + pot.wallAt(beat) * SWELL) * size;
      const s = { beat, share, size, tall, floor, duration, tracks: pot.grid.parts.filter(part => part.number), y: floor - share * tall + radius * TILT };
      s.playing = pot.grid.parts[startedAt(pot.grid.parts, time)];
      s.names = namesOf(s, env);
      return s;
    }

    function paint(p, s, { A, time, palette, glow, settings }) {
      const c = palette.rgb;
      if (s.idle) {
        for (const [y, radius] of [[910, 200], [690, 330], [410, 360], [180, 230]]) {
          const xs = [], ys = [];
          for (let i = 0; i <= 96; i++) { xs.push(CX + radius * Math.cos(i / 96 * TAU)); ys.push(y + radius * TILT * Math.sin(i / 96 * TAU)); }
          p.polyline(xs, ys, 0, xs.length, 1, c.guides, .25);
        }
        return;
      }
      const guide = clamp((settings.gridOpacity ?? .24) / .24, 0, 2);
      if (settings.labels !== false) for (const { side, share, seen, wall, y, x } of s.names) p.line(CX + side * (pot.radiusAt(share) * s.size + 24), wall, x - side * 14, y, 1, c.guides, .42 * seen * guide);
      paintPen(p, CX, s.y, glow, c.low, levelAt(A, 0, time));
    }

    function write(s, { time, text, palette, clockEnd }) {
      if (s.idle) return;
      for (const { part, side, seen, y, x, digits, space, room } of s.names) {
        const playing = part === s.playing, color = playing ? palette.text : palette.guides, number = { size: text.number.size, color: playing ? palette.low : palette.guides }, name = { size: text.name.size, color };
        const inner = x + side * (digits + space), numberY = y + 6 - text.number.shift, nameY = y + 6 - text.name.shift, align = side < 0 ? 'right' : 'left';
        board.text(String(part.number).padStart(2, '0'), x, numberY, { ...number, align, alpha: seen, moves: true });
        // The playing track's name runs if it is too long; the others are shortened.
        if (playing && board.measure(part.title, name) > room) board.running(part.title, side < 0 ? inner - room : inner, nameY, room, time - part.start, { ...name, alpha: seen });
        else board.text(board.fit(part.title, room, name), inner, nameY, { ...name, align, alpha: seen, moves: true });
      }
    }

    return {
      update, paint, write, dispose: clear,
      meta: s => `TURN ${Math.min(Math.ceil(pot.turns), Math.floor(s.beat / pot.beats) + 1)} OF ${Math.ceil(pot.turns)}  ·  ONE TURN = ${spanLabel(pot.grid, pot.bars)}`,
      info: s => s.idle ? { idle: true } : { turn: s.beat / pot.beats, turns: pot.turns, barsPerTurn: pot.bars, points: pot.ink.count, size: s.size, names: s.names.length },
    };
  },
};
