// The plate of Sand: the ways it can ring, which of them each passage of the mix
// calls up, where sand comes to rest on it, and how the small plates beside it are
// laid out for any number of tracks. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { BAR, mixOf, randomFrom } from './mix-grid.js';
import { FRAME } from './mix-frame.js';
import { NOTES } from './sound-model.js';

export const SECTION = 16;                // bars to a figure
const LARGEST = 118, BESIDE = 16, BELOW = 38, ROOM = { width: 396, height: 760 }, MIDDLE = 478;   // of the small plates on each side
const GRAINS = 4200, FEWEST = 500, SETTLING = 14;   // grains on the largest small plate and on the least, and how often they move

/** Ways a square plate can ring, from low to high. Those with even numbers only, or
 * odd ones only, look the same from all four sides. */
const WAYS = [0, 1].map(odd => {
  const list = [];
  for (let n = odd; n <= 10; n += 2) for (let m = n + 2; m <= 12 + odd; m += 2) list.push([n, m]);
  return list.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
});

/** How far the plate moves at x, y, both 0–1, and the slope there, when it rings one
 * way: `[n, m, sign, strength]`. The shader does the same. */
export function ringAt(x, y, [n, m, sign, strength]) {
  const { PI, cos, sin } = Math, nx = cos(n * PI * x), mx = cos(m * PI * x), ny = cos(n * PI * y), my = cos(m * PI * y);
  return [strength * (nx * my + sign * mx * ny), -PI * strength * (n * sin(n * PI * x) * my + sign * m * sin(m * PI * x) * ny), -PI * strength * (m * nx * sin(m * PI * y) + sign * n * mx * sin(n * PI * y))];
}

/** What rings in each stretch of sixteen bars: a low, a middle and a high way, chosen
 * by which notes are loudest there. */
export function sectionsOf(grid, sound) {
  const random = randomFrom(5), sections = [];
  for (const part of grid.parts) {
    const from = grid.beatAt(part.start), to = grid.beatAt(part.end), count = Math.max(1, Math.round((to - from) / BAR / SECTION)), own = Math.floor(7 * random()), sign = part.index % 3 ? 1 : -1, list = WAYS[part.index % 2];
    for (let i = 0; i < count; i++) {
      const a = mixOf(from, to, i / count), b = mixOf(from, to, (i + 1) / count), loud = grid.loudness(a, b), notes = Array.from({ length: NOTES }, (_, note) => sound.average(note, a, b) ** 3);
      /** Where the loudest notes of a range lie in it, 0–1, with the middle spread out. */
      const centre = (low, high) => {
        let sum = 1e-6, at = 0;
        for (let note = low; note < high; note++) { sum += notes[note]; at += notes[note] * (note - low) / (high - low - 1); }
        return clamp((at / sum - .5) * 2.4 + .5);
      };
      const picks = [1 + own % 4 + 4 * centre(0, 16), 4 + own * 3 % 6 + 7 * centre(14, 34), 9 + own * 5 % 6 + 8 * centre(30, NOTES)], strengths = [1, .6 + .3 * loud, .35 + .35 * loud];
      sections.push({ start: grid.timeOf(a), end: grid.timeOf(b), part: part.index, loud, ways: picks.map((pick, j) => [...list[clamp(Math.round(pick), 0, list.length - 1)], sign, strengths[j]]) });
    }
  }
  return sections;
}

/** Moves a grain to the nearest line on which the plate stands still. */
export function restAt(x, y, ways) {
  for (let k = 0; k < SETTLING; k++) {
    let value = 0, dx = 0, dy = 0;
    for (const way of ways) { const [v, a, b] = ringAt(x, y, way); value += v; dx += a; dy += b; }
    const step = .8 * value / (dx * dx + dy * dy + 6);
    x = clamp(x - dx * step); y = clamp(y - dy * step);
  }
  return [x, y];
}

/** The small plates: the first half of the tracks on the left, the others on the
 * right, as large as they fit. One track needs none. */
export function platesOf(count) {
  if (count < 2) return [];
  const half = Math.ceil(count / 2);
  let best = { size: -1 };
  for (let columns = 1; columns <= half; columns++) {
    const rows = Math.ceil(half / columns), size = Math.min(LARGEST, (ROOM.width + BESIDE) / columns - BESIDE, ROOM.height / rows - BELOW);
    if (size > best.size + .5) best = { columns, rows, size };
  }
  const { columns, rows, size } = best, block = columns * (size + BESIDE) - BESIDE, top = MIDDLE - (rows * (size + BELOW) - 20) / 2;
  return Array.from({ length: count }, (_, i) => {
    const right = i >= half, k = right ? i - half : i;
    return { x: (right ? FRAME.right - block : FRAME.left) + k % columns * (size + BESIDE), y: top + Math.floor(k / columns) * (size + BELOW), size };
  });
}
/** Smaller plates need fewer grains. */
export const grainsOn = ({ size }) => Math.round(Math.max(FEWEST, GRAINS * (size / LARGEST) ** 2));
