import { createFFT, ANALYSIS_FPS } from '../starfield/starfield-analysis-core.js';
import { signalFrameIndex, OVERVIEW_BINS } from '../atlas/signal-atlas-analysis-core.js';
import { partRange } from '../parallel-analysis.js';

export { ANALYSIS_FPS };
export const PULSE_FFT_SIZE = 8192;
export const PULSE_FFT_SIZES = Object.freeze([1024, 2048, 4096, 8192]);
export const PULSE_SMOOTHING = .2;
export const PULSE_FEATURE_STRIDE = 15;
export const PULSE_SILENCE_DB = -96;
export const PULSE_DEFAULT_BANDS = Object.freeze([
  Object.freeze({ min: 40, max: 120 }),
  Object.freeze({ min: 180, max: 1200 }),
  Object.freeze({ min: 6000, max: 14000 }),
]);

/** Bands are independent: overlap and gaps are both intentional. Defaults are
 * clipped for low-rate recordings; a custom range outside Nyquist is rejected
 * before replacing a loaded track. Return copies so UI edits cannot mutate the
 * configuration of a running analysis. */
export function validatePulseAnalysisOptions(options = {}, sampleRate) {
  if (!options || typeof options !== 'object') throw new Error('Audio analysis options must be an object');
  if (sampleRate !== undefined && (!Number.isFinite(sampleRate) || sampleRate <= 40)) {
    throw new Error('Sample rate must support frequency bands above 20 Hz');
  }
  const maximum = Math.min(22000, sampleRate === undefined ? 22000 : sampleRate / 2);
  const fftSize = options.fftSize ?? PULSE_FFT_SIZE;
  const smoothing = options.smoothing ?? PULSE_SMOOTHING;
  if (!PULSE_FFT_SIZES.includes(fftSize)) throw new Error('FFT size must be 1024, 2048, 4096 or 8192');
  if (!Number.isFinite(smoothing) || smoothing < 0 || smoothing > .95) throw new Error('FFT smoothing must be between 0 and 0.95');
  const inputBands = options.bands ?? PULSE_DEFAULT_BANDS;
  if (!Array.isArray(inputBands) || inputBands.length !== 3) throw new Error('Exactly three frequency bands are required');
  const bands = inputBands.map((band, index) => {
    let min = band?.min, max = band?.max;
    if (min === PULSE_DEFAULT_BANDS[index].min && max === PULSE_DEFAULT_BANDS[index].max) {
      min = Math.min(min, maximum - 1);
      max = Math.min(max, maximum);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 20 || max > maximum || min >= max) {
      throw new Error(`Frequency band ${index + 1} must have a minimum of at least 20 Hz and a larger maximum no higher than ${maximum} Hz (Nyquist)`);
    }
    return { min, max };
  });
  return { bands, fftSize, smoothing };
}

function validateChannels(channels, sampleRate) {
  if (!Array.isArray(channels) || !channels.length || !(sampleRate > 0) || !Number.isFinite(sampleRate)
    || !channels[0]?.length || !channels.every(channel => channel instanceof Float32Array && channel.length === channels[0].length)) {
    throw new Error('Decoded channels of equal length and a finite positive sample rate are required');
  }
}

/** Raw powers and flux plus Cardiogram's fast/slow followers on an absolute
 * 60 Hz clock. FFT windows end at frame time; every channel is transformed
 * before powers are averaged, preserving opposite stereo phases.
 *
 * Cardiogram maps smoothed FFT magnitudes to frequency bytes at -100 dB and
 * an FFT-adjusted ceiling, averages bytes within each band, then applies 1.18
 * compression. Followers are precomputed so seeks/export share the live trace.
 * Display gain and transient subtraction remain editable in the scene.
 *
 * The final three values are a full-audible-spectrum power centroid (Hz),
 * channel-averaged unwindowed PCM RMS over the trailing 50 ms (dBFS), and sparse
 * onset strengths (0–1). A peak is confirmed one frame after its spectral rise;
 * no future samples, visible-window normalization or seek state are involved. */
