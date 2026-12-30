// Shell Atlas — the mix as a nautilus. Its mouth is the sound right now. Every few
// bars it leaves a rib behind, thick where the music was loud, and it seals off a
// chamber at the end of every track.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { HEARD, createEar, quiet } from '../gpu-sound.js';
import { CAPS, paintPen } from '../mix-frame.js';
import { blur, countLabel, fewestBars, finale, gridOf, mixOf, oncePerMix, spanLabel, stretchesOf } from '../mix-grid.js';
import { SHELL_DEFAULTS, bassAt } from '../mix-model.js';
import { NOTES, noteAt, soundOf } from '../sound-model.js';

const TAU = Math.PI * 2;
const TURNS = 2.1, GROWTH = 3;            // turns by the end of the mix, and how much wider each one is
const TIGHT = Math.log(GROWTH) / TAU, WHOLE = TURNS * TAU;
const RADIUS = 636, AIM = Math.PI * 1.04, CX = 1100, CY = 388;   // the mouth: how far out, and in which direction
const BOW = .34, SLANT = .06;             // how far ribs bend and lean back
const RIB_BARS = [.25, .5, 1, 2, 4, 8, 16, 32, 64], MOST_RIBS = 215, POINTS = 46, SPIRAL = 1800, UNBORN = -1.5 * TAU;
const NUMBER = 18, BESIDE = 12;           // size of the track numbers, and how far from the shell they stand
const MOUTH = 97, LIP = .035;             // points along the mouth, and how far the sound pushes it out

const bowOf = share => BOW * Math.sin(Math.PI * share) + SLANT * share;

function makeShell(A, mix) {
  const grid = gridOf(A, mix), sound = soundOf(A, mix), bars = fewestBars(grid, RIB_BARS, MOST_RIBS), ribs = stretchesOf(grid, bars), ink = createInk(1 << 15);
  const angleAt = time => time / A.duration * WHOLE;
  ribs.forEach((rib, k) => {
    // x: the angle where the rib stands, y: 0 at the outer edge to 1 at the inner,
    // z: which ribs make room first where the shell gets small. A rib is the
    // spectrum of its bars, with the bass at the outer edge.
    const loudness = blur(Float32Array.from({ length: NOTES }, (_, note) => sound.average(note, rib.from, rib.to)), 1.6), angle = angleAt(rib.start), shares = rib.first ? [0, 0, 0] : grid.parts[rib.part].shares;
    for (let i = 0; i <= POINTS; i++) {
      const share = i / POINTS, loud = noteAt(loudness, share) ** 1.35, taper = Math.sin(Math.PI * (.94 * share + .03)) ** .45;
      ink.add(angle, share, rib.first ? 0 : [0, 2, 1, 2][k % 4], rib.start, shares, rib.first ? 1 : .46 + .54 * loud, rib.first ? 5 : (1.8 + 9.4 * loud) * taper, i < POINTS, rib.first ? 1 : 0, 1);
    }
  });
  // The spiral itself. The turns before the first track are there from the start.
  for (let i = 0; i <= SPIRAL; i++) {
    const angle = UNBORN + (WHOLE - UNBORN) * i / SPIRAL, unborn = angle < 0;
    ink.add(angle, 0, 0, unborn ? -1 : angle / WHOLE * A.duration, [0, 0, 0], unborn ? .16 : .95, unborn ? 1.6 : 4.4, i < SPIRAL, 1);
  }
  return { grid, bars, ribs, angleAt, gap: WHOLE / ribs.length * RADIUS * .6, ink: ink.finish() };
}

