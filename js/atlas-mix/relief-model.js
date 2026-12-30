// What the 3D pictures of Atlas Mix are made of: the spectrum of the whole mix,
// counted in beats so that kicks line up, at every level of detail from sixteenths
// of a beat to four bars, and the layouts that make room for any number of tracks.
// Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { GRID_ROWS, hzRow } from '../atlas-suite/suite-analysis-core.js';
import { once } from '../atlas-suite/suite-model.js';
import { BAR, gridOf, mixOf, oncePerMix, randomFrom } from './mix-grid.js';
import { smooth } from './mix-model.js';

export const ROWS = 80;                   // bands of a spectrum, 36 Hz to 13.5 kHz
export const PER_BEAT = 16, PER_BAR = PER_BEAT * BAR, PER_PHRASE = PER_BAR * 4;   // spectra
const LOWEST = 36, REACH = 13500 / LOWEST;
const DEPTH = Math.log2(PER_PHRASE);      // level k holds the averages of 2^k spectra
const RANGE = 107, QUIETEST = 8;          // of the analysis's bytes: 42 dB, and a band without sound

export const RELIEF_DEFAULTS = Object.freeze({ reliefHeight: 100, reliefLines: 100 });
export const STAR_DEFAULTS = Object.freeze({ starSize: 100, starLight: 100 });
/** `islandTurns`: whether an island turns under the waveform of Archipelago, or the
 * waveform goes round the island. */
export const ISLAND_DEFAULTS = Object.freeze({ islandTurns: true });
export const LAYER_DEFAULTS = Object.freeze({ layerNames: true, layerNameSize: 15 });
export const VIEW_DEFAULTS = Object.freeze({ turn: 0, tilt: 0, zoom: 100, drift: 100 });
export const VIEW_RANGES = Object.freeze({ turn: [-180, 180], tilt: [-60, 60], zoom: [50, 200], drift: [0, 300] });

/** How far the camera of one visualiser has been moved from where it belongs:
 * angles in radians, `zoom` and `drift` as factors. */
export function viewOf(settings, id) {
  const read = key => { const value = settings.views?.[id]?.[key]; return clamp(Number.isFinite(value) ? value : VIEW_DEFAULTS[key], ...VIEW_RANGES[key]); };
  return { turn: read('turn') * Math.PI / 180, tilt: read('tilt') * Math.PI / 180, zoom: read('zoom') / 100, drift: read('drift') / 100 };
}

/** Rises over the last half minute, while the camera moves to the closing view. */
export const closing = (duration, time) => smooth((time - duration + Math.min(32, duration * .1)) / Math.min(26, duration * .08));

// ── Spectrum ─────────────────────────────────────────────────────────────────

/** The loudest of the analysis's rows in each band, for every frame, and what
 * its bytes come to between a band's usual quiet and loud moments. */
const bandsOf = A => once(A, 'relief-bands', () => {
  const edges = Array.from({ length: ROWS + 1 }, (_, band) => Math.min(GRID_ROWS, Math.round(hzRow(LOWEST * REACH ** (band / ROWS)))));
  const bytes = new Uint8Array(A.frames * ROWS), counts = new Uint32Array(ROWS * 256), grid = A.grid;
  for (let frame = 0; frame < A.frames; frame++) {
    const from = frame * GRID_ROWS, to = frame * ROWS;
    for (let band = 0; band < ROWS; band++) {
      let most = 0;
      for (let row = from + edges[band], end = from + edges[band + 1]; row < end; row++) if (grid[row] > most) most = grid[row];
      bytes[to + band] = most; counts[band * 256 + most]++;
    }
  }
  const quantile = (band, share) => { let value = 0; for (let left = share * A.frames; value < 255 && (left -= counts[band * 256 + value]) > 0;) value++; return value; };
  const looks = new Float32Array(ROWS * 256);
  for (let band = 0; band < ROWS; band++) {
    const high = quantile(band, .996), low = Math.max(quantile(band, .04), high - RANGE), range = Math.max(24, high - low);
    if (high > QUIETEST) for (let value = 0; value < 256; value++) looks[band * 256 + value] = 255 * clamp((value - high) / range + 1);
  }
  return { bytes, looks };
});

