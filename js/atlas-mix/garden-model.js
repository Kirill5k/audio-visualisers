// Where the rake of Garden goes: one stone for every track, and lines that run
// across the frame and flow round all the stones, also those still to come. Pure: no
// DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { mixOf, randomFrom } from './mix-grid.js';
import { smooth } from './mix-model.js';

export const TOP = 112, BOTTOM = 878;     // of the garden
export const RINGS = 4, STEP = 3.2;       // rings round a stone, and pixels between two points of a line
export const EDGE = -20, STEPS = Math.round((1920 - 2 * EDGE) / STEP);
const TEETH = 5, MOST_LINES = 125, FEWEST_LINES = 80;
const STEEP = STEP * 1.9, SCRAP = 26, FADE = 9;   // where a line jumps, and points in the shortest piece and in a fading end
const TRIES = 90;

/** The strip each track gets: the first through the middle, the next ones below and
 * above it in turn. */
export function stripOf(index, count) {
  const middle = count >> 1, strip = middle + (index % 2 ? 1 : -1) * Math.ceil(index / 2);
  return strip < 0 ? index : strip >= count ? count - 1 - index : strip;
}

/** Lays out a garden for `parts`, the tracks. Many tracks get a rake with fewer
 * teeth, few of them several passes each. */
export function gardenOf(parts) {
  const count = parts.length, teeth = clamp(Math.floor(MOST_LINES / count), 1, TEETH), passes = Math.max(1, Math.round(FEWEST_LINES / (count * TEETH)));
  const gap = (BOTTOM - TOP) / (count * passes * teeth), strip = gap * teeth * passes, scale = clamp(Math.sqrt(25 / count), .4, 1.25), ring = Math.min(gap, 9) * Math.min(1, scale);
  const random = randomFrom(15), longest = Math.max(...parts.map(part => part.end - part.start)), stones = [];
  parts.forEach((part, i) => {
    // Stones near the top and bottom are smaller and stand further in, so that lines
    // have room to pass behind them.
    const own = TOP + (stripOf(i, count) + .5) * strip, inside = smooth((Math.min(own - TOP, BOTTOM - own) + 10) / 170), share = ((part.end - part.start) / longest) ** 2 * (.75 + .5 * random());
    const size = scale * (mixOf(12, 15, inside) + mixOf(12, 30, inside) * share), reach = size + (RINGS + .4) * ring, y = clamp(own, TOP + reach * 1.75, BOTTOM - reach * 1.75);
    // Of many places the one furthest from the other stones.
    let x = 0, best = -Infinity;
    for (let k = 0; k < TRIES; k++) {
      const at = mixOf(170, 1750, random()), room = Math.min(700, ...stones.map(stone => Math.hypot(stone.x - at, (stone.y - y) * 1.4) - stone.reach - reach));
      if (room > best) { best = room; x = at; }
    }
    stones.push({ x, y, size, reach, seed: random() * 9 });
  });

  /** Which line runs through a point, as the height it would have without stones. The
   * lines give way as water does, and lie flat towards the edges of the garden. */
  function lineAt(x, y) {
    let moved = 9 * Math.sin(x / 410 + y / 260) + 5 * Math.sin(x / 190 - y / 170 + 2);
    for (const { x: u, y: v, reach } of stones) { const dx = x - u, dy = y - v; moved -= reach ** 2 * dy / Math.max(reach ** 2 * .8, dx * dx + dy * dy); }
    return y + moved * smooth((y - TOP + 54) / 190) * smooth((BOTTOM + 48 - y) / 190);
  }

  /** The heights of one line, from the left edge of the frame to the right. */
  function follow(height) {
    const ys = new Float32Array(STEPS + 1);
    let y = height;
    for (let k = 0; k <= STEPS; k++) {
      const x = EDGE + k * STEP;
      for (let round = 0; round < 7; round++) { const slope = lineAt(x, y + .5) - lineAt(x, y - .5); y -= clamp((lineAt(x, y) - height) / Math.max(.25, Math.abs(slope)) * Math.sign(slope || 1), -9, 9); }
      ys[k] = y;
    }
    return ys;
  }

  /** How firmly the rake is down along a line, 0–1: not inside the rings of a stone,
   * nor where the line jumps to its other side. Scraps between two gaps are left
   * out, and every end fades. */
  function pressOf(ys) {
    const down = Array.from(ys, (y, k) => Math.abs(ys[Math.min(STEPS, k + 1)] - y) <= STEEP && Math.abs(y - ys[Math.max(0, k - 1)]) <= STEEP
      && !stones.some(stone => Math.hypot(EDGE + k * STEP - stone.x, y - stone.y) < stone.reach - ring * .5));
    const press = new Float32Array(STEPS + 1);
    for (let from = 0; from <= STEPS; from++) {
      if (!down[from]) continue;
      let to = from;
      while (to < STEPS && down[to + 1]) to++;
      if (to - from > SCRAP) for (let k = from; k <= to; k++) press[k] = Math.min(from ? smooth((k - from) / FADE) : 1, to < STEPS ? smooth((to - k) / FADE) : 1);
      from = to;
    }
    return press;
  }

  /** The lines of one pass of the rake, each with its heights and where it is down. */
  function passOf(index, pass) {
    const at = stripOf(index, count), from = TOP + (at * passes + (at < count >> 1 ? passes - 1 - pass : pass)) * teeth * gap;
    return Array.from({ length: teeth }, (_, tooth) => { const ys = follow(from + (tooth + .5) * gap); return { ys, press: pressOf(ys) }; });
  }
  return { teeth, passes, gap, ring, stones, passOf };
}

/** Outline of a stone. */
export function outlineOf({ x, y, size, seed }, grown = 1, steps = 48) {
  const xs = new Float32Array(steps + 1), ys = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    const angle = i / steps * Math.PI * 2, radius = size * grown * (1 + .06 * Math.sin(angle * 2 + seed) + .05 * Math.sin(angle * 3 + seed * 2));
    xs[i] = x + radius * Math.cos(angle) * 1.05; ys[i] = y + radius * Math.sin(angle) * .97;
  }
  return { xs, ys };
}
