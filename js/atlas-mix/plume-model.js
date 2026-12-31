// How the feathers of Plume share their fan, for any number of tracks. Pure: no DOM,
// so Node can test it.
import { mixOf } from './mix-grid.js';
import { clamp } from '../atlas-suite/suite-dsp.js';
import { smooth } from './mix-model.js';

export const QUILL = .13;                 // share of a feather below its first barb
const OPEN = 73 / 180 * Math.PI, WIDEST = .24;   // half of the finished fan, and the widest step between two feathers
const EASE = 9;                           // most seconds the others take to make room
const UPRIGHT = 812, LEVEL = 915;         // lengths of a feather that points up and of one that lies

/** Where a feather stands while another one plays: the newest in the middle, older
 * ones on both sides of it in turn. */
export const rankOf = (index, playing) => index === playing ? 0 : (index % 2 ? 1 : -1) * Math.ceil((playing - index) / 2);

const stepOf = playing => Math.min(WIDEST, OPEN / Math.max(1, Math.ceil(playing / 2)));

/** The fan at a moment: `turn`, `long` and `wide` of every feather, four numbers
 * each. `feathers` have a `start`, an `end` and a `share` of the full length. */
export function fanAt(feathers, playing, time, out = new Float32Array(feathers.length * 4)) {
  const { start, end } = feathers[playing], since = playing ? smooth((time - start) / Math.min(EASE, (end - start) * .8)) : 1;
  const step = mixOf(stepOf(Math.max(0, playing - 1)), stepOf(playing), since);
  feathers.forEach((feather, i) => {
    const rank = i > playing ? 0 : i === playing ? 0 : mixOf(rankOf(i, playing - 1), rankOf(i, playing), since), turn = rank * step, front = clamp(1 - Math.abs(rank));
    const long = mixOf(UPRIGHT, LEVEL, Math.sin(turn) ** 2) * feather.share, wide = Math.min(mixOf(66, 92, front), mixOf(1.02, 1.25, front) * step * .31 * long + 6);
    out.set([turn, long, wide, 0], i * 4);
  });
  return out;
}

/** How far a feather leans at a distance from its foot: it bends outwards, and sways
 * a little. The shader does the same. */
export const leanAt = (turn, along, time, index) => turn * (1 + .1 * (along / 800) ** 2) + .012 * Math.sin(time * .5 + index * 1.7) * along / 800;

/** Bars to a pair of barbs: few enough for the longest feather to show single ones,
 * and parts of a bar where all tracks are short. */
export const barsPerBarb = grid => {
  const longest = Math.max(...grid.parts.map(part => grid.beatAt(part.end) - grid.beatAt(part.start))) / 4;
  return [.25, .5].find(bars => longest / bars <= 130) ?? [1, 2, 4, 8, 16, 32].find(bars => longest / bars <= 230) ?? 64;
};
