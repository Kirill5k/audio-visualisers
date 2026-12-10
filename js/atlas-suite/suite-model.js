// The loaded track as the suite variations read it: the worker's whole-track
// summary, the decoded channels, and small caches for what is measured on demand.
import { fftOf, clamp } from './suite-dsp.js';
import { SUITE_FFT_SIZE, GRID_ROWS, rowMapper } from './suite-analysis-core.js';

/** `channels` are the decoded buffer's own arrays: nothing is copied. The mono
 * mix the worker analysed is the mean of the first two. */
export function createSuiteModel(summary, channels) {
  const left = channels[0], right = channels[1] || left;
  return {
    ...summary, left, right, channelCount: channels.length,
    cache: new Map(), spectra: new Map(), store: new Map(),
    frameAt: time => clamp(Math.round(time * summary.frameRate), 0, summary.frames - 1),
  };
}

/** Keeps a measurement for the frames that will ask for it again. */
export function remember(A, key, value, limit = 96) {
  A.cache.set(key, value);
  if (A.cache.size > limit) A.cache.delete(A.cache.keys().next().value);
  return value;
}

/** A value computed once per loaded track. */
export function once(A, key, make) {
  if (!A.store.has(key)) A.store.set(key, make());
  return A.store.get(key);
}

const windows = new Map();
function windowOf(size) {
  let buffers = windows.get(size);
  if (!buffers) windows.set(size, buffers = { re: new Float64Array(size), im: new Float64Array(size) });
  return buffers;
}

/** Power spectrum (bins 0…size/2) of the mono mix centred on `time`. The last
 * few results are kept, since readouts ask for the same instant for several
 * frames. A result stays valid for the frame that asked for it: an evicted
 * array is reused only twelve requests later. */
export function powerAt(A, time, size = SUITE_FFT_SIZE) {
  const key = `${size}:${Math.round(time * 240)}`;
  const cached = A.spectra.get(key);
  if (cached) return cached;
  const fft = fftOf(size), half = size / 2, start = Math.round(time * A.sampleRate) - half;
  const { re, im } = windowOf(size), { left, right, length } = A;
  for (let i = 0; i < size; i++) {
    const sample = start + i;
    re[i] = sample >= 0 && sample < length ? (left[sample] + right[sample]) * .5 * fft.window[i] : 0;
    im[i] = 0;
  }
  fft.forward(re, im);
  let power = null;
  if (A.spectra.size >= 12) {
    const oldest = A.spectra.keys().next().value, released = A.spectra.get(oldest);
    A.spectra.delete(oldest);
    if (released.length === half + 1) power = released;
  }
  power ||= new Float32Array(half + 1);
  for (let bin = 0; bin <= half; bin++) power[bin] = re[bin] * re[bin] + im[bin] * im[bin];
  A.spectra.set(key, power);
  return power;
}

/** Live spectrum on the 1/24-octave rows, in dBFS. */
export function rowsAt(A, time, size = SUITE_FFT_SIZE) {
  const key = `rows:${size}:${Math.round(time * 240)}`;
  return A.cache.get(key) || remember(A, key, rowMapper(size, A.sampleRate)(powerAt(A, time, size), new Float32Array(GRID_ROWS)));
}

/** The frame-rate clock live traces follow, so paused redraws repeat exactly. */
export const liveTime = time => Math.round(time * 60) / 60;
/** Readouts tick ten times a second, like the Phosphor telemetry. */
export const readTime = time => Math.floor(time * 10 + 1e-6) / 10;
