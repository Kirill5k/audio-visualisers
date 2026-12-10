// Signal-processing toolkit shared by the Atlas suite analysis (worker) and its
// on-demand measurements (main thread): pure functions and typed arrays only.

export const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
export const toDb = amplitude => 20 * Math.log10(Math.max(amplitude, 1e-10));

/** In-place radix-2 FFT with tables shared between calls of the same size. */
export function createFFT(size) {
  if (!Number.isInteger(size) || size < 2 || (size & (size - 1))) throw new Error('FFT size must be a power of two');
  const levels = Math.log2(size);
  const reverse = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let bit = 0; bit < levels; bit++) r |= ((i >> bit) & 1) << (levels - 1 - bit);
    reverse[i] = r;
  }
  const cos = new Float64Array(size / 2), sin = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos(2 * Math.PI * i / size);
    sin[i] = Math.sin(2 * Math.PI * i / size);
  }
  // Hann window. With `magnitudeScale` a full-scale sine reads 1.0 at its peak bin.
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = .5 - .5 * Math.cos(2 * Math.PI * i / size);
  return {
    size, window, magnitudeScale: 4 / size,
    forward(re, im) {
      for (let i = 0; i < size; i++) {
        const j = reverse[i];
        if (j > i) {
          const r = re[i]; re[i] = re[j]; re[j] = r;
          const m = im[i]; im[i] = im[j]; im[j] = m;
        }
      }
      for (let span = 2; span <= size; span <<= 1) {
        const half = span >> 1, step = size / span;
        for (let start = 0; start < size; start += span) {
          for (let j = 0, k = 0; j < half; j++, k += step) {
            const a = start + j, b = a + half;
            const tr = re[b] * cos[k] + im[b] * sin[k];
            const ti = im[b] * cos[k] - re[b] * sin[k];
            re[b] = re[a] - tr; im[b] = im[a] - ti;
            re[a] += tr; im[a] += ti;
          }
        }
      }
    },
  };
}

const ffts = new Map();
/** One FFT per size for the whole thread. */
export const fftOf = size => ffts.get(size) || ffts.set(size, createFFT(size)).get(size);

/** RBJ biquad coefficients, normalised by a0. */
export function biquad(type, frequency, sampleRate, q = Math.SQRT1_2) {
  const w = 2 * Math.PI * clamp(frequency, 1, sampleRate * .49) / sampleRate;
  const c = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
  else if (type === 'highpass') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
  else throw new Error(`Unknown biquad type: ${type}`);
  const a0 = 1 + alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * c / a0, a2: (1 - alpha) / a0 };
}

// Fourth-order Butterworth sections.
const BUTTERWORTH_4 = [.5411961, 1.3065630];

/** Fourth-order Butterworth cascade for a band between `low` and `high` Hz;
 * either edge may be omitted (0) to leave that side open. */
export function bandSections(low, high, sampleRate) {
  const sections = [];
  if (low) for (const q of BUTTERWORTH_4) sections.push(biquad('highpass', low, sampleRate, q));
  if (high) for (const q of BUTTERWORTH_4) sections.push(biquad('lowpass', high, sampleRate, q));
  return sections;
}

/** Index of the first element not below `value` in an ascending array. */
export function lowerBound(sorted, value, length = sorted.length) {
  let low = 0, high = length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid] < value) low = mid + 1; else high = mid;
  }
  return low;
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const noteName = index => NOTE_NAMES[((index % 12) + 12) % 12];

/** Nearest equal-tempered note (A4 = 440 Hz) with the offset in cents. */
export function noteOf(frequency) {
  if (!(frequency > 0)) return { name: '—', octave: 0, cents: 0, midi: 0 };
  const exact = 69 + 12 * Math.log2(frequency / 440);
  const midi = Math.round(exact);
  return { name: noteName(midi), octave: Math.floor(midi / 12) - 1, cents: Math.round((exact - midi) * 100), midi };
}

export const formatHz = hz => hz >= 10000 ? `${(hz / 1000).toFixed(1)}k` : hz >= 1000 ? `${(hz / 1000).toFixed(2)}k` : hz >= 100 ? hz.toFixed(0) : hz.toFixed(1);
/** Typographic minus for readouts. */
export const minus = (value, digits = 1) => value.toFixed(digits).replace('-', '−');
