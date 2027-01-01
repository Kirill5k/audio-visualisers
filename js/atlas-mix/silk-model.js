// The band of Silk: threads between two curves, which are bent another way in every
// track. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { between, finale, mixOf, turnTo } from './mix-grid.js';

const TAU = Math.PI * 2;
export const THREADS = 128, FEWEST = 28;  // at the end of the mix, and at its start
const CHANGE = 14;                        // most seconds from one track's folds to the next
const SWAY = [.11, -.083];                // how fast the two waves of a curve move along

const curvesAt = (turn, time) => [3, 5, 7].map(seed => {
  const [high, folds, a, b] = between(turn, seed, random => [190 + 120 * random(), 3.2 + 3.6 * random(), TAU * random(), TAU * random()]);
  return [high, folds, (a + time * SWAY[0]) % TAU, (b + time * SWAY[1]) % TAU];
});

/** The band at a moment: how many threads it has, how wide it opens, and three curves,
 * its upper edge, its lower edge and the one between them. Each is its height, how
 * often it folds and where its two waves stand. */
export function bandAt(grid, time) {
  const turn = turnTo(grid, time, CHANGE), last = grid.parts.length - 1;
  // Every track adds a few threads. A single track adds them all by itself.
  const grown = last ? (turn.index + turn.share - 1) / last : time / grid.duration;
  return { turn, threads: mixOf(FEWEST, THREADS, clamp(grown)), open: (.6 + .5 * grid.energy(time)) * (1 + .15 * finale(grid.duration, time)), curves: curvesAt(turn, time) };
}
/** What there is to see before there is any sound. */
export const bandAtRest = () => ({ threads: FEWEST, open: .7, curves: curvesAt({ index: 0, before: 0, share: 1 }, 0) });