export function createPulseFeatureBuilder(channels, sampleRate, options = {}) {
  validateChannels(channels, sampleRate);
  const config = validatePulseAnalysisOptions(options, sampleRate);
  const length = channels[0].length, duration = length / sampleRate;
  const frames = signalFrameIndex(duration, duration) + 1;
  const measure = createPulseMeter({ channels, start: 0, length, sampleRate }, config);
  const follower = createPulseFollower(frames, sampleRate, duration, config), raw = new Float64Array(PULSE_RAW_STRIDE);
  let cursor = 0;

  function step(frameBudget = 120) {
    const target = Math.min(frames, cursor + Math.max(1, Math.floor(frameBudget)));
    for (; cursor < target; cursor++) { measure(cursor, raw, 0); follower.add(cursor, raw, 0); }
    return cursor / frames;
  }

  return { step, get done() { return cursor >= frames; }, timeline: follower.timeline };
}

/** How long the smoothed spectrum of a part takes to forget where it started. */
const pulseWarmUp = smoothing => 1 + (smoothing > 0 ? Math.ceil(-50 / Math.log(smoothing)) : 0);

/** What a part of the track needs around it. */
export function pulseMargins(sampleRate, { fftSize, smoothing }) {
  const seconds = pulseWarmUp(smoothing) / ANALYSIS_FPS;
  return { before: Math.ceil(seconds * sampleRate) + fftSize + 2, after: 0, shortest: Math.max(10, 2 * seconds) };
}

/** Measures one part of the track (see parallel-analysis.js) with its overview. */
export function measurePulsePart(part, config) {
  const { sampleRate, length } = part, duration = length / sampleRate;
  const [first, last] = partRange(part, ANALYSIS_FPS, signalFrameIndex(duration, duration) + 1);
  const measure = createPulseMeter(part, config), raw = new Float64Array((last - first) * PULSE_RAW_STRIDE), warm = new Float64Array(PULSE_RAW_STRIDE);
  for (let frame = Math.max(0, first - pulseWarmUp(config.smoothing)); frame < first; frame++) measure(frame, warm, 0);
  for (let frame = first; frame < last; frame++) measure(frame, raw, (frame - first) * PULSE_RAW_STRIDE);
  return { raw, overview: measureOverviewPart(part) };
}

/** Joins the parts, in track order, into the timeline and overview. */
export function joinPulseParts(results, { length, sampleRate, channelCount }, config) {
  const duration = length / sampleRate, follower = createPulseFollower(signalFrameIndex(duration, duration) + 1, sampleRate, duration, config);
  let frame = 0;
  for (const { raw } of results) for (let at = 0; at < raw.length; at += PULSE_RAW_STRIDE) follower.add(frame++, raw, at);
  return { ...follower.timeline, ...joinOverviewParts(results.map(result => result.overview), length, channelCount) };
}

// Per frame, before anything that depends on the frames before it: three band
// powers, fluxes and energies, brightness, RMS, novelty and audibility.
const PULSE_RAW_STRIDE = 13;

/** Spectral measurements of the frames of a track or of a cut from it. Frames
 * must be asked for in order, as flux compares each with the one before. */
