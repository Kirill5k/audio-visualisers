// Seed Atlas — the head of a sunflower, with one seed for every bar. New seeds appear
// in the middle and push all the others outwards; loud bars make large ones.
import { createInk } from '../gpu-lines.js';
import { paintPen } from '../mix-frame.js';
import { BAR, gridOf, oncePerMix, spanLabel } from '../mix-grid.js';
import { SEED_DEFAULTS, bassAt } from '../mix-model.js';
import { GOLDEN, TOP, anglesOf, headAt } from '../seed-model.js';
import { NOTES, soundOf } from '../sound-model.js';

const TAU = Math.PI * 2;
const CX = 960, CLEAR = 15;               // the middle, and what stays free above the text
const HATS = 34, QUARTER = 420;           // the lowest note of the hats, and seconds the head takes for a quarter turn

function makeSeeds(A, mix) {
  const grid = gridOf(A, mix), sound = soundOf(A, mix), bars = Math.max(1, Math.floor(grid.bars)), ink = createInk(bars * 2);
  const partOf = bar => grid.partAt(grid.timeOf(bar * BAR + 2)), angles = anglesOf(bars, partOf), firsts = new Set(grid.parts.filter(part => part.number).map(part => Math.round(grid.beatAt(part.start) / BAR)));
  for (let bar = 0; bar < bars; bar++) {
    const from = bar * BAR, to = from + BAR, loud = grid.loudness(from, to), shares = grid.parts[partOf(bar)].shares.map(share => share * (firsts.has(bar) ? .1 : .94));
    let air = 0;
    for (let note = HATS; note < NOTES; note++) air += sound.average(note, from, to) / (NOTES - HATS);
    for (const end of [-1, 1]) ink.add(bar, angles[bar], end, grid.timeOf(from), shares, .34 + .66 * loud, 0, end < 0, .12 + .88 * loud ** 1.3, air);
  }
  return { grid, bars, ink: ink.finish() };
}

export default {
  id: 'seed', name: 'Seed Atlas', names: 'stack', patch: .92, shade: { top: 110, bottom: 215, strength: .92 },
  create({ settings, lines }) {
    const strokes = lines.strokes({
      declare: 'uniform float uBar, uGap, uMiddle, uSize, uSpin, uSpeed, uReach, uEnd;',
      // A seed is a short line that points away from the middle.
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float since = uBar - p.x, r = uGap * sqrt(max(0., since) + .12), a = p.y + uSpin, fresh = exp(-since / 22.), wave = pulse(r / uSpeed) * exp(-r / uReach);
        float size = uGap * uSize * smoothstep(0., 1.1, since) * (1. + .42 * wave + .22 * fresh);
        c.rgb = mix(c.rgb, vec3(1.), sat(.42 * fresh + .4 * wave));
        c.a = min(1., c.a * (.74 + .5 * wave + .4 * fresh + .2 * uEnd));
        w = size * (.3 + .62 * e.z);
        return vec2(${CX}., uMiddle) + (r + p.z * size * (.1 + .42 * e.z)) * vec2(sin(a), -cos(a));
      }`,
      values: { uBar: 0, uGap: 10, uMiddle: 0, uSize: 1, uSpin: 0, uSpeed: 1, uReach: 1, uEnd: 0 },
    });
    let set = null, picture = null;

    function clear() { picture?.dispose(); set = picture = null; }

    function update({ A, time, mix, glow, textTop }) {
      if (!A) { strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'seed', () => makeSeeds(A, mix));
      if (next !== set) { clear(); set = next; picture = lines.load(set.ink); strokes.show(picture); }
      const { seedSize, seedWhole } = { ...SEED_DEFAULTS, ...settings }, head = headAt(set.grid, time, textTop - CLEAR, seedWhole);
      strokes.set({ uBar: head.bar, uGap: head.gap, uMiddle: head.cy, uSize: seedSize / 100, uSpin: time / QUARTER * TAU / 4, uSpeed: 900 * glow.speed, uReach: 620 * glow.reach, uEnd: head.end });
      return head;
    }

    function paint(p, s, { A, time, palette, glow }) {
      const c = palette.rgb;
      if (s.idle) { for (let i = 1; i <= 420; i++) { const r = 20 * Math.sqrt(i), a = i * GOLDEN; p.disk(CX + r * Math.sin(a), TOP + 414 - r * Math.cos(a), 1.6, c.guides, .4); } return; }
      paintPen(p, CX, s.cy, glow, c.low, bassAt(A, time), { size: glow.dot * 1.1 });
    }

    return {
      update, paint, dispose: clear,
      meta: s => `SEED ${Math.min(set.bars, Math.floor(s.bar) + 1)} OF ${set.bars}  ·  ONE SEED = ${spanLabel(set.grid, 1)}`,
      info: s => s.idle ? { idle: true } : { seed: Math.min(set.bars, Math.floor(s.bar) + 1), seeds: set.bars, radius: s.radius, gap: s.gap },
    };
  },
};
