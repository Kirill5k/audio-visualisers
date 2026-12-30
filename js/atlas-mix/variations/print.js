// Print Atlas — a track ID. Every track leaves one fingerprint, drawn ridge by
// ridge, and a ridge swells with the bass. The card on the right keeps them all.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { paintPen, shortTime } from '../mix-frame.js';
import { countLabel, gridOf, mixOf, oncePerMix } from '../mix-grid.js';
import { bassAt, colourMixes, levelAt, smooth, startedAt } from '../mix-model.js';
import { HALF, LIFT, cardOf, edgeAt, ridgesOf } from '../print-model.js';

const CY = 493, SIZE = .895, CARD = { x: 936, y: 104, w: 870, h: 783 }, MIDDLE = CARD.x + CARD.w / 2, BESIDE = 462, ALONE = 960;
const CLEAR = 26;                                      // kept free above the text at the bottom
const COARSE = 3, SETTLE = 1.2;                        // points of a print to one on the card, and seconds a finished print takes to get there
const LABELS = [18, 16, 14];                           // sizes the card's labels may have, the first that fits is taken

/** One print per track. Without a setlist, one per page of up to ten minutes. */
const itemsOf = (grid, mix) => (mix.titled ? grid.parts : mix.pages).map(({ start, end, number = 0 }) => ({ start, end, number }));

function makePrints(A, mix) {
  const grid = gridOf(A, mix), prints = itemsOf(grid, mix), card = prints.length > 1 ? cardOf(prints.length, CARD, 18) : null;
  const shares = colourMixes(prints.map(({ start, end }) => grid.balance(grid.beatAt(start), grid.beatAt(end))));
  const large = createInk(1 << 18), small = createInk(1 << 17);
  /** The highest bass level between two moments. */
  function loudest(from, to) {
    let most = levelAt(A, 0, from);
    for (let i = Math.ceil(from * A.levelRate), end = Math.min(A.levels.length / 3 - 1, to * A.levelRate); i <= end; i++) most = Math.max(most, A.levels[i * 3] / 255);
    return most;
  }
  prints.forEach((print, index) => {
    const ridges = ridgesOf(index), length = print.end - print.start, steps = ridges.reduce((sum, ridge) => sum + ridge.length - 1 + LIFT, 0), pace = length / steps, tint = shares[index].map(share => share * .88), [cx, cy] = card ? card.at(index) : [0, 0];
    Object.assign(print, { index, ridges, pace, from: large.count, starts: [], at: [cx, cy] });
    let done = 0;
    for (const ridge of ridges) {
      const last = ridge.length - 1;
      print.starts.push({ start: print.start + done * pace });
      ridge.forEach(([x, y], i) => {
        const time = print.start + (done + i) * pace, loud = loudest(time, time + pace), edge = smooth((1 - edgeAt(x, y)) / .16), taper = smooth(Math.min(i, last - i) / 3);
        const alpha = (.5 + .5 * loud) * (.35 + .65 * edge), width = (1.5 + 7.6 * Math.min(1, loud * 1.12) ** 1.25) * (.35 + .65 * taper) * (.6 + .4 * edge);
        large.add(x, y, 0, time, tint, alpha, width, i < last);
        if (card && (i % COARSE === 0 || i === last)) small.add(cx + x * card.scale, cy - y * card.scale, print.start, time, tint, alpha, width, i < last);
      });
      done += last + LIFT;
    }
    print.count = large.count - print.from;
  });
  return { prints, card, titled: mix.titled, large: large.finish(), small: small.finish() };
}

