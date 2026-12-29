// Shell Atlas — the mix as a nautilus. It lives in its newest chamber and seals the
// old one behind it: one chamber per track, one rib every few bars.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { CAPS, paintPen } from '../mix-frame.js';
import { STEPS, countLabel, fewestBars, finale, gridOf, mixOf, oncePerMix, spanLabel, stretchesOf } from '../mix-grid.js';
import { bassAt, smooth, startedAt } from '../mix-model.js';

const TAU = Math.PI * 2;
const TURNS = 2.55, GROWTH = 3.05;        // turns by the end of the mix, and how much wider each one is
const TIGHT = Math.log(GROWTH) / TAU, WHOLE = TURNS * TAU;
const RADIUS = 672, AIM = Math.PI * 1.04, CX = 1108, CY = 402;   // the mouth: how far out, and in which direction
const BOW = .3, SWAY = .0105, KICK = 1.35;                       // how far ribs bend, and swing with the music
const RIB_BARS = [.25, .5, 1, 2, 4, 8, 16], MOST_RIBS = 1150, SPIRAL = 2600, UNBORN = -1.55 * TAU;
const NUMBER = 18, BESIDE = 12;           // size of the track numbers, and how far from the shell they stand

const edgeOf = share => Math.sin(Math.PI * clamp(share, .02, .98)) ** .4;
/** How far the kicks swing a rib at this beat, from one sixteenth note to the next. */
const kickAt = (grid, beat) => { const step = beat * STEPS, at = Math.floor(step); return mixOf(grid.peak(0, at), grid.peak(0, at + 1), smooth(step - at)) * KICK; };
const bowOf = share => BOW * Math.sin(Math.PI * share) + .05 * share;

function makeShell(A, mix) {
  const grid = gridOf(A, mix), bars = fewestBars(grid, RIB_BARS, MOST_RIBS), ribs = stretchesOf(grid, bars), ink = createInk(1 << 17);
  const angleAt = time => time / A.duration * WHOLE;
  for (const rib of ribs) {
    // x: the angle where the rib stands, y: 0 at the outer edge to 1 at the inner,
    // z: how far the music swings it to the side.
    const points = clamp(Math.round((rib.to - rib.from) * STEPS * 1.5), 48, 192), angle = angleAt(rib.start), shares = rib.first ? [0, 0, 0] : grid.parts[rib.part].shares;
    for (let i = 0; i <= points; i++) {
      const share = i / points, beat = mixOf(rib.from, rib.to, share), swing = (kickAt(grid, beat) + (i & 1 ? .5 : -.5) * grid.peak(2, Math.floor(beat * STEPS))) * edgeOf(share);
      ink.add(angle, share, rib.first ? 0 : swing, grid.timeOf(beat), shares, rib.first ? .95 : .26 + .5 * rib.loud, rib.first ? 2.4 : .9 + .8 * rib.loud, i < points, 0, 1);
    }
  }
  // The spiral itself. The turns before the first track are there from the start.
  for (let i = 0; i <= SPIRAL; i++) {
    const angle = UNBORN + (WHOLE - UNBORN) * i / SPIRAL, unborn = angle < 0;
    ink.add(angle, 0, 0, unborn ? -1 : angle / WHOLE * A.duration, [0, 0, 0], unborn ? .2 : .9, unborn ? 1.2 : 2.1, i < SPIRAL);
  }
  return { grid, bars, ribs, angleAt, ink: ink.finish() };
}