function createPulseMeter({ channels, start, length, sampleRate }, config) {
  const { bands: ranges, fftSize, smoothing } = config;
  const fft = createFFT(fftSize);
  const bins = fftSize / 2;
  const binMasks = new Uint8Array(bins);
  const bandCounts = new Uint32Array(3);
  const power = new Float64Array(bins);
  const previous = new Float64Array(bins);
  const smoothedMagnitude = new Float64Array(bins);
  const bands = new Float64Array(3);
  const flux = new Float64Array(3);
  const byteSums = new Float64Array(3);
  const firstMagnitudes = new Float32Array(bins), secondMagnitudes = new Float32Array(bins);
  const audibleStart = Math.max(1, Math.ceil(20 * fftSize / sampleRate));
  const audibleEnd = Math.min(bins - 1, Math.floor(Math.min(20000, sampleRate / 2) * fftSize / sampleRate));
  const rmsWindow = Math.max(1, Math.round(sampleRate * .05));
  const binOf = frequency => Math.max(0, Math.min(bins - 1, Math.round(frequency * fftSize / sampleRate)));
  ranges.forEach((range, band) => {
    const low = binOf(range.min), high = Math.max(low, binOf(range.max));
    bandCounts[band] = high - low + 1;
    for (let bin = low; bin <= high; bin++) binMasks[bin] |= 1 << band;
  });
  // The shared FFT corrects Blackman coherent gain and doubles positive
  // frequencies. Undo that normalization for the Web Audio 1/N magnitude.
  const analyserScale = .21 * (fftSize - 1) / fftSize;
  const maxDecibels = -26 - 3 * Math.log2(fftSize / 2048);
  const byteScale = 255 / (maxDecibels + 100);

  return (frame, raw, at) => {
    if (frame === 0) { raw.fill(0, at, at + PULSE_RAW_STRIDE); raw[at + 10] = PULSE_SILENCE_DB; return; }
    const endSample = Math.min(length, Math.round(frame * sampleRate / ANALYSIS_FPS)) - start;
    const beginSample = Math.max(0, endSample - rmsWindow);
    let squareSum = 0;
    power.fill(0);
    for (const channel of channels) for (let sample = beginSample; sample < endSample; sample++) squareSum += channel[sample] ** 2;
    // Channels share a transform two by two.
    for (let index = 0; index < channels.length; index += 2) {
      if (index + 1 < channels.length) {
        fft.magnitudePair(channels[index], endSample, channels[index + 1], endSample, firstMagnitudes, secondMagnitudes);
        for (let bin = 0; bin < bins; bin++) power[bin] += firstMagnitudes[bin] * firstMagnitudes[bin] + secondMagnitudes[bin] * secondMagnitudes[bin];
      } else {
        const magnitudes = fft.magnitudes(channels[index], endSample);
        for (let bin = 0; bin < bins; bin++) power[bin] += magnitudes[bin] * magnitudes[bin];
      }
    }
    const rmsPower = squareSum / Math.max(1, (endSample - beginSample) * channels.length);
    const rmsDb = Math.max(PULSE_SILENCE_DB, 10 * Math.log10(Math.max(1e-20, rmsPower)));
    let totalPower = 0, weightedFrequency = 0, totalMagnitude = 0, spectralFlux = 0;
    bands.fill(0); flux.fill(0); byteSums.fill(0);
    for (let bin = 0; bin < bins; bin++) {
      const mask = binMasks[bin];
      const audible = bin >= audibleStart && bin <= audibleEnd;
      if (!mask && !audible) continue;
      const averagedPower = power[bin] / channels.length;
      const magnitude = Math.sqrt(averagedPower);
      const change = Math.max(0, magnitude - previous[bin]);
      previous[bin] = magnitude;
      if (audible) {
        totalPower += averagedPower;
        weightedFrequency += averagedPower * bin * sampleRate / fftSize;
        totalMagnitude += magnitude;
        spectralFlux += change;
      }
      if (!mask) continue;
      smoothedMagnitude[bin] = smoothing * smoothedMagnitude[bin] + (1 - smoothing) * magnitude * analyserScale;
      const db = 20 * Math.log10(Math.max(1e-20, smoothedMagnitude[bin]));
      const byte = Math.floor(Math.max(0, Math.min(255, (db + 100) * byteScale)));
      for (let band = 0; band < 3; band++) {
        if (!(mask & (1 << band))) continue;
        bands[band] += averagedPower;
        flux[band] += change;
        byteSums[band] += byte;
      }
    }
    for (let band = 0; band < 3; band++) {
      raw[at + band] = bands[band];
      raw[at + 3 + band] = flux[band];
      raw[at + 6 + band] = (byteSums[band] / bandCounts[band] / 255) ** 1.18;
    }
    const audible = rmsDb > -72;
    raw[at + 9] = totalPower > 1e-16 ? weightedFrequency / totalPower : 0;
    raw[at + 10] = rmsDb;
    raw[at + 11] = audible && totalMagnitude > 1e-8 ? Math.min(1, spectralFlux / totalMagnitude) : 0;
    raw[at + 12] = audible ? 1 : 0;
  };
}

/** The part of the analysis that runs through the track frame by frame: the
 * fast and slow followers and the attacks. Fills the timeline. */
