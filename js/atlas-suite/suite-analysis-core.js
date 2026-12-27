// Whole-track analysis shared by the Logic, Star, Orbit, Density, Zoom and
// Exchange variations of Atlas and all of Atlas Mix. Everything they draw is
// derived from the decoded samples here or, for per-frame detail, read from the
// samples at draw time.
// Workers measure parts of the track at once (see parallel-analysis.js) and one
// of them joins the results. Pure: no DOM, no worker globals, so Node can test it.
import { fftOf, bandSections, clamp, toDb } from './suite-dsp.js';
import { cutPart, partRange } from '../parallel-analysis.js';
import { measureOverviewPart, joinOverviewParts } from '../pulse/pulse-analysis-core.js';

export const SUITE_FPS = 50;              // precomputed spectral frames per second
export const SUITE_FFT_SIZE = 4096;
export const GRID_ROWS = 240;             // 1/24-octave rows, 20 Hz to 19.4 kHz
export const ROWS_PER_OCTAVE = 24;
export const GRID_LOW_HZ = 20;
export const GRID_FLOOR_DB = -100;
export const ENVELOPE_RATE = 500;         // nominal logic-analyzer envelope rate
export const HISTOGRAM_BINS = 131;
export const SUITE_BANDS = Object.freeze([{ low: 40, high: 120 }, { low: 180, high: 1200 }, { low: 6000, high: 14000 }]);
export const LEVEL_RATE = 125;            // nominal rate of the low / mid / high pulse levels
const LEVEL_RELEASE = [.03, .014, .014];  // seconds
const LOGIC_LABELS = ['40–80 Hz', '80–160 Hz', '160–320 Hz', '320–640 Hz', '0.64–1.3 kHz', '1.3–2.6 kHz', '2.6–5.1 kHz', '5.1–10 kHz'];
export const LOGIC_BANDS = Object.freeze(LOGIC_LABELS.map((label, index) => Object.freeze({ low: 40 * 2 ** index, high: 80 * 2 ** index, label })));
// Window length, upsampling and trail are chosen so each orbit shows a few turns.
export const ORBIT_BANDS = Object.freeze([
  Object.freeze({ name: 'LOW', label: '40–120 Hz', low: 40, high: 120, size: 8192, up: 1, trail: .045 }),
  Object.freeze({ name: 'MID', label: '180–1200 Hz', low: 180, high: 1200, size: 4096, up: 2, trail: .012 }),
  Object.freeze({ name: 'HIGH', label: '6–14 kHz', low: 6000, high: 14000, size: 2048, up: 8, trail: .0016 }),
]);

export const rowHz = row => GRID_LOW_HZ * 2 ** (row / ROWS_PER_OCTAVE);
export const hzRow = hz => Math.log2(hz / GRID_LOW_HZ) * ROWS_PER_OCTAVE;
export const byteToDb = value => value / 255 * -GRID_FLOOR_DB + GRID_FLOOR_DB;

const mappers = new Map();
/** Maps an FFT power spectrum onto the 1/24-octave rows, in dBFS (sine peak). */
export function rowMapper(size, sampleRate) {
  const key = `${size}:${sampleRate}`;
  if (mappers.has(key)) return mappers.get(key);
  const half = size / 2, binHz = sampleRate / size;
  const from = new Int32Array(GRID_ROWS), to = new Int32Array(GRID_ROWS), fraction = new Float32Array(GRID_ROWS);
  for (let row = 0; row < GRID_ROWS; row++) {
    const centre = rowHz(row);
    const a = Math.ceil(centre * 2 ** (-1 / 48) / binHz), b = Math.floor(centre * 2 ** (1 / 48) / binHz);
    if (centre >= sampleRate / 2) { from[row] = -1; continue; }
    if (b > a) { from[row] = a; to[row] = Math.min(b, half); fraction[row] = -1; }
    else { from[row] = Math.floor(centre / binHz); to[row] = Math.min(from[row] + 1, half); fraction[row] = centre / binHz - from[row]; }
  }
  const offset = 20 * Math.log10(4 / size);
  const mapper = (power, out) => {
    for (let row = 0; row < GRID_ROWS; row++) {
      if (from[row] < 0) { out[row] = GRID_FLOOR_DB; continue; }
      let value;
      if (fraction[row] < 0) {
        value = 0;
        for (let bin = from[row]; bin <= to[row]; bin++) if (power[bin] > value) value = power[bin];
      } else value = power[from[row]] + (power[to[row]] - power[from[row]]) * fraction[row];
      out[row] = Math.max(GRID_FLOOR_DB, 10 * Math.log10(value + 1e-30) + offset);
    }
    return out;
  };
  mappers.set(key, mapper);
  return mapper;
}