export default {
  id: 'print', name: 'Print Atlas', names: 'stack', patch: 0,
  create({ lines, board }) {
    // The print being made, and the last one on its way to the card.
    const [making, leaving] = [0, 1].map(() => lines.strokes({
      declare: 'uniform vec2 uAt; uniform float uSize, uDim, uLive, uSpeed, uReach;',
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float fresh = exp(-(uNow - p.w) / 2.6) * uLive, far = length(p.xy);
        float wave = pulse(far / uSpeed) * exp(-far / uReach) * uLive;
        c.rgb = mix(mix(c.rgb, uLow, .75 * fresh), vec3(1.), sat(.28 * wave));
        c.a = min(1., c.a * (uDim + .45 * fresh + .55 * wave));
        w *= uSize * (1. + .25 * fresh) * (1. + .12 * wave);
        return uAt + p.xy * vec2(1., -1.) * uSize;
      }`,
      values: { uAt: [0, 0], uSize: 1, uDim: 1, uLive: 0, uSpeed: 1, uReach: 1 },
    }));
    const kept = lines.strokes({
      declare: 'uniform float uSize, uFit, uSince;', values: { uSize: 1, uFit: 1, uSince: 0 },
      // z: when the print began, which tells the one being made from the others.
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float fresh = exp(-(uNow - p.w) / 8.) * (p.z >= uSince ? .6 : 0.);
        c.rgb = mix(c.rgb, uLow, .75 * fresh);
        c.a = min(1., c.a * (.95 + .45 * fresh));
        w *= uSize * (1. + .25 * fresh);
        return mix(vec2(${MIDDLE.toFixed(1)}, ${CARD.y}.), p.xy, uFit);
      }`,
    });
    let set = null, pictures = [];

    function clear() { for (const picture of pictures) picture.dispose(); pictures = []; set = null; }

    /** Places in the frame when the picture is made smaller, down from its top, to
     * leave room for large text. */
    const fitted = ([x, y], fit, middle = MIDDLE) => [mixOf(middle, x, fit), mixOf(CARD.y, y, fit)];

    function update({ A, time, mix, glow, textTop }) {
      if (!A) { for (const strokes of [making, leaving, kept]) strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'print', () => makePrints(A, mix));
      if (next !== set) { clear(); set = next; pictures = [lines.load(set.large), lines.load(set.small)]; kept.show(pictures[1]); }
      const { prints, card } = set, print = prints[startedAt(prints, time)], into = print.index ? smooth((time - print.start) / SETTLE) : 1;
      const fit = clamp((textTop - CLEAR - CARD.y) / CARD.h, .5, 1), size = SIZE * fit, cx = card ? BESIDE : ALONE, cy = mixOf(CARD.y, CY, fit);
      making.set({ uAt: [cx, cy], uSize: size, uDim: .72, uLive: 1, uSpeed: 900 * glow.speed, uReach: 1100 * glow.reach });
      making.show(pictures[0], print.from, print.count);
      if (card) kept.set({ uSize: card.scale * fit, uFit: fit, uSince: print.start - 1e-3 });
      if (into < 1) {
        const last = prints[print.index - 1], [x, y] = fitted(last.at, fit);
        leaving.set({ uAt: [mixOf(cx, x, into), mixOf(cy, y, into)], uSize: mixOf(size, card.scale * fit, into), uDim: .7 * (1 - into) });
        leaving.show(pictures[0], last.from, last.count);
      } else leaving.hide();
      const ridge = startedAt(print.starts, time), points = print.ridges[ridge], at = clamp((time - print.starts[ridge].start) / print.pace, 0, points.length - 1.001), i = Math.floor(at);
      const [x, y] = [0, 1].map(k => mixOf(points[i][k], points[i + 1][k], at - i));
      return { print, ridge, fit, x: cx + x * size, y: cy - y * size };
    }

    function oval(p, [cx, cy], scale, color, alpha) {
      const xs = [], ys = [];
      for (let i = 0; i <= 72; i++) { const angle = i / 72 * Math.PI * 2; xs.push(cx + Math.cos(angle) * HALF.width * scale); ys.push(cy + Math.sin(angle) * HALF.height * scale); }
      p.polyline(xs, ys, 0, xs.length, 1, color, alpha);
    }

    function paint(p, s, { A, time, palette, glow }) {
      const c = palette.rgb;
      if (s.idle) { oval(p, [ALONE, CY], SIZE, c.guides, .3); oval(p, [ALONE, CY + 20], SIZE * .55, c.guides, .2); oval(p, [ALONE, CY + 30], SIZE * .2, c.guides, .2); return; }
      if (set.card) for (const print of set.prints) if (print.index >= s.print.index) oval(p, fitted(print.at, s.fit), set.card.scale * s.fit * 1.05, print === s.print ? c.low : c.guides, print === s.print ? .5 : .16);
      paintPen(p, s.x, s.y, glow, c.low, bassAt(A, time));
    }

    /** Track numbers on the card, with start times where all of them have room. */
    function write(s, { time, palette }) {
      if (s.idle || !set.card) return;
      const scale = set.card.scale * s.fit, width = set.card.width * s.fit, half = HALF.width * scale, last = shortTime(set.prints.at(-1).start), numbered = set.prints.some(print => print.number);
      const pairAt = size => board.measure(last, { size }) + (numbered ? board.measure('00', { size }) + size * .6 : 0);
      const room = LABELS.find(size => pairAt(size) + size * 1.1 <= width), size = room ?? clamp(half * .5, 10, LABELS[0]);
      // Under the edges of the print, or close together where the next column is near.
      const reach = width - half * 2 > size * 2 && pairAt(size) <= half * 2 ? half : pairAt(size) / 2;
      for (const print of set.prints) {
        const [x, y] = fitted(print.at, s.fit), playing = print === s.print, on = smooth((time - print.start) / .8), line = y + HALF.height * scale + size * 1.45;
        const label = print.number ? String(print.number).padStart(2, '0') : '', both = label && room;
        if (label) board.text(label, both ? x - reach : x, line, { size, align: both ? 'left' : 'center', color: playing ? palette.low : palette.text, alpha: mixOf(.3, playing ? 1 : .8, on) });
        if (room) board.text(shortTime(print.start), both ? x + reach : x, line, { size, align: both ? 'right' : 'center', color: palette.guides, alpha: mixOf(.25, .85, on) });
      }
    }

    return {
      update, paint, write, dispose: clear,
      meta: s => set.prints.length === 1 ? `RIDGE ${s.ridge + 1} OF ${s.print.ridges.length}` : `${countLabel('PRINT', set.prints, s.print.index)}${set.titled ? '  ·  ONE PRINT PER TRACK' : ''}`,
      info: s => s.idle ? { idle: true } : { print: s.print.index, prints: set.prints.length, columns: set.card?.columns, scale: set.card?.scale, points: set.large.count, cardPoints: set.small.count },
    };
  },
};