function createPulseFollower(frames, sampleRate, duration, config) {
  const data = new Float32Array(frames * PULSE_FEATURE_STRIDE);
  for (let frame = 0; frame < frames; frame++) data[frame * PULSE_FEATURE_STRIDE + 13] = PULSE_SILENCE_DB;
  const fast = new Float64Array(3), slow = new Float64Array(3);
  const onsetSeparation = Math.ceil(.12 * ANALYSIS_FPS);
  const noveltyRate = 1 - Math.exp(-1 / (ANALYSIS_FPS * .6));
  let noveltyMean = 0, previousNovelty = 0, olderNovelty = 0;
  let previousThreshold = Infinity, previousAudible = false, lastOnset = -onsetSeparation;
  let lastOnsetTime = -Infinity;

  function add(frame, raw, at) {
    if (frame === 0) return;
    const base = frame * PULSE_FEATURE_STRIDE;
    for (let band = 0; band < 3; band++) {
      const energy = raw[at + 6 + band];
      fast[band] += (energy - fast[band]) * .55;
      slow[band] += (energy - slow[band]) * .055;
      data[base + band] = raw[at + band];
      data[base + 3 + band] = raw[at + 3 + band];
      data[base + 6 + band] = fast[band];
      data[base + 9 + band] = slow[band];
    }
    data[base + 12] = raw[at + 9];
    data[base + 13] = raw[at + 10];

    // Relative positive flux is invariant to gain. The absolute silence gate
    // suppresses numerical leakage, while the adaptive floor ignores ordinary
    // sustained-tone motion and slow fades. Confirm the preceding peak now,
    // rather than writing a future-informed event back into an earlier frame.
    const novelty = raw[at + 11];
    const threshold = Math.max(.08, noveltyMean * 1.6 + .02);
    const frameTime = Math.min(duration, frame / ANALYSIS_FPS);
    if (previousAudible && previousNovelty > previousThreshold && previousNovelty > olderNovelty
      && previousNovelty >= novelty && frame - lastOnset >= onsetSeparation && frameTime - lastOnsetTime >= .12) {
      data[base + 14] = previousNovelty;
      lastOnset = frame;
      lastOnsetTime = frameTime;
    }
    noveltyMean += (novelty - noveltyMean) * noveltyRate;
    olderNovelty = previousNovelty;
    previousNovelty = novelty;
    previousThreshold = threshold;
    previousAudible = raw[at + 12] > 0;
  }

  return { add, timeline: { data, frames, sampleRate, duration, ...config } };
}

/** Return independent row values so scene code cannot mutate the shared track
 * timeline. Negative history and requests past the endpoint are silence. */
export function readPulseFrame(timeline, frameIndex) {
  if (!Number.isFinite(frameIndex)) throw new Error('Analysis frame must be finite');
  const frame = Math.floor(frameIndex);
  const row = { frame, time: Math.min(timeline.duration, frame / ANALYSIS_FPS), bands: [0, 0, 0], flux: [0, 0, 0], fast: [0, 0, 0], slow: [0, 0, 0],
    brightness: 0, rmsDb: PULSE_SILENCE_DB, onset: 0 };
  if (frame < 0 || frame >= timeline.frames) return row;
  const base = frame * PULSE_FEATURE_STRIDE;
  for (let band = 0; band < 3; band++) {
    row.bands[band] = timeline.data[base + band];
    row.flux[band] = timeline.data[base + band + 3];
    row.fast[band] = timeline.data[base + band + 6];
    row.slow[band] = timeline.data[base + band + 9];
  }
  row.brightness = timeline.data[base + 12];
  row.rmsDb = timeline.data[base + 13];
  row.onset = timeline.data[base + 14];
  return row;
}

/** Signal Atlas's overview shape without its unused meter calculations: maximum
 * sample magnitude and channel-averaged RMS, each normalized once for the whole
 * track. All PCM samples/channels contribute, including the last partial bin. */
