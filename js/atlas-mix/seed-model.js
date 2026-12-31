// How the seeds of a flower head are laid out: one for every bar, each turned by the
// golden angle from the one before. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { BAR, finale, mixOf } from './mix-grid.js';
import { smooth } from './mix-model.js';

const TAU = Math.PI * 2;
export const GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const TOP = 62;                    // of the whole head
const FIRST = 300, WIDEST = 900, WHOLE = 414;   // radius of the head at the start, once it fills the frame, and when all of it is seen
const LARGEST = 44;                       // distance between seeds; without it, few seeds would be huge
// How far each track's seeds turn away from the golden angle. A hair is enough to
// bend the spirals another way.
const TWIST = [0, .0011, -.0009, .0018, -.0015, .0007, -.002, .0014, -.0005, .0022, -.0018, .0009, -.0012];

/** The angle of every seed. `partOf(bar)` says which track a bar belongs to. */
export function anglesOf(bars, partOf) {
  const angles = new Float32Array(bars);
  let angle = 0;
  for (let bar = 0; bar < bars; bar++) { angle = (angle + GOLDEN + .24 * TWIST[partOf(bar) % TWIST.length]) % TAU; angles[bar] = angle; }
  return angles;
}

/** The head at a moment: how many bars it holds, its radius, the distance `gap` that
 * spaces the seeds, and its middle. `room` is how far down it may reach. Every beat
 * pushes the head outwards, and it comes to rest before the next one. */
export function headAt(grid, time, room, whole = false) {
  const beat = grid.beatAt(time), full = Math.floor(beat), bar = (full + smooth((beat - full) * 1.25)) / BAR, end = finale(grid.duration, time);
  const seen = Math.min(WHOLE, Math.max(150, (room - TOP) / 2)), wide = mixOf(Math.min(FIRST, seen), whole ? seen : WIDEST, smooth(clamp(time / grid.duration / .55)));
  const spread = Math.sqrt(bar + 6), radius = Math.min(LARGEST * spread, mixOf(wide, seen, end));
  return { bar, radius, gap: radius / spread, cy: TOP + seen, end };
}