/** The spectrum of a mix: `levels[k]` has one row of bytes for every 2^k spectra,
 * and there are sixteen spectra to a beat. `parts` are the tracks with the spectra
 * they start and end at, `tint` their colour as shares of low, mid and high. */
export const spectraOf = (A, mix) => oncePerMix(A, mix, 'relief', () => {
  const { bytes, looks } = bandsOf(A), grid = gridOf(A, mix), end = grid.total * PER_BEAT;
  const count = Math.max(1, Math.ceil(end / PER_PHRASE)) * PER_PHRASE, first = new Uint8Array(count * ROWS), last = A.frames - 1;
  for (let beat = 0; beat < grid.total; beat++) {
    // Time runs evenly between two beats.
    const share = Math.min(1, grid.total - beat), start = grid.timeOf(beat), length = (grid.timeOf(beat + share) - start) / share;
    for (let i = 0; i < PER_BEAT * share; i++) {
      const at = Math.min(last, (start + length * (i + .5) / PER_BEAT) * A.frameRate), frame = Math.min(Math.max(0, last - 1), Math.floor(at)), t = Math.min(1, at - frame);
      const a = frame * ROWS, b = Math.min(last, frame + 1) * ROWS, to = (beat * PER_BEAT + i) * ROWS;
      for (let band = 0; band < ROWS; band++) first[to + band] = looks[band * 256 + bytes[a + band]] * (1 - t) + looks[band * 256 + bytes[b + band]] * t;
    }
  }
  const levels = [first];
  for (let k = 1; k <= DEPTH; k++) {
    const from = levels[k - 1], to = new Uint8Array(from.length / 2);
    for (let row = 0; row < to.length; row += ROWS) for (let band = 0, a = row * 2; band < ROWS; band++) to[row + band] = (from[a + band] + from[a + ROWS + band] + 1) >> 1;
    levels.push(to);
  }
  // Colours further apart than the ones in the flat pictures, as landscapes are dark.
  const parts = grid.parts.map(part => {
    const strong = part.shares.map(share => share ** 3.2), sum = strong.reduce((a, b) => a + b) || 1, g0 = grid.beatAt(part.start) * PER_BEAT;
    return { ...part, g0, g1: Math.max(g0 + 1, grid.beatAt(part.end) * PER_BEAT), tint: strong.map(share => share / sum) };
  });
  return { grid, parts, levels, count, end, at: time => grid.beatAt(time) * PER_BEAT };
});

/** Average level, 0–1, of the spectra around `g`, read from single bars. */
export function barLevel({ levels, count }, g, frequency) {
  const bars = levels[Math.log2(PER_BAR)], last = count / PER_BAR - 1, y = clamp(g / PER_BAR - .5, 0, last), x = clamp(frequency) * (ROWS - 1);
  const row = Math.min(Math.max(0, last - 1), Math.floor(y)), band = Math.min(ROWS - 2, Math.floor(x)), t = y - row, u = x - band;
  const read = at => mixOf(bars[at * ROWS + band], bars[at * ROWS + band + 1], u);
  return mixOf(read(row), read(Math.min(last, row + 1)), t) / 255;
}

// ── Settling ─────────────────────────────────────────────────────────────────

export const WARP = 1024;
/** Fresh sound rolls off the pen and slows down into its place. A moment ends up
 * evenly between `g0` and `g1`, 0 to 1, and the pen runs up to `lead` ahead of it.
 * Writes, for even steps from the oldest sound to the pen, how old it is there and
 * how fast that changes, and returns where the two ends are. */