export default {
  id: 'shell', name: 'Shell Atlas', names: 'stack', patch: .85, floor: 868,
  create({ settings, lines, board }) {
    const ear = createEar();
    const strokes = lines.strokes({
      defines: { DEEP: '1.3' }, declare: `${HEARD} uniform float uGrown, uSpeed, uReach, uEnd, uGap, uRibs;`,
      values: { ...quiet(), uGrown: 0, uSpeed: 1, uReach: 1, uEnd: 0, uGap: 40, uRibs: 1 },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        bool rib = e.w > .5, seal = e.z > .5;
        float back = uGrown - p.x, size = exp(-${TIGHT.toFixed(6)} * back);
        float a = p.x - uGrown - (rib ? ${BOW} * sin(3.14159 * p.y) + ${SLANT} * p.y : 0.);
        float r = ${RADIUS}. * exp(${TIGHT.toFixed(6)} * a) * mix(1., ${(1 / GROWTH).toFixed(6)}, p.y);
        // Where ribs would crowd, every second one makes room, then every fourth.
        float gap = uGap * size, stays = p.z > 1.5 ? smoothstep(8., 16., gap) : p.z > .5 ? smoothstep(3., 7., gap) : 1.;
        // Light runs back from the mouth: along a rib every note does so by itself.
        float wave = uPulse <= 0. ? 0. : rib && !seal ? heard(p.y, back / (.42 * uSpeed)) * exp(-back / (1.1 * uReach)) : pulse(back / (1.6 * uSpeed)) * exp(-back / (2.4 * uReach));
        wave *= wave * min(uPulse, 1.6);
        c.a = min(1., (c.a * mix(.66, 1., size) * (1. + .35 * uEnd) + .5 * wave) * stays);
        c.rgb = mix(c.rgb, vec3(1.), sat(.4 * wave));
        w = max(1.05, w * mix(.16, 1., pow(size, .75)) * (1. + .7 * wave) * mix(.6, 1., stays) * (rib && !seal ? uRibs : 1.));
        return vec2(${CX}., ${CY}.) + r * vec2(cos(${AIM.toFixed(6)} + a), sin(${AIM.toFixed(6)} + a));
      }`,
    });
    const xs = new Float32Array(MOUTH), ys = new Float32Array(MOUTH), widths = new Float32Array(MOUTH), fades = new Float32Array(MOUTH);
    let shell = null, picture = null;

    function clear() { picture?.dispose(); shell = picture = null; }

    /** A place in the shell, as in the shader: `angle` from the mouth, `share` from
     * the outer edge to the inner. */
    function spot(angle, share) {
      const a = angle - bowOf(share), radius = RADIUS * Math.exp(TIGHT * a) * mixOf(1, 1 / GROWTH, share);
      return [CX + radius * Math.cos(AIM + a), CY + radius * Math.sin(AIM + a)];
    }
    /** Where the middle of a label goes to stand outside the shell, straight out from
     * its edge and equally far from it on every side. `back`: the angle from the mouth. */
    function beside(back, width, height) {
      const [x, y] = spot(-back, 0), out = AIM - back - Math.atan(TIGHT), across = Math.cos(out), down = Math.sin(out);
      const far = BESIDE + Math.hypot(across * width, down * height) / 2;
      return [x + across * far, y + down * far];
    }

    function update({ A, time, mix, glow, duration }) {
      if (!A) { strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'shell', () => makeShell(A, mix));
      if (next !== shell) { clear(); shell = next; picture = lines.load(shell.ink); strokes.show(picture); }
      const { grid, angleAt } = shell, grown = angleAt(time), { shellNumbers, shellRibs } = { ...SHELL_DEFAULTS, ...settings };
      strokes.set({ ...ear.listen(A, mix, time), uGrown: grown, uSpeed: glow.speed, uReach: glow.reach, uEnd: finale(duration, time), uGap: shell.gap, uRibs: shellRibs / 100 });
      // Track numbers stand beside their chambers: once the outer edge is long enough
      // for one, and until the next turn of the shell grows over it.
      const numbers = [];
      for (const part of shellNumbers ? grid.parts : []) {
        if (part.start > time) break;
        if (!part.number) continue;
        const from = angleAt(part.start), to = angleAt(Math.min(part.end, time)), back = grown - (from + to) / 2;
        const seen = clamp(((to - from) * RADIUS * Math.exp(-TIGHT * back) - 24) / 16) * clamp((TAU - .2 - back) / .2);
        if (seen > 0) numbers.push({ part, seen, back });
      }
      return { level: bassAt(A, time), ribs: shellRibs / 100, numbers, part: grid.partAt(time) };
    }

    /** The mouth of the shell is the spectrum of this moment, on the notes of its ribs. */
    function paintMouth(p, s, { palette, glow }) {
      const { low, mid, high } = palette.rgb, shares = shell.grid.parts[s.part].shares, colour = [0, 1, 2].map(k => shares[0] * low[k] + shares[1] * mid[k] + shares[2] * high[k]);
      for (let i = 0; i < MOUTH; i++) {
        const share = i / (MOUTH - 1), loud = noteAt(ear.now, share);
        [xs[i], ys[i]] = spot(LIP * loud * Math.sin(Math.PI * share), share); widths[i] = .24 + .95 * loud; fades[i] = .75 + .25 * loud;
      }
      if (glow.level > 0) { p.glow(true); for (let i = 6; i < MOUTH - 5; i += 6) p.bloom(xs[i], ys[i], (16 + 74 * widths[i]) * glow.reach, colour, .1 * glow.level * widths[i]); p.glow(false); }
      p.polyline(xs, ys, 0, MOUTH, 11 * s.ribs, colour.map(value => mixOf(value, 1, .35)), 1, fades, widths);
      paintPen(p, xs[0], ys[0], glow, low, s.level);
    }

    function paint(p, s, env) {
      if (!s.idle) { paintMouth(p, s, env); return; }
      const edgeX = [], edgeY = [];
      for (let i = 0; i <= 700; i++) { const [x, y] = spot(-WHOLE * 1.3 * i / 700, 0); edgeX.push(x); edgeY.push(y); }
      p.polyline(edgeX, edgeY, 0, edgeX.length, 1, env.palette.rgb.guides, .3);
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
      update, paint, write, dispose() { clear(); ear.dispose(); },
      meta: s => `${countLabel('CHAMBER', shell.grid.parts, s.part)}  ·  ONE RIB = ${spanLabel(shell.grid, shell.bars)}`,
      info: s => s.idle ? { idle: true } : { chamber: s.part, chambers: shell.grid.parts.length, ribs: shell.ribs.length, barsPerRib: shell.bars, points: shell.ink.count },
    };
  },
};
