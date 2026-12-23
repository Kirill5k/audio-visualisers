import { runParts } from '../parallel-analysis.js';
import { createSignalFrame, fillSignalFrame } from '../atlas/signal-atlas-analysis-core.js';
import { ANALYSIS_FPS, validatePulseAnalysisOptions, readPulseFrame, pulseMargins } from './pulse-analysis-core.js';

export { createSignalFrame };
const abortError = () => new DOMException('Audio analysis was replaced or reset', 'AbortError');

/** Compact, immutable whole-track features make ordinary playback, random seeks
 * and offline export read the same rows without buffering for on-demand FFTs.
 * Workers own copies of the parts they are measuring; the original decoded
 * buffer remains available for audio playback and exact PCM frame sampling. */
export function createPulseAnalysis(options = {}) {
  const config = validatePulseAnalysisOptions(options);
  let job = null, epoch = 0;
  let audioBuffer = null, channels = null, summary = null;
  let disposed = false;

  function release(error = abortError()) {
    epoch++;
    job?.cancel(error);
    job = null;
    summary = null;
    audioBuffer = null;
    channels = null;
  }

  async function load(input, { onProgress } = {}) {
    if (disposed) throw new Error('Audio analysis has been disposed');
    if (!input?.numberOfChannels || !Number.isFinite(input.sampleRate) || !(input.sampleRate > 0)
      || !Number.isInteger(input.length) || input.length < 1) throw new Error('A decoded audio buffer is required');
    const sourceChannels = Array.from({ length: input.numberOfChannels }, (_, channel) => input.getChannelData(channel));
    if (!sourceChannels.every(channel => channel instanceof Float32Array && channel.length === input.length)) {
      throw new Error('Decoded audio channels must have equal lengths');
    }
    const inputConfig = validatePulseAnalysisOptions(config, input.sampleRate);
    release();
    audioBuffer = input;
    channels = sourceChannels;
    onProgress?.(0);
    const current = job = runParts({
      url: new URL('./pulse-analysis-worker.js', import.meta.url), channels: sourceChannels, sampleRate: input.sampleRate, options: inputConfig,
      ...pulseMargins(input.sampleRate, inputConfig), onProgress, failure: 'Pulse audio analysis failed',
    });
    let result;
    try {
      result = await current.promise;
    } catch (error) {
      // A load that was replaced must not clear the one that replaced it.
      if (job === current) release(error);
      throw error;
    }
    if (job !== current) throw abortError();
    job = null;
    summary = result;
    onProgress?.(1);
    return getInfo();
  }

  function getRange(startFrame, endFrame, { onProgress } = {}) {
    if (!summary || disposed) return Promise.reject(new Error('Load audio before requesting analysis frames'));
    if (!Number.isFinite(startFrame) || !Number.isFinite(endFrame)) throw new Error('Analysis frame must be finite');
    const start = Math.floor(startFrame), end = Math.floor(endFrame);
    if (end < start) throw new Error('The last analysis frame must follow the first');
    const requestEpoch = epoch;
    const rows = [];
    for (let frame = start; frame <= end; frame++) rows.push(readPulseFrame(summary, frame));
    return Promise.resolve().then(() => {
      if (epoch !== requestEpoch || disposed) throw abortError();
      onProgress?.(1);
      return rows;
    });
  }

  async function getFrame(frame) { return (await getRange(frame, frame))[0]; }
  function getCachedFrame(frame) { return summary && !disposed ? readPulseFrame(summary, frame) : null; }
  function prefetch() { return Promise.resolve(); }
  function getLevels() { return null; }
  function sampleAt(time, frame = createSignalFrame(), options = {}) {
    if (!channels || disposed) {
      frame.left.fill(0);
      frame.right.fill(0);
      Object.assign(frame, { startSample: 0, lRms: 0, rRms: 0, lPeak: 0, rPeak: 0, correlation: 0 });
      return frame;
    }
    return fillSignalFrame(channels, audioBuffer.sampleRate, time, frame, options);
  }
  function reset() {
    if (!summary) release();
    else epoch++;
  }
  function dispose() { disposed = true; release(); }
  function getInfo() {
    const { fftSize, bands, smoothing } = summary || config;
    return { fftSize, frequencyBinCount: fftSize / 2, smoothing, fps: ANALYSIS_FPS,
      frameCount: summary?.frames || 0, duration: summary?.duration || 0, sampleRate: summary?.sampleRate || 0,
      bands: bands.map(band => ({ ...band })),
      featureBytes: summary?.data.byteLength || 0, overviewBytes: (summary?.peaks.byteLength || 0) + (summary?.rmsPeaks.byteLength || 0),
      cachedFrames: summary?.frames || 0, cacheBytes: 0, workerActive: !!job, loaded: !!summary };
  }

  return { load, getRange, getFrame, getCachedFrame, prefetch, sampleAt, getLevels, reset, getInfo, dispose,
    get buffer() { return audioBuffer; }, get peaks() { return summary?.peaks || null; },
    get rmsPeaks() { return summary?.rmsPeaks || null; },
    get duration() { return summary?.duration || 0; }, get sampleRate() { return summary?.sampleRate || 0; } };
}