const settle = value => value < 1e-25 && value > -1e-25 ? 0 : value;

/** One band's peak envelope (4th-order Butterworth edges), decimated by `step`.
 * Fed in blocks; state is kept between them. `length` samples are expected. By default the release spans about
 * three half-cycles of the lowest frequency, so the envelope bridges individual
 * cycles without smearing separate hits. */
function createBandFollower(low, high, sampleRate, step, length, releaseSeconds = clamp(1.5 / low, .004, .06)) {
  const s = bandSections(low, high, sampleRate);
  const release = Math.exp(-1 / (releaseSeconds * sampleRate));
  const out = new Float32Array(Math.ceil(length / step));
  const state = new Float64Array(8);
  let envelope = 0, held = 0, count = 0, index = 0;
  return {
    out,
    run(mono, from, to) {
      const b00 = s[0].b0, b01 = s[0].b1, b02 = s[0].b2, a01 = s[0].a1, a02 = s[0].a2;
      const b10 = s[1].b0, b11 = s[1].b1, b12 = s[1].b2, a11 = s[1].a1, a12 = s[1].a2;
      const b20 = s[2].b0, b21 = s[2].b1, b22 = s[2].b2, a21 = s[2].a1, a22 = s[2].a2;
      const b30 = s[3].b0, b31 = s[3].b1, b32 = s[3].b2, a31 = s[3].a1, a32 = s[3].a2;
      let p0 = state[0], q0 = state[1], p1 = state[2], q1 = state[3], p2 = state[4], q2 = state[5], p3 = state[6], q3 = state[7];
      let e = envelope, h = held, c = count, k = index;
      for (let i = from; i < to; i++) {
        let x = mono[i], y = b00 * x + p0;
        p0 = b01 * x - a01 * y + q0; q0 = b02 * x - a02 * y; x = y;
        y = b10 * x + p1; p1 = b11 * x - a11 * y + q1; q1 = b12 * x - a12 * y; x = y;
        y = b20 * x + p2; p2 = b21 * x - a21 * y + q2; q2 = b22 * x - a22 * y; x = y;
        y = b30 * x + p3; p3 = b31 * x - a31 * y + q3; q3 = b32 * x - a32 * y;
        const magnitude = y < 0 ? -y : y;
        e = magnitude > e ? magnitude : e * release;
        if (e > h) h = e;
        if (++c === step) { out[k++] = h; h = 0; c = 0; }
      }
      // Silence would otherwise decay into denormals, which are slow to compute.
      state[0] = settle(p0); state[1] = settle(q0); state[2] = settle(p1); state[3] = settle(q1);
      state[4] = settle(p2); state[5] = settle(q2); state[6] = settle(p3); state[7] = settle(q3);
      envelope = settle(e); held = h; count = c; index = k;
    },
    finish() { if (count) out[index] = held; return out; },
  };
}

/** Interleaves band envelopes as bytes, each band scaled so that all but its
 * loudest half per cent of moments fit below 255. */
export function packLevels(envelopes) {
  const bands = envelopes.length, count = envelopes[0].length, levels = new Uint8Array(count * bands);
  envelopes.forEach((envelope, band) => {
    const sorted = Float32Array.from(envelope).sort(), top = sorted[Math.floor((count - 1) * .995)] || sorted[count - 1];
    if (top > 1e-6) for (let i = 0; i < count; i++) levels[i * bands + band] = Math.min(255, Math.round(envelope[i] / top * 255));
  });
  return levels;
}