export default {
  id: 'shell', name: 'Shell Atlas', names: 'row', patch: .85, floor: 909,
  create({ settings, lines, board }) {
    const strokes = lines.strokes({
      declare: 'uniform float uGrown, uSpeed, uReach, uEnd;',
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        bool rib = e.w > .5;
        float back = uGrown - p.x, size = exp(-${TIGHT.toFixed(6)} * back);
        float a = p.x - uGrown + p.z * ${SWAY} - (rib ? ${BOW} * sin(3.14159 * p.y) + .05 * p.y : 0.);
        float r = ${RADIUS}. * exp(${TIGHT.toFixed(6)} * a) * mix(1., ${(1 / GROWTH).toFixed(6)}, p.y);
        float wave = pulse(back / uSpeed) * exp(-back / uReach), fresh = exp(-(uNow - p.w) / 45.);
        // Ribs are rounded by light, and give way to the bare spiral in the middle.
        float round_ = rib ? (.45 + .75 * sin(3.14159 * sat(p.y * .9 + .1))) * smoothstep(.02, .16, size) : 1.;
        c.rgb = mix(c.rgb, vec3(1.), sat(.3 * fresh + .35 * wave));
        c.a = min(1., c.a * round_ * (.62 + .38 * size + .5 * fresh + 1.5 * wave + .35 * uEnd));
        w *= mix(.55, 1., size) * (1. + .5 * wave);
        return vec2(${CX}., ${CY}.) + r * vec2(cos(${AIM.toFixed(6)} + a), sin(${AIM.toFixed(6)} + a));
      }`,
      values: { uGrown: 0, uSpeed: 1, uReach: 1, uEnd: 0 },
    });
    let shell = null, picture = null;

    function clear() { picture?.dispose(); shell = picture = null; }

    /** A place in the shell, as in the shader. */
    function spot(grown, angle, share) {
      const a = angle - bowOf(share) - grown, radius = RADIUS * Math.exp(TIGHT * a) * mixOf(1, 1 / GROWTH, share);
      return [CX + radius * Math.cos(AIM + a), CY + radius * Math.sin(AIM + a)];
    }
    /** Where the middle of a label goes to stand outside the shell, straight out from
     * its edge and equally far from it on every side. `back`: the angle from the mouth. */
    function beside(back, width, height) {
      const [x, y] = spot(back, 0, 0), out = AIM - back - Math.atan(TIGHT), across = Math.cos(out), down = Math.sin(out);
      const far = BESIDE + Math.hypot(across * width, down * height) / 2;
      return [x + across * far, y + down * far];
    }

    function update({ A, time, mix, glow, duration }) {
      if (!A) { strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'shell', () => makeShell(A, mix));
      if (next !== shell) { clear(); shell = next; picture = lines.load(shell.ink); strokes.show(picture); }
      const { grid, ribs, angleAt } = shell, grown = angleAt(time);
      strokes.set({ uGrown: grown, uSpeed: 4.6 * glow.speed, uReach: 5.5 * glow.reach, uEnd: finale(duration, time) });
      // Track numbers stand beside their chambers: once the outer edge is long enough
      // for one, and until the next turn of the shell grows over it.
      const numbers = [];
      for (const part of settings.shellNumbers === false ? [] : grid.parts) {
        if (part.start > time) break;
        if (!part.number) continue;
        const from = angleAt(part.start), to = angleAt(Math.min(part.end, time)), back = grown - (from + to) / 2;
        const seen = clamp(((to - from) * RADIUS * Math.exp(-TIGHT * back) - 24) / 16) * clamp((TAU - .2 - back) / .2);
        if (seen > 0) numbers.push({ part, seen, back });
      }
      const rib = ribs[startedAt(ribs, time)], beat = grid.beatAt(time), share = clamp((beat - rib.from) / (rib.to - rib.from)), swing = rib.first ? 0 : kickAt(grid, beat) * edgeOf(share);
      return { grown, rib, share, level: bassAt(A, time), numbers, part: grid.partAt(time), pen: spot(grown, angleAt(rib.start) + swing * SWAY, share) };
    }

    function paint(p, s, { palette, glow }) {
      if (s.idle) {
        const xs = [], ys = [];
        for (let i = 0; i <= 700; i++) { const a = -WHOLE * 1.3 * i / 700, r = RADIUS * Math.exp(TIGHT * a); xs.push(CX + r * Math.cos(AIM + a)); ys.push(CY + r * Math.sin(AIM + a)); }
        p.polyline(xs, ys, 0, xs.length, 1, palette.rgb.guides, .3);
        return;
      }
      paintPen(p, ...s.pen, glow, palette.rgb.low, s.level);
    }

    function write(s, { palette, textTop }) {
      if (s.idle) return;
      for (const { part, seen, back } of s.numbers) {
        const label = String(part.number).padStart(2, '0'), style = { size: NUMBER, color: part.index === s.part ? palette.low : palette.text };
        const [x, y] = beside(back, board.measure(label, style), CAPS * NUMBER), base = y + CAPS * NUMBER / 2;
        // Those at the bottom make way for larger text on the line with the times.
        board.text(label, x, base, { ...style, align: 'center', alpha: seen * clamp((textTop - base - 6) / 10), moves: true });
      }
    }

    return {
      update, paint, write, dispose: clear,
      meta: s => `${countLabel('CHAMBER', shell.grid.parts, s.part)}  ·  ONE RIB = ${spanLabel(shell.grid, shell.bars)}`,
      info: s => s.idle ? { idle: true } : { chamber: s.part, chambers: shell.grid.parts.length, ribs: shell.ribs.length, barsPerRib: shell.bars, points: shell.ink.count },
    };
  },
};