export function createPulseOverviewBuilder(channels, sampleRate, { overviewBins = OVERVIEW_BINS } = {}) {
  validateChannels(channels, sampleRate);
  if (!Number.isInteger(overviewBins) || overviewBins < 1) throw new Error('Overview bin count must be a positive integer');
  const length = channels[0].length, part = { channels, start: 0, length };
  const peaks = new Float32Array(overviewBins), rmsPeaks = new Float32Array(overviewBins), powers = new Float64Array(overviewBins);
  let cursor = 0, done = false;

  function step(sampleBudget = 262144) {
    const target = Math.min(length, cursor + Math.max(1, Math.floor(sampleBudget)));
    addToOverview(peaks, powers, 0, part, cursor, target, overviewBins);
    cursor = target;
    if (cursor === length && !done) { normaliseOverview(peaks, rmsPeaks, powers, length, channels.length); done = true; }
    return cursor / length;
  }

  return { step, get done() { return done; }, summary: { peaks, rmsPeaks } };
}

/** First sample of an overview bin. */
const overviewStart = (bin, bins, length) => Math.ceil(bin * length / bins);

/** Adds the samples `from`–`to` of the track to bins stored from `firstBin` on. */
function addToOverview(peaks, powers, firstBin, { channels, start, length }, from, to, bins) {
  if (length < bins) {
    // Expand source samples into adjacent bins for sub-bin-size clips; these
    // must not acquire artificial silent gaps simply due to their duration.
    for (let bin = 0; bin < bins; bin++) {
      const sample = Math.floor(bin * length / bins);
      if (sample < from || sample >= to) continue;
      for (const channel of channels) {
        const value = channel[sample - start];
        peaks[bin - firstBin] = Math.max(peaks[bin - firstBin], Math.abs(value));
        powers[bin - firstBin] += value * value;
      }
    }
    return;
  }
  for (let bin = Math.floor(from * bins / length); from < to; bin++) {
    const end = Math.min(to, overviewStart(bin + 1, bins, length));
    let peak = peaks[bin - firstBin], power = 0;
    for (const channel of channels) for (let i = from - start; i < end - start; i++) {
      const value = channel[i], magnitude = value < 0 ? -value : value;
      if (magnitude > peak) peak = magnitude;
      power += value * value;
    }
    peaks[bin - firstBin] = peak;
    powers[bin - firstBin] += power;
    from = end;
  }
}

function normaliseOverview(peaks, rmsPeaks, powers, length, channelCount) {
  const bins = peaks.length;
  let maxPeak = 0, maxRms = 0;
  for (let bin = 0; bin < bins; bin++) {
    const samples = length < bins ? 1 : overviewStart(bin + 1, bins, length) - overviewStart(bin, bins, length);
    rmsPeaks[bin] = Math.sqrt(powers[bin] / (samples * channelCount));
    maxPeak = Math.max(maxPeak, peaks[bin]);
    maxRms = Math.max(maxRms, rmsPeaks[bin]);
  }
  for (let bin = 0; bin < bins; bin++) {
    if (maxPeak > 0) peaks[bin] /= maxPeak;
    if (maxRms > 0) rmsPeaks[bin] /= maxRms;
  }
}

/** One part's share of the overview: only the bins it touches. */
export function measureOverviewPart(part, bins = OVERVIEW_BINS) {
  const { length, sampleRate } = part;
  const [from, to] = partRange(part, sampleRate, length);
  const first = length < bins ? 0 : Math.floor(from * bins / length), last = length < bins ? bins : Math.floor((to - 1) * bins / length) + 1;
  const peaks = new Float32Array(last - first), powers = new Float64Array(last - first);
  addToOverview(peaks, powers, first, part, from, to, bins);
  return { first, peaks, powers };
}

/** The overview from every part; neighbours may share a bin. */
export function joinOverviewParts(parts, length, channelCount, bins = OVERVIEW_BINS) {
  const peaks = new Float32Array(bins), rmsPeaks = new Float32Array(bins), powers = new Float64Array(bins);
  for (const part of parts) for (let i = 0; i < part.peaks.length; i++) {
    peaks[part.first + i] = Math.max(peaks[part.first + i], part.peaks[i]);
    powers[part.first + i] += part.powers[i];
  }
  normaliseOverview(peaks, rmsPeaks, powers, length, channelCount);
  return { peaks, rmsPeaks };
}
