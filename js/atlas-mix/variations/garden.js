// Garden Atlas — raked gravel, seen from above. Every track sets down a stone. The
// rake draws rings round it, then lines from one side of the garden to the other,
// each as thick as its part of the sound is loud.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { BOTTOM, EDGE, RINGS, STEP, STEPS, TOP, gardenOf, outlineOf } from '../garden-model.js';
import { createInk } from '../gpu-lines.js';
import { paintPen } from '../mix-frame.js';
import { countLabel, finale, gridOf, mixOf, oncePerMix } from '../mix-grid.js';
import { GARDEN_DEFAULTS, bassAt, blend, smooth, startedAt } from '../mix-model.js';
import { NOTES, soundOf } from '../sound-model.js';

const TAU = Math.PI * 2;
const WALK = 3, ROUND = 45;               // most seconds from the end of a pass to the next stone, and round it
const TURN = 90, EVERY = 6, CLEAR = 30;   // points in a ring, how many of them the pen is led by, and what stays free above the text

function makeGarden(A, mix) {
  const grid = gridOf(A, mix), sound = soundOf(A, mix), { teeth, passes, gap, ring, stones, passOf } = gardenOf(grid.parts), ink = createInk(1 << 17), pen = [];
  // The bass takes fewer notes than the hats, so every tooth has something to do.
  const edges = Array.from({ length: teeth + 1 }, (_, i) => Math.round(NOTES * (i / teeth) ** 1.1));
  function loudAt(time, tooth, beats) {
    const beat = grid.beatAt(time);
    let sum = 0;
    for (let note = edges[tooth]; note < edges[tooth + 1]; note++) sum += sound.average(note, beat, beat + beats);
    return sum / (edges[tooth + 1] - edges[tooth]);
  }
  let made = 0;
  grid.parts.forEach((part, i) => {
    const stone = stones[i], length = part.end - part.start, away = i ? Math.min(WALK, length * .05) : 0, round = Math.min(length * .2, ROUND), tint = part.shares;
    Object.assign(stone, { start: part.start, shares: part.shares });
    for (let k = 0, all = RINGS * TURN; k <= all; k++) {
      const share = k / all, angle = -TAU / 4 + share * RINGS * TAU, radius = stone.size + ring * (.9 + share * RINGS * .92), time = part.start + mixOf(away, round, share), loud = loudAt(time, 0, .5);
      const x = stone.x + radius * Math.cos(angle) * 1.05, y = stone.y + radius * Math.sin(angle) * .97;
      ink.add(x, y, 0, time, tint, .5 + .4 * loud, 1.1 + 1.9 * loud, k < all);
      if (k % EVERY === 0) pen.push({ start: time, x, y });
    }
    for (let pass = 0; pass < passes; pass++, made++) {
      // Each pass starts on the side where the last one ended.
      const lines = passOf(i, pass), lasts = (length - round) / passes, from = part.start + round + pass * lasts, beats = Math.max(.5, lasts / grid.duration * grid.total / STEPS), at = made % 2 ? q => STEPS - q : q => q;
      lines.forEach(({ ys, press }, tooth) => {
        const beside = lines[tooth ? tooth - 1 : Math.min(1, teeth - 1)].ys;
        for (let q = 0; q <= STEPS; q++) {
          const k = at(q), time = from + lasts * q / STEPS, loud = press[k] ? loudAt(time, tooth, beats) : 0;
          // Where stones press the lines together, they get thinner.
          const room = teeth > 1 ? clamp(Math.abs(ys[k] - beside[k]) / gap, .15, 1) : 1;
          ink.add(EDGE + k * STEP, ys[k], 0, time, tint, press[k] * (.3 + .6 * loud) * mixOf(.55, 1, room), mixOf(.7, .9, room) + Math.min(4, gap * .42) * loud ** 1.5 * room ** 1.6, q < STEPS);
        }
      });
      const { ys } = lines[teeth >> 1];
      for (let q = 0; q <= STEPS; q += 4) pen.push({ start: from + lasts * q / STEPS, x: EDGE + at(q) * STEP, y: ys[at(q)] });
    }
  });
  return { grid, stones, teeth, passes, pen, ink: ink.finish() };
}

