// The disc of Roto: a circle for every beat, each a little off centre. Pure: no DOM,
// so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { between, finale, turnTo } from './mix-grid.js';

const TAU = Math.PI * 2;
export const CIRCLES = 38, MIDDLE = [960, 484];
const FURTHEST = 1268, BEND = 1.45;       // radius at which a circle leaves, past every corner, and how growth speeds up
const NEAR = 30, FAR = 46;                // how far off centre circles are in quiet music, and how much further in loud
const CHANGE = 6;                         // most seconds from one track's funnel to the next

export const radiusAt = age => FURTHEST * (age / CIRCLES) ** BEND;

/** The circles at a moment, the newest first. `rings` has x, y, radius and opacity of
 * each, `looks` its shares of the three colours and its thickness. `depth` scales how
 * far off centre they are, `turn` is the beats in which the disc goes round once, and
 * `swell` the bass, which pushes them outwards a little. */
export function discAt(grid, time, { depth = 1, turn = 8, swell = 0 } = {}, out = { rings: new Float32Array(CIRCLES * 4), looks: new Float32Array(CIRCLES * 4) }) {
  const beat = grid.beatAt(time), newest = Math.floor(beat), end = finale(grid.duration, time), change = turnTo(grid, time, CHANGE);
  // How much further round each circle lies than the next: this shapes the funnel.
  const [step] = between(change, 23, random => [1 / (5 + 13 * random())]), wide = (NEAR + FAR * grid.energy(time)) * (1 + .16 * swell * swell) * depth * (1 - end);
  for (let i = 0; i < CIRCLES; i++) {
    const age = i + beat - newest, own = newest - i, at = i * 4;
    if (own < 0) { out.rings.fill(0, at, at + 4); out.looks.fill(0, at, at + 4); continue; }
    const loud = grid.loudness(own, own + 1), { sums } = grid.balance(own, own + 1), all = sums[0] + sums[1] + sums[2] + 1e-6, { shares } = grid.parts[grid.partAt(grid.timeOf(own + .01))];
    const angle = TAU * (beat / turn % 1 - age * step), off = wide * Math.min(1, age / 3.8);
    out.rings[at] = MIDDLE[0] + off * Math.cos(angle); out.rings[at + 1] = MIDDLE[1] + off * Math.sin(angle); out.rings[at + 2] = 5 + radiusAt(age);
    out.rings[at + 3] = (.5 + .45 * loud) * clamp(age / .8) * clamp((CIRCLES - age) / 2);
    for (let k = 0; k < 3; k++) out.looks[at + k] = .65 * shares[k] + .35 * sums[k] / all;
    out.looks[at + 3] = 1.2 + 13 * loud * loud * (.4 + age / 34);
  }
  return Object.assign(out, { index: change.index, beat });
}