export function settleInto(out, { g0, g1 }, now, lead, { tau = 200, fade = .25 } = {}) {
  const span = Math.max(1, g1 - g0), share = clamp((now - g0) / span), ahead = lead * smooth((now - g0) / (tau * 3)) * smooth((1 - share) / fade);
  const played = clamp(now - g0, 1e-3, span), at = age => (played - age) / span + ahead * Math.exp(-age / tau), first = at(played), pen = at(0);
  let oldest = played;
  for (let i = 0; i < WARP; i++) {
    const place = mixOf(first, pen, i / (WARP - 1));
    let low = 0, high = oldest;
    for (let n = 0; n < 26; n++) { const middle = (low + high) / 2; if (at(middle) > place) low = middle; else high = middle; }
    out[i * 2] = oldest = (low + high) / 2;
  }
  for (let i = 0; i < WARP; i++) {
    const a = Math.max(0, i - 1), b = Math.min(WARP - 1, i + 1);
    out[i * 2 + 1] = Math.abs(out[b * 2] - out[a * 2]) / (b - a) * (WARP - 1);
  }
  return { first, pen };
}

// ── Reel ─────────────────────────────────────────────────────────────────────

export const REEL = Object.freeze({ long: 3.7, speed: 3.7 / PER_PHRASE, core: .14, full: 1.42 });   // the strip holds four bars
/** The roll at spectrum `now` of a mix that ends at `end`: every bar adds the same
 * area, so the roll grows evenly whatever the length of the mix. */
export function rollAt(now, end) {
  const { long, speed, core, full } = REEL, wound = Math.max(0, now - long / speed), area = (full ** 2 - core ** 2) / end, radius = Math.sqrt(core ** 2 + area * wound);
  return { radius, turn: 2 * speed / area * (radius - core), share: clamp(wound / end) };
}

// ── Strata ───────────────────────────────────────────────────────────────────

export const LAYER = Object.freeze({ across: 48, along: 96, thick: .034, relief: .115, keep: .72 });
/** What a level comes to as the height of a settled layer. */
const raised = level => clamp(level * 1.6 - .1) ** 1.6;
/** The surfaces between the layers, from the ground up. Every layer lies on the
 * one below and fills its hollows a little. Many tracks make thinner layers. */
export function layersOf(spectra) {
  const { across, along, thick, relief, keep } = LAYER, size = across * along, { parts } = spectra, scale = clamp(20 / parts.length, .2, 1.8);
  const tops = new Float32Array(size * (parts.length + 1)), means = new Float32Array(parts.length + 1);
  const meanOf = layer => { let sum = 0; for (let i = layer * size; i < (layer + 1) * size; i++) sum += tops[i]; return sum / size; };
  parts.forEach((part, layer) => {
    const mean = means[layer] = meanOf(layer);
    for (let z = 0; z < along; z++) for (let x = 0; x < across; x++) {
      let level = 0;
      for (let j = -2; j <= 2; j++) level += barLevel(spectra, clamp(mixOf(part.g0, part.g1, z / (along - 1)) + j * PER_BAR / 2, part.g0, part.g1), x / (across - 1)) / 5;
      const i = z * across + x;
      tops[(layer + 1) * size + i] = mean + keep * (tops[layer * size + i] - mean) + scale * (thick + relief * raised(level));
    }
  });
  means[parts.length] = meanOf(parts.length);
  return { tops, means, scale, layers: parts.length + 1, topAt: (layer, z, x) => tops[(layer * along + z) * across + x] };
}

/** Moves labels that want to stand at `wanted` (from the top down) as little as
 * possible, so that each keeps its `gaps[i]` from the one above it and all stay
 * between `top` and `bottom`. One that is only just appearing has little weight,
 * so it doesn't push the others away at once. */
export function spread(wanted, gaps, top, bottom, weights = wanted.map(() => 1)) {
  const offsets = [], groups = [];
  let offset = 0;
  wanted.forEach((y, i) => {
    offset += i ? gaps[i] : 0;
    offsets.push(offset);
    // Labels that would touch form a group, which stands around its average.
    const weight = Math.max(1e-6, weights[i]);
    let group = { sum: (y - offset) * weight, weight, count: 1 };
    while (groups.length && groups.at(-1).sum / groups.at(-1).weight > group.sum / group.weight) { const above = groups.pop(); group = { sum: above.sum + group.sum, weight: above.weight + group.weight, count: above.count + group.count }; }
    groups.push(group);
  });
  const lowest = bottom - offset, out = [];
  for (const { sum, weight, count } of groups) for (let i = 0; i < count; i++) out.push(Math.max(top, Math.min(lowest, sum / weight)) + offsets[out.length]);
  return out;
}