/** Schmitt trigger against the band's own trailing average: a line goes high
 * when the band jumps 3.5 dB above its last 0.6 s and drops when it falls back.
 * Returns edge times, alternating rising and falling, starting with a rise. */
export function digitise(envelope, rate) {
  let maximum = 0;
  for (let i = 0; i < envelope.length; i++) if (envelope[i] > maximum) maximum = envelope[i];
  const gate = maximum * .03, follow = 1 - Math.exp(-1 / (.6 * rate));
  const raw = [];
  let average = 0, high = false;
  for (let i = 0; i < envelope.length; i++) {
    const value = envelope[i];
    average += (value - average) * follow;
    const next = value < gate ? false : high ? value > average * 1.1 : value > average * 1.5;
    if (next !== high) { raw.push(i / rate); high = next; }
  }
  if (high) raw.push(envelope.length / rate);
  // Debounce: close gaps under 12 ms, then drop pulses under 10 ms.
  const merged = [];
  for (let i = 0; i < raw.length; i += 2) {
    if (merged.length && raw[i] - merged[merged.length - 1] < .012) merged[merged.length - 1] = raw[i + 1];
    else merged.push(raw[i], raw[i + 1]);
  }
  const edges = [];
  for (let i = 0; i < merged.length; i += 2) if (merged[i + 1] - merged[i] >= .01) edges.push(merged[i], merged[i + 1]);
  // Double precision: single would jitter by milliseconds late in a long mix.
  return Float64Array.from(edges);
}

/** Kick triggers: each rise of the lowest band, moved back onto the broadband
 * transient before it. Reads the decoded channels around the rises only. */
export function findTriggers(channels, sampleRate, edges) {
  const left = channels[0], right = channels[1] || left, length = left.length;
  const block = Math.max(8, Math.round(sampleRate * .0015)), triggers = [];
  const energy = new Float64Array(Math.ceil(sampleRate * .066) + block * 10);      // running sum of squares
  for (let k = 0; k < edges.length; k += 2) {
    const rise = edges[k];
    const first = Math.max(block * 6, Math.round((rise - .06) * sampleRate));
    const last = Math.min(length - block * 4, Math.round((rise + .005) * sampleRate));
    const origin = first - block * 5;
    for (let i = 0, end = last + block * 3 - origin; i < end; i++) {
      const sample = (left[origin + i] + right[origin + i]) * .5;
      energy[i + 1] = energy[i] + sample * sample;
    }
    let time = rise, bestScore = 0;
    for (let at = first; at < last; at += block >> 1) {
      const i = at - origin, before = 1e-9 + energy[i] - energy[i - block * 5], after = energy[i + block * 3] - energy[i];
      const score = after / 3 / (before / 5) * Math.sqrt(after);
      if (score > bestScore) { bestScore = score; time = at / sampleRate; }
    }
    if (!triggers.length || time - triggers[triggers.length - 1] > .12) triggers.push(time);
  }
  return Float64Array.from(triggers);
}

/** One entry per cycle of the 35–120 Hz band: its end time, frequency and peak.
 * Sample 0 of `mono` is sample `start` of the track; cycles that end before
 * sample `first` of the track belong to the part before this one. */
function createCycleTracker(sampleRate, start, first) {
  const s = bandSections(35, 120, sampleRate);
  const state = new Float64Array(8);
  const time = [], frequency = [], amplitude = [];
  let previous = 0, lastCrossing = -1, peak = 0;
  return {
    run(mono, from, to) {
      for (let i = from; i < to; i++) {
        let x = mono[i];
        for (let k = 0; k < 4; k++) {
          const c = s[k], y = c.b0 * x + state[k * 2];
          state[k * 2] = c.b1 * x - c.a1 * y + state[k * 2 + 1];
          state[k * 2 + 1] = c.b2 * x - c.a2 * y;
          x = y;
        }
        const magnitude = x < 0 ? -x : x;
        if (magnitude > peak) peak = magnitude;
        if (previous <= 0 && x > 0) {
          const crossing = start + i - 1 + previous / (previous - x);
          if (lastCrossing >= 0 && start + i >= first) {
            const hz = sampleRate / (crossing - lastCrossing);
            if (hz >= 25 && hz <= 220) { time.push(crossing / sampleRate); frequency.push(hz); amplitude.push(peak); }
          }
          lastCrossing = crossing; peak = 0;
        }
        previous = x;
      }
      for (let k = 0; k < 8; k++) state[k] = settle(state[k]);
      previous = settle(previous);
    },
    finish: () => ({ time: Float64Array.from(time), frequency: Float32Array.from(frequency), amplitude: Float32Array.from(amplitude) }),
  };
}

