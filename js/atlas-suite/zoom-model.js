import { toDb } from './suite-dsp.js';
import { remember } from './suite-model.js';

export const ZOOM_TIMING_DEFAULTS = Object.freeze({ zoomBpmSync: false, zoomBpm: 120, zoomBeatOffset: 0 });
// Snap roundoff at grid boundaries, including fractional tempos after long seeks.
const pageIndex = value => Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : Math.floor(value);

/** All pages come from the absolute playback clock, shared by preview/export. */
export function zoomTiming(settings = {}, time = 0) {
  const synced = settings.zoomBpmSync === true;
  const bpm = Number.isFinite(settings.zoomBpm) ? Math.max(20, Math.min(400, settings.zoomBpm)) : 120;
  const offset = synced && Number.isFinite(settings.zoomBeatOffset) ? Math.max(0, settings.zoomBeatOffset) : 0;
  const beatSpan = synced ? 60 / bpm : .6, cycleSpan = synced ? beatSpan / 16 : .03, phraseSpan = synced ? beatSpan * 16 : 12;
  const position = (time - offset) / beatSpan;
  const beatStart = offset + pageIndex(position) * beatSpan;
  const phraseStart = offset + pageIndex((time - offset) / phraseSpan) * phraseSpan;
  const cycleStart = synced ? offset + pageIndex(position * 16) * cycleSpan : time - cycleSpan;
  return { synced, bpm, offset, cycleSpan, beatSpan, phraseSpan, beatStart, phraseStart, cycleStart, cycleEnd: synced ? cycleStart + cycleSpan : time };
}

/** Minimum and maximum per pixel column; timing belongs in the cache key. */
export function beatPage(A, start, span, width) {
  const key = `zoom:beat:${start}:${span}:${width}`, cached = A.cache.get(key);
  if (cached) return cached;
  const low = new Float32Array(width), high = new Float32Array(width), { left, right, length } = A;
  const first = start * A.sampleRate, per = span * A.sampleRate / width;
  let peak = 0;
  for (let column = 0; column < width; column++) {
    const a = Math.floor(first + column * per), b = Math.max(a + 1, Math.floor(first + (column + 1) * per));
    const padded = a < 0 || b > length;
    let minimum = padded ? 0 : 1, maximum = padded ? 0 : -1;
    for (let i = Math.max(0, a); i < Math.min(b, length); i++) {
      const value = (left[i] + right[i]) * .5;
      if (value < minimum) minimum = value;
      if (value > maximum) maximum = value;
    }
    if (minimum > maximum) minimum = maximum = 0;
    low[column] = minimum; high[column] = maximum;
    peak = Math.max(peak, -minimum, maximum);
  }
  return remember(A, key, { low, high, peakDb: toDb(peak) });
}

/** Peak and RMS per bar of the current phrase, clipped to the decoded track. */
export function phrasePage(A, start, span, count) {
  const key = `zoom:phrase:${start}:${span}:${count}`, cached = A.cache.get(key);
  if (cached) return cached;
  const peaks = new Float32Array(count), levels = new Float32Array(count), { left, right, length } = A;
  const first = start * A.sampleRate, per = span * A.sampleRate / count;
  let peak = 0, square = 0, samples = 0;
  for (let bar = 0; bar < count; bar++) {
    const a = Math.max(0, Math.floor(first + bar * per)), b = Math.min(length, Math.floor(first + (bar + 1) * per));
    let maximum = 0, sum = 0;
    for (let i = a; i < b; i++) {
      const value = (left[i] + right[i]) * .5;
      sum += value * value;
      maximum = Math.max(maximum, Math.abs(value));
    }
    peaks[bar] = maximum; levels[bar] = b > a ? Math.sqrt(sum / (b - a)) : 0;
    peak = Math.max(peak, maximum); square += sum; samples += Math.max(0, b - a);
  }
  return remember(A, key, { count, peaks, levels, crest: samples ? toDb(peak) - toDb(Math.sqrt(square / samples)) : 0 });
}
