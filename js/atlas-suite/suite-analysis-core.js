// Whole-track analysis shared by the Logic, Star, Orbit, Density, Zoom and
// Exchange variations of Atlas. Everything they draw is derived from the decoded
// samples here or, for per-frame detail, read from the samples at draw time.
// Pure: no DOM, no worker globals, so Node can test it.
import { fftOf, bandSections, clamp, toDb } from './suite-dsp.js';

export const SUITE_FPS = 50;              // precomputed spectral frames per second
export const SUITE_FFT_SIZE = 4096;
export const GRID_ROWS = 240;             // 1/24-octave rows, 20 Hz to 19.4 kHz
export const ROWS_PER_OCTAVE = 24;
export const GRID_LOW_HZ = 20;
export const GRID_FLOOR_DB = -100;
export const ENVELOPE_RATE = 500;         // nominal logic-analyzer envelope rate
export const HISTOGRAM_BINS = 131;
export const SUITE_BANDS = Object.freeze([{ low: 40, high: 120 }, { low: 180, high: 1200 }, { low: 6000, high: 14000 }]);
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
 * Fed in blocks; state is kept between them. */
function createBandFollower(low, high, sampleRate, step, length) {
  const s = bandSections(low, high, sampleRate);
  // Release spans about three half-cycles of the lowest frequency, so the
  // envelope bridges individual cycles without smearing separate hits.
  const release = Math.exp(-1 / (clamp(1.5 / low, .004, .06) * sampleRate));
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

/** Moves a band-envelope trigger back onto the broadband transient before it. */
function refineTrigger(mono, sampleRate, time) {
  const block = Math.max(8, Math.round(sampleRate * .0015));
  const first = Math.max(block * 6, Math.round((time - .06) * sampleRate));
  const last = Math.min(mono.length - block * 4, Math.round((time + .005) * sampleRate));
  let best = time, bestScore = 0;
  for (let start = first; start < last; start += block >> 1) {
    let before = 1e-9, after = 0;
    for (let i = start - block * 5; i < start; i++) before += mono[i] * mono[i];
    for (let i = start; i < start + block * 3; i++) after += mono[i] * mono[i];
    const score = after / 3 / (before / 5) * Math.sqrt(after);
    if (score > bestScore) { bestScore = score; best = start / sampleRate; }
  }
  return best;
}

/** One entry per cycle of the 35–120 Hz band: its end time, frequency and peak. */
function createCycleTracker(sampleRate) {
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
          const crossing = i - 1 + previous / (previous - x);
          if (lastCrossing >= 0) {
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

/** Spectral landmarks: local maxima of the time–frequency grid that stand
 * clear of their surroundings, plus links to the nearest later landmarks.
 * Only eleven frames of working state are held, whatever the track length. */
export function findLandmarks(grid, frames) {
  const RT = 5, RF = 9, SPAN = RT * 2 + 1;
  let loudest = 0;
  for (let i = 0, total = frames * GRID_ROWS; i < total; i++) if (grid[i] > loudest) loudest = grid[i];
  const perDb = 255 / -GRID_FLOOR_DB;
  const firstRow = Math.ceil(hzRow(45)), lastRow = Math.floor(hzRow(15000));
  // The spectrum falls about 3 dB per octave, so the floor follows it.
  const floor = new Float32Array(GRID_ROWS);
  for (let row = 0; row < GRID_ROWS; row++) floor[row] = loudest - 50 * perDb - 3 * Math.log2(rowHz(row) / 1000) * perDb;
  // Ties between equal bytes are broken by a hash of the cell index.
  const rankOf = i => grid[i] << 8 | (Math.imul(i, 2654435761) >>> 24);
  const ranked = new Uint16Array(GRID_ROWS), acrossRows = new Uint16Array(SPAN * GRID_ROWS);
  let prepared = -1;
  const prepare = f => {
    const base = f * GRID_ROWS, slot = (f % SPAN) * GRID_ROWS;
    for (let r = 0; r < GRID_ROWS; r++) ranked[r] = rankOf(base + r);
    for (let r = 0; r < GRID_ROWS; r++) {
      let best = 0;
      for (let k = Math.max(0, r - RF), end = Math.min(GRID_ROWS - 1, r + RF); k <= end; k++) if (ranked[k] > best) best = ranked[k];
      acrossRows[slot + r] = best;
    }
  };
  const frame = [], row = [], level = [];
  for (let f = 1; f < frames - 1; f++) {
    const first = Math.max(0, f - RT), last = Math.min(frames - 1, f + RT);
    while (prepared < last) prepare(++prepared);
    for (let r = firstRow; r <= lastRow; r++) {
      const i = f * GRID_ROWS + r, centre = grid[i];
      if (centre < floor[r]) continue;
      let best = 0;
      for (let k = first; k <= last; k++) { const value = acrossRows[(k % SPAN) * GRID_ROWS + r]; if (value > best) best = value; }
      if (rankOf(i) !== best) continue;
      let around = 0, count = 0;
      for (let k = Math.max(0, r - 16), end = Math.min(GRID_ROWS - 1, r + 16); k <= end; k++) {
        if (Math.abs(k - r) < 3) continue;
        around += grid[f * GRID_ROWS + k]; count++;
      }
      if (centre - around / count < 7 * perDb) continue;
      // Parabolic refinement puts the star between rows.
      const below = grid[i - 1], above = grid[i + 1], denominator = below - 2 * centre + above;
      frame.push(f); level.push(byteToDb(centre));
      row.push(r + (denominator < 0 ? clamp(.5 * (below - above) / denominator, -.5, .5) : 0));
    }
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

/** Runs the whole analysis as a generator that yields its progress (0–1), so a
 * worker can report it and answer messages in between. The first two channels
 * are mixed to mono in place: `channels[0]` is overwritten. The final value is
 * the summary; every array in it is freshly allocated and transferable. */
export function* buildSuiteFeatures(channels, sampleRate) {
  validate(channels, sampleRate);
  const mono = channels[0], right = channels[1] || null, length = mono.length, duration = length / sampleRate;
  const BLOCK = 1 << 18;
  let peak = 1e-6;
  for (let from = 0; from < length; from += BLOCK) {
    const to = Math.min(length, from + BLOCK);
    for (let i = from; i < to; i++) {
      const sample = right ? (mono[i] = (mono[i] + right[i]) * .5) : mono[i];
      if (sample > peak) peak = sample; else if (-sample > peak) peak = -sample;
    }
    yield .03 * to / length;
  }

  // Spectral grid, centred frames.
  const size = SUITE_FFT_SIZE, half = size / 2, fft = fftOf(size);
  const frames = Math.floor(duration * SUITE_FPS) + 1;
  const grid = new Uint8Array(frames * GRID_ROWS);
  const rms = new Float32Array(frames), flux = new Float32Array(frames);
  const bandDb = SUITE_BANDS.map(() => new Float32Array(frames));
  const bandBins = SUITE_BANDS.map(band => [Math.max(1, Math.round(band.low * size / sampleRate)), Math.min(half, Math.round(band.high * size / sampleRate))]);
  const re = new Float64Array(size), im = new Float64Array(size), power = new Float64Array(half + 1);
  const rows = new Float32Array(GRID_ROWS), previousRows = new Float32Array(GRID_ROWS).fill(GRID_FLOOR_DB);
  const toRows = rowMapper(size, sampleRate);
  const scaleSquared = (4 / size) ** 2, hop = sampleRate / SUITE_FPS, halfHop = hop >> 1;
  for (let f = 0; f < frames; f++) {
    const centre = Math.round(f * hop), start = centre - half;
    for (let i = 0; i < size; i++) {
      const sample = start + i;
      re[i] = sample >= 0 && sample < length ? mono[sample] * fft.window[i] : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    for (let bin = 0; bin <= half; bin++) power[bin] = re[bin] * re[bin] + im[bin] * im[bin];
    toRows(power, rows);
    let onset = 0;
    for (let row = 0; row < GRID_ROWS; row++) {
      grid[f * GRID_ROWS + row] = clamp(Math.round((rows[row] - GRID_FLOOR_DB) * 255 / -GRID_FLOOR_DB), 0, 255);
      const now = Math.max(rows[row], -72), before = Math.max(previousRows[row], -72);
      if (now > before) onset += now - before;
      previousRows[row] = rows[row];
    }
    flux[f] = onset / GRID_ROWS;
    for (let band = 0; band < bandBins.length; band++) {
      let sum = 0;
      for (let bin = bandBins[band][0]; bin <= bandBins[band][1]; bin++) sum += power[bin];
      bandDb[band][f] = 10 * Math.log10(sum * scaleSquared / 3 + 1e-12);
    }
    let square = 0;
    const from = Math.max(0, centre - halfHop), to = Math.min(length, centre + halfHop);
    for (let i = from; i < to; i++) square += mono[i] * mono[i];
    rms[f] = 10 * Math.log10(square / Math.max(1, to - from) + 1e-12);
    if (f % 200 === 199) yield .03 + .45 * f / frames;
  }

  yield .48;
  const stars = findLandmarks(grid, frames);
  yield .56;

  // Eight octave bands and the low band's cycles in one pass over the samples,
  // plus the whole track's sample-value distribution.
  const step = Math.max(1, Math.round(sampleRate / ENVELOPE_RATE)), envelopeRate = sampleRate / step;
  const followers = LOGIC_BANDS.map(band => createBandFollower(band.low, Math.min(band.high, sampleRate * .45), sampleRate, step, length));
  const tracker = createCycleTracker(sampleRate);
  const shape = new Float32Array(HISTOGRAM_BINS), middle = (HISTOGRAM_BINS - 1) / 2, binScale = middle / peak;
  let counted = 0;
  const CHUNK = 1 << 16;
  for (let from = 0; from < length; from += CHUNK) {
    const to = Math.min(length, from + CHUNK);
    for (const follower of followers) follower.run(mono, from, to);
    tracker.run(mono, from, to);
    for (let i = from; i < to; i += 16) { shape[Math.round(clamp(mono[i] * binScale + middle, 0, HISTOGRAM_BINS - 1))]++; counted++; }
    yield .56 + .37 * to / length;
  }
  for (let bin = 0; bin < HISTOGRAM_BINS; bin++) shape[bin] /= Math.max(1, counted);
  const edges = followers.map(follower => digitise(follower.finish(), envelopeRate));
  const triggers = [];
  for (let i = 0; i < edges[0].length; i += 2) {
    const time = refineTrigger(mono, sampleRate, edges[0][i]);
    if (!triggers.length || time - triggers[triggers.length - 1] > .12) triggers.push(time);
  }
  const cycles = tracker.finish();
  yield .95;

  // Full-scale radius of each orbit: the level it reaches in the loud parts.
  const orbitDb = new Float32Array(ORBIT_BANDS.length);
  ORBIT_BANDS.forEach((band, index) => {
    const peaks = [];
    for (let i = 1; i <= 40; i++) peaks.push(orbitAt(mono, mono, sampleRate, duration * i / 41, band).largest);
    peaks.sort((p, q) => p - q);
    orbitDb[index] = Math.ceil(toDb(peaks[Math.floor(peaks.length * .9)] || 1e-3) / 3) * 3;
  });
  // Low-band level the pitch track treats as "loud".
  const sorted = Float32Array.from(bandDb[0]).sort();
  const bassDb = sorted[Math.floor(sorted.length * .95)];
  yield 1;

  return {
    sampleRate, length, duration, frames, frameRate: SUITE_FPS, peak,
    grid, rms, flux, bandDb, stars, edges, triggers: Float64Array.from(triggers), cycles, shape, orbitDb, bassDb,
  };
}

/** Every buffer of a summary, for transferring it out of a worker. */
export function suiteTransferables(summary) {
  return [summary.grid, summary.rms, summary.flux, ...summary.bandDb, summary.stars.frame, summary.stars.row, summary.stars.level,
    summary.stars.links, ...summary.edges, summary.triggers, summary.cycles.time, summary.cycles.frequency, summary.cycles.amplitude,
    summary.shape, summary.orbitDb].map(array => array.buffer);
}

/** Synchronous form, for tests and scripts. Overwrites `channels[0]`. */
export function analyseSuite(channels, sampleRate) {
  const builder = buildSuiteFeatures(channels, sampleRate);
  let result = builder.next();
  while (!result.done) result = builder.next();
  return result.value;
}