const LANDMARK_FRAMES = 5, LANDMARK_ROWS = 9;
const PER_DB = 255 / -GRID_FLOOR_DB;
const loudestOf = grid => { let loudest = 0; for (let i = 0; i < grid.length; i++) if (grid[i] > loudest) loudest = grid[i]; return loudest; };
/** Quietest level a landmark may have on each row. The spectrum falls about 3 dB
 * per octave, so the floor follows it. */
const landmarkFloor = loudest => Float32Array.from({ length: GRID_ROWS }, (_, row) => loudest - 50 * PER_DB - 3 * Math.log2(rowHz(row) / 1000) * PER_DB);

/** Local maxima of the grid that stand clear of their surroundings, for frames
 * `from`–`to` of the track. `grid` starts at frame `offset` and must reach
 * LANDMARK_FRAMES past both ends, or to the ends of the track. Only eleven frames
 * of working state are held, whatever the length. */
function searchLandmarks(grid, offset, from, to, frames, loudest) {
  const SPAN = LANDMARK_FRAMES * 2 + 1, RF = LANDMARK_ROWS;
  const firstRow = Math.ceil(hzRow(45)), lastRow = Math.floor(hzRow(15000)), floor = landmarkFloor(loudest);
  // Ties between equal bytes are broken by a hash of the cell's place in the track.
  const base = offset * GRID_ROWS, rankOf = i => grid[i] << 8 | (Math.imul(base + i, 2654435761) >>> 24);
  const ranked = new Uint16Array(GRID_ROWS), acrossRows = new Uint16Array(SPAN * GRID_ROWS);
  const prepare = f => {
    const begin = (f - offset) * GRID_ROWS, slot = (f % SPAN) * GRID_ROWS;
    for (let r = 0; r < GRID_ROWS; r++) ranked[r] = rankOf(begin + r);
    for (let r = 0; r < GRID_ROWS; r++) {
      let best = 0;
      for (let k = Math.max(0, r - RF), end = Math.min(GRID_ROWS - 1, r + RF); k <= end; k++) if (ranked[k] > best) best = ranked[k];
      acrossRows[slot + r] = best;
    }
  };
  const frame = [], row = [], cell = [], value = [];
  let prepared = Math.max(0, Math.max(1, from) - LANDMARK_FRAMES) - 1;
  for (let f = Math.max(1, from); f < Math.min(to, frames - 1); f++) {
    const first = Math.max(0, f - LANDMARK_FRAMES), last = Math.min(frames - 1, f + LANDMARK_FRAMES), begin = (f - offset) * GRID_ROWS;
    while (prepared < last) prepare(++prepared);
    for (let r = firstRow; r <= lastRow; r++) {
      const i = begin + r, centre = grid[i];
      if (centre < floor[r]) continue;
      let best = 0;
      for (let k = first; k <= last; k++) { const rank = acrossRows[(k % SPAN) * GRID_ROWS + r]; if (rank > best) best = rank; }
      if (rankOf(i) !== best) continue;
      let around = 0, count = 0;
      for (let k = Math.max(0, r - 16), end = Math.min(GRID_ROWS - 1, r + 16); k <= end; k++) {
        if (Math.abs(k - r) < 3) continue;
        around += grid[begin + k]; count++;
      }
      if (centre - around / count < 7 * PER_DB) continue;
      // Parabolic refinement puts the star between rows.
      const below = grid[i - 1], above = grid[i + 1], denominator = below - 2 * centre + above;
      frame.push(f); cell.push(r); value.push(centre);
      row.push(r + (denominator < 0 ? clamp(.5 * (below - above) / denominator, -.5, .5) : 0));
    }
  }
  return { frame: Uint32Array.from(frame), row: Float32Array.from(row), cell: Uint8Array.from(cell), value: Uint8Array.from(value) };
}