// ── Bloom ────────────────────────────────────────────────────────────────────

/** How long each petal is, by its place in the flower and its track's length, and
 * how wide petals are: a few tracks make broad ones. */
export function petalsOf(parts, duration) {
  const usual = duration / parts.length, last = Math.max(1, parts.length - 1);
  return {
    sizes: Float32Array.from(parts, (part, i) => mixOf(.62, 1.62, (i / last) ** .85) * (.88 + .24 * clamp((part.end - part.start) / usual - .5))),
    broad: clamp(Math.sqrt(20 / parts.length), .8, 1.5),
  };
}

// ── Archipelago ──────────────────────────────────────────────────────────────

const ACROSS = 3.35, DOWN = 3.1, STRAIT = .3;   // between islands from middle to middle, and the least water
const scatter = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
/** Where the islands lie, `[x, z, radius]`, in rows that run to and fro, and how
 * far away the camera has to be to see them all. */
export function chartOf(parts, duration) {
  const columns = Math.max(2, Math.round(Math.sqrt(parts.length * 1.25))), rows = Math.ceil(parts.length / columns), usual = duration / parts.length;
  const islands = parts.map((part, i) => {
    const row = Math.floor(i / columns), along = i % columns, column = (row % 2 ? columns - 1 - along : along) - (columns - 1) / 2;
    return [column * ACROSS + (scatter(i + 3) - .5) * 1.5 + (row % 2 ? .75 : -.75), (row - rows + 1) * DOWN + (scatter(i + 47) - .5) * 1.7, .92 + .42 * clamp((part.end - part.start) / usual - .6)];
  });
  // Islands that would touch drift apart.
  for (let round = 0; round < 40; round++) for (let i = 1; i < islands.length; i++) for (let j = 0; j < i; j++) {
    const a = islands[i], b = islands[j], x = a[0] - b[0], z = a[1] - b[1], apart = Math.max(1e-3, Math.hypot(x, z)), push = (a[2] + b[2] + STRAIT - apart) / 2;
    if (push > 0) { a[0] += x / apart * push; a[1] += z / apart * push; b[0] -= x / apart * push; b[1] -= z / apart * push; }
  }
  return { islands, columns, rows, middle: -(rows - 1) * DOWN / 2, far: 23 * Math.max(.5, columns / 5, rows / 4) };
}

// ── Galaxy ───────────────────────────────────────────────────────────────────

const STARS = 300000, EVERY = 4;          // stars in a whole mix, and spectra between two looks for them
/** One star for every note: the loudest peaks of the spectrum, four times a beat.
 * Four numbers each: when it sounds, its pitch from 0 to 1, how loud, and a number
 * of its own. `starts[n]` is the first star after n bars. */
export function starsOf({ levels, count, end }) {
  const spectra = levels[Math.log2(EVERY)], steps = Math.min(count / EVERY, Math.ceil(end / EVERY)), most = clamp(Math.ceil(STARS / steps), 4, 14), random = randomFrom(7);
  const stars = [], starts = new Uint32Array(count / PER_BAR + 1), perBar = PER_BAR / EVERY;
  for (let step = 0; step < steps; step++) {
    if (step % perBar === 0) starts[step / perBar] = stars.length / 4;
    const row = step * ROWS, peaks = [];
    for (let band = 1; band < ROWS - 1; band++) {
      const level = spectra[row + band];
      if (level > 96 && level >= spectra[row + band - 1] && level > spectra[row + band + 1]) peaks.push([level, band]);
    }
    peaks.sort((a, b) => b[0] - a[0]);
    for (const [level, band] of peaks.slice(0, most)) {
      const own = stars.length / 4;
      stars.push(step * EVERY + 2 + random() * 3, (band + random()) / ROWS, level / 255, own % 9973 + random() * .9);
    }
  }
  starts.fill(stars.length / 4, Math.ceil(steps / perBar));
  return { stars: Float32Array.from(stars), starts, count: stars.length / 4 };
}
