// How Polaris lays out a mix in the sky: how long the trails are, when meteors fall
// and where the hills stand. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { FRAME } from './mix-frame.js';
import { BAR, blur, mixOf, randomFrom } from './mix-grid.js';

const TAU = Math.PI * 2;
export const SWEEP = 2.2;                 // radians a trail covers by the end of the mix
/** Length of the trails, in radians. They grow faster at first, so the sky isn't
 * empty for the first tracks. */
export const laidAt = (time, duration) => SWEEP * clamp(time / duration) ** .62;

const SHOWER = 7, RETURN = 3;             // meteors when a track starts, and when the music comes back in
const EVERY = 16, LIFT = .16, REST = 25, APART = 12;   // bars between single ones, how much louder a return is, seconds between showers and beside them
/** Meteors: a shower for every new track, a few where the music comes back in after
 * a break, and one every sixteen bars between them. They fall away from the pole. */
export function meteorsOf(grid, [px, py]) {
  const meteors = [];
  function add(start, seed, big) {
    const random = randomFrom(seed), angle = random() * TAU, from = 190 + 420 * random(), length = (big ? 420 : 300) + 260 * random();
    meteors.push({
      start, big, lasts: 1 + .6 * random(), dx: Math.cos(angle) * length, dy: Math.sin(angle) * length * .62,
      x: px + from * Math.cos(angle) * 1.35, y: clamp(py + from * Math.sin(angle) * .8, 70, 690),
    });
  }
  const showers = [];
  function shower(start, seed, count) { showers.push(start); for (let k = 0; k < count; k++) add(start + .16 * k * k + .12 * k, seed + k, k === 0); }
  const near = (time, seconds) => showers.some(start => Math.abs(start - time) < seconds);
  grid.parts.slice(1).forEach((part, i) => shower(part.start, 900 + i * 11, SHOWER));
  for (let beat = 8 * BAR; beat < grid.total - 4 * BAR; beat += 4 * BAR) {
    const time = grid.timeOf(beat);
    if (grid.loudness(beat, beat + 2 * BAR) - grid.loudness(beat - 4 * BAR, beat) > LIFT && !near(time, REST)) shower(time, 4000 + beat, RETURN);
  }
  for (let beat = EVERY * BAR; beat < grid.total; beat += EVERY * BAR) if (!near(grid.timeOf(beat), APART)) add(grid.timeOf(beat), 7000 + beat, false);
  return meteors.sort((a, b) => a.start - b.start);
}

export const BASE = 914, HILL = 481;      // the foot of the hills, clear of the text below, and points along them
const RISE = 128;
/** The hills are the energy of the mix, from the left margin to the right. */
export function hillsOf(grid) {
  const slots = 240, calm = blur(Float32Array.from({ length: slots }, (_, i) => grid.energy((i + .5) / slots * grid.duration)), 3), xs = new Float32Array(HILL), ys = new Float32Array(HILL);
  for (let i = 0; i < HILL; i++) {
    const x = xs[i] = i / (HILL - 1) * 1920, share = (x - FRAME.left) / (FRAME.right - FRAME.left), at = clamp(share) * slots - .5, slot = Math.max(0, Math.min(slots - 2, Math.floor(at)));
    const beyond = share < 0 ? 1 + share * 3 : share > 1 ? 1 - (share - 1) * 3 : 1;
    ys[i] = BASE - 22 - RISE * mixOf(calm[slot], calm[slot + 1], clamp(at - slot)) * beyond ** 1.2 - 4 * Math.sin(x * .019 + 1) - 2 * Math.sin(x * .053);
  }
  return { xs, ys };
}
const LEVEL = BASE - 42;                  // where the ground lies without hills
/** Ground without hills, for a straight timeline. */
export const plainOf = () => ({ xs: Float32Array.from({ length: HILL }, (_, i) => i / (HILL - 1) * 1920), ys: new Float32Array(HILL).fill(LEVEL) });
/** Height of the ridge at `x`, on the line drawn between the points of the hills. */
export function ridgeAt({ ys }, x) {
  const at = clamp(x / 1920) * (HILL - 1), slot = Math.min(HILL - 2, Math.floor(at));
  return mixOf(ys[slot], ys[slot + 1], at - slot);
}
/** Where a moment of the mix stands on the ridge. */
export function placeOnRidge(hills, time, duration) {
  const x = mixOf(FRAME.left, FRAME.right, clamp(time / duration));
  return { x, y: ridgeAt(hills, x) };
}
/** A stop on the ridge for the start of every track; none without a setlist. */
export const stopsOf = (grid, hills) => grid.parts.filter(part => part.number)
  .map(({ number, start, shares }) => ({ number, start, shares, ...placeOnRidge(hills, start, grid.duration) }));