/** Landmarks of the whole track from those of its parts, in track order, plus
 * links to the nearest later landmarks. A part only knew its own loudest cell,
 * so what is too quiet for the whole track is dropped here. */
function joinLandmarks(found, loudest) {
  const floor = landmarkFloor(loudest), frame = [], row = [], level = [];
  for (const part of found) for (let i = 0; i < part.frame.length; i++) {
    if (part.value[i] < floor[part.cell[i]]) continue;
    frame.push(part.frame[i]); row.push(part.row[i]); level.push(byteToDb(part.value[i]));
  }
  const links = [];
  for (let i = 0; i < frame.length; i++) {
    let a = -1, b = -1, da = Infinity, db = Infinity;
    for (let j = i + 1; j < frame.length && frame[j] - frame[i] <= SUITE_FPS; j++) {
      const dt = frame[j] - frame[i], dr = Math.abs(row[j] - row[i]);
      if (dt < 3 || dr > 30) continue;
      const distance = (dt / SUITE_FPS) ** 2 + (dr / 30) ** 2;
      if (distance < da) { b = a; db = da; a = j; da = distance; } else if (distance < db) { b = j; db = distance; }
    }
    if (a >= 0) links.push(i, a);
    if (b >= 0 && db < .35) links.push(i, b);
  }
  return { count: frame.length, frame: Uint32Array.from(frame), row: Float32Array.from(row), level: Float32Array.from(level), links: Uint32Array.from(links) };
}

/** Spectral landmarks of a whole grid. */
export function findLandmarks(grid, frames) {
  const loudest = loudestOf(grid);
  return joinLandmarks([searchLandmarks(grid, 0, 0, frames, frames, loudest)], loudest);
}

const scratch = new Map();
function scratchOf(size, slot) {
  const key = `${slot}:${size}`;
  let buffers = scratch.get(key);
  if (!buffers) scratch.set(key, buffers = { re: new Float64Array(size), im: new Float64Array(size) });
  return buffers;
}

/** Analytic signal of one band around `time`: x = in-phase, y = quadrature, the
 * newest sample last. `left` and `right` are averaged; pass the same array
 * twice for a mono source. */
export function orbitAt(left, right, sampleRate, time, band) {
  const { size, up } = band, half = size / 2, length = left.length;
  const start = Math.round(time * sampleRate) - half, taper = Math.round(size * .2);
  const { re, im } = scratchOf(size, 'window');
  im.fill(0);
  for (let i = 0; i < size; i++) {
    const sample = start + i;
    if (sample < 0 || sample >= length) { re[i] = 0; continue; }
    const edge = Math.min(i, size - 1 - i);
    re[i] = (left[sample] + right[sample]) * .5 * (edge < taper ? .5 - .5 * Math.cos(Math.PI * edge / taper) : 1);
  }
  fftOf(size).forward(re, im);
  // Keep the band's positive frequencies only, then transform back at `up`
  // times the sample rate (inverse = conjugate, forward, conjugate).
  const wide = size * up, { re: R, im: I } = scratchOf(wide, 'band');
  R.fill(0); I.fill(0);
  const a = Math.max(1, Math.ceil(band.low * size / sampleRate)), b = Math.min(half - 1, Math.floor(band.high * size / sampleRate));
  for (let bin = a; bin <= b; bin++) { R[bin] = 2 * re[bin]; I[bin] = -2 * im[bin]; }
  fftOf(wide).forward(R, I);
  const centre = half * up, count = Math.min(centre, Math.round(band.trail * sampleRate) * up) + 1;
  const x = new Float32Array(count), y = new Float32Array(count);
  let largest = 0;
  for (let i = 0; i < count; i++) {
    const n = centre - (count - 1) + i;
    x[i] = R[n] / size; y[i] = -I[n] / size;
    const radius = Math.hypot(x[i], y[i]);
    if (radius > largest) largest = radius;
  }
  // Rotation rate over the newest quarter of the trail.
  let sumRe = 0, sumIm = 0;
  for (let i = Math.max(1, Math.floor(count * .75)); i < count; i++) {
    sumRe += x[i] * x[i - 1] + y[i] * y[i - 1];
    sumIm += y[i] * x[i - 1] - x[i] * y[i - 1];
  }
  return {
    x, y, count, largest,
    hz: Math.atan2(sumIm, sumRe) * sampleRate * up / (2 * Math.PI),
    level: Math.hypot(x[count - 1], y[count - 1]),
  };
}