export default {
  id: 'garden', name: 'Garden Atlas', names: 'stack', patch: .92, floor: BOTTOM + 6,
  create({ settings, lines }) {
    const strokes = lines.strokes({
      declare: 'uniform vec2 uPen; uniform float uSpeed, uReach, uEnd, uThick, uFit;', values: { uPen: [0, 0], uSpeed: 1, uReach: 1, uEnd: 0, uThick: 1, uFit: 1 }, defines: { LONGEST: '60.' },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        if (c.a < .01) { c.a = 0.; return p.xy; }
        float fresh = exp(-(uNow - p.w) / 9.), far = length(p.xy - uPen), wave = pulse(far / uSpeed) * exp(-far / uReach);
        c.rgb = mix(c.rgb, vec3(1.), sat(.5 * fresh + .5 * wave));
        c.a = min(1., c.a * (.74 + .5 * fresh + .9 * wave + .3 * uEnd));
        w *= uThick * uFit * (1. + .3 * fresh + .6 * wave);
        return vec2(p.x, mix(${TOP}., p.y, uFit));
      }`,
    });
    let garden = null, picture = null;

    function clear() { picture?.dispose(); garden = picture = null; }

    function update({ A, time, duration, mix, glow, textTop }) {
      if (!A) { strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'garden', () => makeGarden(A, mix));
      if (next !== garden) { clear(); garden = next; picture = lines.load(garden.ink); strokes.show(picture); }
      const { pen, grid } = garden, i = Math.min(pen.length - 2, startedAt(pen, time)), a = pen[i], b = pen[i + 1], share = clamp((time - a.start) / Math.max(1e-6, b.start - a.start));
      const x = mixOf(a.x, b.x, share), y = mixOf(a.y, b.y, share), fit = clamp((textTop - CLEAR - TOP) / (BOTTOM - TOP), .5, 1), { gardenLines, gardenAhead } = { ...GARDEN_DEFAULTS, ...settings };
      strokes.set({ uPen: [x, y], uSpeed: 700 * glow.speed, uReach: 520 * glow.reach, uEnd: finale(duration, time), uThick: gardenLines / 100, uFit: fit });
      return { part: grid.partAt(time), x, y: mixOf(TOP, y, fit), fit, ahead: gardenAhead, level: bassAt(A, time) };
    }

    function paintStone(p, stone, fit, grown, color, alpha) {
      const { xs, ys } = outlineOf(stone, grown);
      p.polyline(xs, ys.map(y => mixOf(TOP, y, fit)), 0, xs.length, 1.5, color, alpha);
    }

    function paint(p, s, { time, palette, glow }) {
      const c = palette.rgb;
      if (s.idle) {
        for (let y = 200; y <= 800; y += 60) { const xs = Array.from({ length: 97 }, (_, i) => i * 20); p.polyline(xs, xs.map(x => y + 12 * Math.sin(x / 410 + y / 260) + 7 * Math.sin(x / 190 - y / 170 + 2)), 0, xs.length, 1, c.guides, .25); }
        return;
      }
      garden.stones.forEach((stone, i) => {
        const on = smooth((time - stone.start) / 2.5), own = blend(stone.shares, [c.low, c.mid, c.high]);
        if (s.ahead && on < 1) paintStone(p, stone, s.fit, 1, c.guides, .3 * (1 - on));
        if (on <= 0) return;
        paintStone(p, stone, s.fit, mixOf(1.25, 1, on), own, (i === s.part ? 1 : .55) * on);
        if (i === s.part && glow.level > 0) { p.glow(true); p.bloom(stone.x, mixOf(TOP, stone.y, s.fit), stone.size * (2 + s.level), own, .2 * glow.level * on * s.level); p.glow(false); }
      });
      paintPen(p, s.x, s.y, glow, c.low, s.level);
    }

    return {
      update, paint, dispose: clear,
      meta: s => `${countLabel('STONE', garden.grid.parts, s.part)}  ·  ${garden.passes === 1 ? 'ONE PASS' : `${garden.passes} PASSES`} OF THE RAKE PER TRACK`,
      info: s => s.idle ? { idle: true } : { stone: s.part, stones: garden.stones.length, teeth: garden.teeth, passes: garden.passes, points: garden.ink.count, fit: s.fit },
    };
  },
};