function validate(channels, sampleRate) {
  if (!Array.isArray(channels) || !channels.length || !Number.isFinite(sampleRate) || !(sampleRate > 0)
    || !channels[0]?.length || !channels.every(channel => channel instanceof Float32Array && channel.length === channels[0].length)) {
    throw new Error('Decoded channels of equal length and a finite positive sample rate are required');
  }
}

const SETTLE_SECONDS = 1;                 // of audio the band filters run through before a part's results count
const HISTOGRAM_EVERY = 16;               // samples
const ORBIT_WINDOWS = 40, ORBIT_WINDOW_SIZE = Math.max(...ORBIT_BANDS.map(band => band.size));
const totalFrames = (length, sampleRate) => Math.floor(length / sampleRate * SUITE_FPS) + 1;
const stepOf = (sampleRate, rate) => Math.max(1, Math.round(sampleRate / rate));

/** What a part of the track needs around it: settled filters and full windows. */
export const suiteMargins = sampleRate => ({
  before: SETTLE_SECONDS * sampleRate + SUITE_FFT_SIZE + stepOf(sampleRate, LEVEL_RATE),
  after: (LANDMARK_FRAMES + 2) * sampleRate / SUITE_FPS + SUITE_FFT_SIZE,
});

/** Spectral grid, levels and landmarks of the frames `from`–`to`. */
function measureSpectra(mono, { start, length, sampleRate }, from, to, frames) {
  // Landmarks look a few frames further, and flux at the frame before.
  const first = Math.max(0, from - LANDMARK_FRAMES), last = Math.min(frames, to + LANDMARK_FRAMES), count = last - first;
  const size = SUITE_FFT_SIZE, half = size / 2, fft = fftOf(size);
  const grid = new Uint8Array(count * GRID_ROWS), rms = new Float32Array(count), flux = new Float32Array(count);
  const bandDb = SUITE_BANDS.map(() => new Float32Array(count));
  const bandBins = SUITE_BANDS.map(band => [Math.max(1, Math.round(band.low * size / sampleRate)), Math.min(half, Math.round(band.high * size / sampleRate))]);
  const re = new Float64Array(size), im = new Float64Array(size), powers = [new Float64Array(half + 1), new Float64Array(half + 1)];
  const rows = new Float32Array(GRID_ROWS), previousRows = new Float32Array(GRID_ROWS).fill(GRID_FLOOR_DB);
  const toRows = rowMapper(size, sampleRate);
  const scaleSquared = (4 / size) ** 2, hop = sampleRate / SUITE_FPS, halfHop = hop >> 1;
  const centreOf = f => Math.round(f * hop) - start, end = length - start;
  const load = (f, target) => {
    const begin = centreOf(f) - half;
    for (let i = 0; i < size; i++) { const sample = begin + i; target[i] = sample >= 0 && sample < end ? mono[sample] * fft.window[i] : 0; }
  };
  for (let f = first; f < last; f++) {
    // Two frames share a transform; symmetry tells their spectra apart.
    if (!((f - first) & 1)) {
      load(f, re);
      if (f + 1 < last) load(f + 1, im); else im.fill(0);
      fft.forward(re, im);
      for (let bin = 0; bin <= half; bin++) {
        const mirror = (size - bin) & (size - 1);
        const ar = re[bin] + re[mirror], ai = im[bin] - im[mirror], br = im[bin] + im[mirror], bi = re[mirror] - re[bin];
        powers[0][bin] = (ar * ar + ai * ai) * .25;
        powers[1][bin] = (br * br + bi * bi) * .25;
      }
    }
    const power = powers[(f - first) & 1], at = f - first;
    toRows(power, rows);
    let onset = 0;
    for (let row = 0; row < GRID_ROWS; row++) {
      grid[at * GRID_ROWS + row] = clamp(Math.round((rows[row] - GRID_FLOOR_DB) * PER_DB), 0, 255);
      const now = Math.max(rows[row], -72), before = Math.max(previousRows[row], -72);
      if (now > before) onset += now - before;
      previousRows[row] = rows[row];
    }
    flux[at] = onset / GRID_ROWS;
    for (let band = 0; band < bandBins.length; band++) {
      let sum = 0;
      for (let bin = bandBins[band][0]; bin <= bandBins[band][1]; bin++) sum += power[bin];
      bandDb[band][at] = 10 * Math.log10(sum * scaleSquared / 3 + 1e-12);
    }
    let square = 0;
    const centre = centreOf(f), begin = Math.max(-start, centre - halfHop), stop = Math.min(end, centre + halfHop);
    for (let i = begin; i < stop; i++) square += mono[i] * mono[i];
    rms[at] = 10 * Math.log10(square / Math.max(1, stop - begin) + 1e-12);
  }
  const own = (array, stride = 1) => array.slice((from - first) * stride, (to - first) * stride), ownGrid = own(grid, GRID_ROWS), loudest = loudestOf(ownGrid);
  return { grid: ownGrid, rms: own(rms), flux: own(flux), bandDb: bandDb.map(values => own(values)), loudest,
    stars: searchLandmarks(grid, first, from, to, frames, loudest) };
}

/** Measures one part of the track. The first of its channels is overwritten with
 * the mono mix of the first two. */
export function measureSuitePart(part) {
  const { channels, start, length, sampleRate } = part;
  const overview = measureOverviewPart(part), mono = channels[0], right = channels[1];
  if (right) for (let i = 0; i < mono.length; i++) mono[i] = (mono[i] + right[i]) * .5;
  const frames = totalFrames(length, sampleRate), [firstFrame, lastFrame] = partRange(part, SUITE_FPS, frames);
  const spectra = measureSpectra(mono, part, firstFrame, lastFrame, frames);

  // Eight octave bands, the three pulse levels and the low band's cycles, each
  // from a little earlier so that its filter has settled.
  const [from, to] = partRange(part, sampleRate, length), settling = Math.ceil(SETTLE_SECONDS * sampleRate), BLOCK = 1 << 16;
  const follow = (band, step, release) => {
    const first = Math.ceil(from / step), last = Math.ceil(to / step), lead = Math.min(first, Math.floor(settling / step));
    const begin = (first - lead) * step - start, end = Math.min(length, last * step) - start;
    const follower = createBandFollower(band.low, Math.min(band.high, sampleRate * .45), sampleRate, step, end - begin, release);
    for (let at = begin; at < end; at += BLOCK) follower.run(mono, at, Math.min(end, at + BLOCK));
    return follower.finish().slice(lead);
  };
  const envelopes = LOGIC_BANDS.map(band => follow(band, stepOf(sampleRate, ENVELOPE_RATE)));
  const pulses = SUITE_BANDS.map((band, index) => follow(band, stepOf(sampleRate, LEVEL_RATE), LEVEL_RELEASE[index]));
  const tracker = createCycleTracker(sampleRate, start, from);
  for (let at = Math.max(0, from - settling); at < to; at += BLOCK) tracker.run(mono, at - start, Math.min(to, at + BLOCK) - start);

  let peak = 1e-6;
  for (let i = from - start; i < to - start; i++) { const value = mono[i]; if (value > peak) peak = value; else if (-value > peak) peak = -value; }
  const firstSample = Math.ceil(from / HISTOGRAM_EVERY) * HISTOGRAM_EVERY - start;
  const samples = Float32Array.from({ length: Math.max(0, Math.ceil((to - start - firstSample) / HISTOGRAM_EVERY)) }, (_, i) => mono[firstSample + i * HISTOGRAM_EVERY]);
  return { ...spectra, envelopes, pulses, cycles: tracker.finish(), peak, samples, overview };
}

/** Evenly spaced pieces of the mono mix that set the scale of each orbit. */
export function orbitWindows(channels, sampleRate) {
  const left = channels[0], right = channels[1] || left, length = left.length, size = ORBIT_WINDOW_SIZE;
  return { orbits: Array.from({ length: ORBIT_WINDOWS }, (_, k) => {
    const begin = Math.round(length / sampleRate * (k + 1) / (ORBIT_WINDOWS + 1) * sampleRate) - size / 2, piece = new Float32Array(size);
    for (let i = Math.max(0, -begin), end = Math.min(size, length - begin); i < end; i++) piece[i] = (left[begin + i] + right[begin + i]) * .5;
    return piece;
  }) };
}

/** Joins the parts, in track order, into the summary the scenes read. Only the
 * triggers are still missing: they need the samples (see findTriggers). Every
 * array is freshly allocated and transferable. */
export function joinSuiteParts(results, { length, sampleRate, channelCount, orbits }) {
  const join = pick => {
    const pieces = results.map(pick), whole = new pieces[0].constructor(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let at = 0;
    for (const piece of pieces) { whole.set(piece, at); at += piece.length; }
    return whole;
  };
  const envelopeRate = sampleRate / stepOf(sampleRate, ENVELOPE_RATE), levelRate = sampleRate / stepOf(sampleRate, LEVEL_RATE);
  const bandDb = SUITE_BANDS.map((_, band) => join(part => part.bandDb[band]));
  const stars = joinLandmarks(results.map(part => part.stars), Math.max(...results.map(part => part.loudest)));
  const edges = LOGIC_BANDS.map((_, band) => digitise(join(part => part.envelopes[band]), envelopeRate));
  const levels = packLevels(SUITE_BANDS.map((_, band) => join(part => part.pulses[band])));
  const cycles = { time: join(part => part.cycles.time), frequency: join(part => part.cycles.frequency), amplitude: join(part => part.cycles.amplitude) };

  // The whole track's sample-value distribution.
  const peak = Math.max(...results.map(part => part.peak));
  const shape = new Float32Array(HISTOGRAM_BINS), middle = (HISTOGRAM_BINS - 1) / 2, binScale = middle / peak;
  let counted = 0;
  for (const { samples } of results) for (let i = 0; i < samples.length; i++) { shape[Math.round(clamp(samples[i] * binScale + middle, 0, HISTOGRAM_BINS - 1))]++; counted++; }
  for (let bin = 0; bin < HISTOGRAM_BINS; bin++) shape[bin] /= Math.max(1, counted);

  // Full-scale radius of each orbit: the level it reaches in the loud parts.
  const orbitDb = Float32Array.from(ORBIT_BANDS, band => {
    const peaks = orbits.map(piece => orbitAt(piece, piece, sampleRate, ORBIT_WINDOW_SIZE / 2 / sampleRate, band).largest).sort((p, q) => p - q);
    return Math.ceil(toDb(peaks[Math.floor(peaks.length * .9)] || 1e-3) / 3) * 3;
  });
  // Low-band level the pitch track treats as "loud".
  const sorted = Float32Array.from(bandDb[0]).sort(), bassDb = sorted[Math.floor(sorted.length * .95)];
  return {
    sampleRate, length, duration: length / sampleRate, frames: totalFrames(length, sampleRate), frameRate: SUITE_FPS, peak,
    grid: join(part => part.grid), rms: join(part => part.rms), flux: join(part => part.flux),
    bandDb, stars, edges, cycles, shape, orbitDb, bassDb, levels, levelRate,
    ...joinOverviewParts(results.map(part => part.overview), length, channelCount),
  };
}

/** The whole analysis in one go, for tests and scripts. The channels are not
 * changed; `parts` defaults to one that covers the track. */
export function analyseSuite(channels, sampleRate, { parts = [{ from: 0, to: Infinity }] } = {}) {
  validate(channels, sampleRate);
  const margins = suiteMargins(sampleRate), results = parts.map(part => measureSuitePart(cutPart(channels, sampleRate, part, margins)));
  const summary = joinSuiteParts(results, { length: channels[0].length, sampleRate, channelCount: channels.length, ...orbitWindows(channels, sampleRate) });
  return { ...summary, triggers: findTriggers(channels, sampleRate, summary.edges[0]) };
}
