// The mix counted in bars, for the pictures that are built once for its whole
// length: when every beat falls, how loud each sixteenth note is, how the
// loudness swells, and which stretches of whole bars belong to which track.
// Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { createBeatClock, colourMixes, startedAt, smooth } from './mix-model.js';

const BANDS = 3;
export const BAR = 4, STEPS = 4;          // beats in a bar, sixteenth notes in a beat
// Without a setlist the mix is divided evenly, into parts about as long as a track.
const PART = 330, FEWEST_PARTS = 4;
const SHORTEST_INTRO = 8;                 // bars before the first track that make a part of their own

export const mixOf = (a, b, t) => a + (b - a) * t;
/** Repeatable random numbers from 0 to 1. */
export const randomFrom = seed => () => {
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

/** The parts a picture is made of: the tracks, or even parts of a mix whose
 * tracks aren't known. Each has a colour of its own, as shares of the low, mid
 * and high colours. */
function partsOf(A, mix, beatAt) {
  if (mix.titled) {
    const parts = mix.chapters.map(({ number, title, start, end }) => ({ number, title, start, end }));
    // A few seconds before the first track belong to it.
    if (parts.length > 1 && !parts[0].number && beatAt(parts[0].end) < SHORTEST_INTRO * BAR) parts.splice(0, 2, { ...parts[1], start: 0 });
    return parts.map((part, index) => ({ index, ...part }));
  }
  const count = Math.max(FEWEST_PARTS, Math.round(A.duration / PART));
  return Array.from({ length: count }, (_, i) => ({ index: i, number: 0, title: '', start: A.duration * i / count, end: A.duration * (i + 1) / count }));
}

/** Smooths a list with a bell curve `sigma` entries wide. */
export function blur(list, sigma) {
  const reach = Math.ceil(sigma * 3), bell = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-.5 * ((i - reach) / sigma) ** 2));
  return Float32Array.from(list, (_, i) => {
    let sum = 0, weight = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(list.length - 1, i + reach); j++) { const share = bell[j - i + reach]; sum += list[j] * share; weight += share; }
    return sum / weight;
  });
}

/** Something made once for these track starts and tempos, and kept with the audio. */
export function oncePerMix(A, mix, name, make) {
  const kept = A.store.get(name);
  if (kept?.shape === mix.shape) return kept;
  const made = Object.assign(make(), { shape: mix.shape });
  A.store.set(name, made);
  return made;
}

/** Everything below, measured once per track list and tempo. */
export const gridOf = (A, mix) => oncePerMix(A, mix, 'grid', () => measure(A, mix));

function measure(A, mix) {
  const clock = createBeatClock(mix.pages), total = Math.max(1e-3, clock(A.duration)), whole = Math.floor(total);
  // The time of every beat. Between two of them time runs evenly, which makes
  // `beatAt` and `timeOf` exact opposites of each other.
  const times = new Float64Array(whole + 2);
  let time = 0;
  for (let beat = 1; beat <= whole; beat++) {
    let low = time, high = time + .25;
    while (clock(high) < beat && high < A.duration) { low = high; high += .25; }
    high = Math.min(high, A.duration);
    for (let i = 0; i < 24; i++) { const middle = (low + high) / 2; if (clock(middle) < beat) low = middle; else high = middle; }
    times[beat] = time = high;
  }
  const last = total - whole > 1e-6 ? whole + 1 : whole;
  times[last] = A.duration;
  const lengthOf = beat => beat === whole ? Math.max(1e-6, total - whole) : 1;

  /** Beats played by a time, counted from the start of the mix. */
  function beatAt(at) {
    if (!(at > 0)) return 0;
    if (at >= A.duration) return total;
    let low = 0, high = last;
    while (low < high) { const middle = (low + high + 1) >> 1; if (times[middle] <= at) low = middle; else high = middle - 1; }
    return low + (at - times[low]) / Math.max(1e-9, times[low + 1] - times[low]) * lengthOf(low);
  }
  /** When a beat, or a fraction of one, falls. */
  function timeOf(beat) {
    if (!(beat > 0)) return 0;
    if (beat >= total) return A.duration;
    const low = Math.min(last - 1, Math.floor(beat));
    return times[low] + (times[low + 1] - times[low]) * Math.min(1, (beat - low) / lengthOf(low));
  }

  // The highest and the average level of each band in every sixteenth note. The
  // averages are kept as running sums, so any stretch can be measured at once.
  const steps = Math.max(1, Math.ceil(total * STEPS)), peaks = new Float32Array(steps * BANDS), sums = new Float64Array((steps + 1) * BANDS), hits = new Float64Array(steps + 1);
  const samples = A.levels.length / BANDS;
  let beat = 0;
  for (let i = 0; i < samples; i++) {
    const at = i / A.levelRate;
    while (beat < last - 1 && times[beat + 1] <= at) beat++;
    const position = beat + clamp((at - times[beat]) / Math.max(1e-9, times[beat + 1] - times[beat])) * lengthOf(beat);
    const step = Math.min(steps - 1, Math.floor(position * STEPS));
    hits[step + 1]++;
    for (let band = 0; band < BANDS; band++) {
      const level = A.levels[i * BANDS + band] / 255, k = step * BANDS + band;
      if (level > peaks[k]) peaks[k] = level;
      sums[k + BANDS] += level;
    }
  }
  for (let step = 0; step < steps; step++) {
    hits[step + 1] += hits[step];
    for (let band = 0; band < BANDS; band++) sums[(step + 1) * BANDS + band] += sums[step * BANDS + band];
  }
  const inside = step => Math.max(0, Math.min(steps, Math.round(step)));
  /** Highest level of a band in a sixteenth note, 0–1. */
  const peak = (band, step) => step < 0 || step >= steps ? 0 : peaks[Math.floor(step) * BANDS + band];
  /** What the bands add up to between two beats: `{ sums, samples }`. */
  function balance(from, to) {
    const a = inside(from * STEPS), b = Math.max(a, inside(to * STEPS));
    return { sums: [0, 1, 2].map(band => sums[b * BANDS + band] - sums[a * BANDS + band]), samples: hits[b] - hits[a] };
  }
  const weigh = ({ sums: s, samples: n }) => n ? (s[0] + .5 * s[1] + .35 * s[2]) / n : 0;

  // Loudness against the loudest four bars of the mix.
  const bars = Math.max(1, Math.ceil(total / BAR)), perBar = Float32Array.from({ length: bars }, (_, bar) => weigh(balance(bar * BAR, (bar + 1) * BAR)));
  let top = 1e-6;
  for (let bar = 0; bar < bars; bar += 4) top = Math.max(top, weigh(balance(bar * BAR, (bar + 4) * BAR)));
  const swell = blur(perBar, 8);
  const loudness = (from, to) => clamp(weigh(balance(from, to)) / top);
  /** Loudness smoothed over about half a minute, 0–1. */
  function energy(at) {
    const place = clamp(beatAt(at) / BAR - .5, 0, bars - 1), i = Math.min(bars - 1, Math.floor(place));
    return clamp(mixOf(swell[i], swell[Math.min(bars - 1, i + 1)], place - i) / top);
  }

  const parts = partsOf(A, mix, beatAt), shares = colourMixes(parts.map(part => balance(beatAt(part.start), beatAt(part.end))));
  parts.forEach((part, i) => { part.shares = shares[i]; });
  return { total, bars: total / BAR, steps, duration: A.duration, timed: mix.pages.some(page => page.timed), beatAt, timeOf, peak, balance, loudness, energy, parts, partAt: at => startedAt(parts, at) };
}

/** The mix cut into stretches of `length` bars, counted afresh from the bar
 * nearest each track's start. What is left over at a track's end joins the last
 * stretch if it is under half a stretch, and is one of its own otherwise. */
export function stretchesOf(grid, length) {
  const { parts, total, timeOf, beatAt } = grid, out = [], size = length * BAR;
  const edges = parts.map((part, i) => i ? Math.min(total, Math.round(beatAt(part.start) / BAR) * BAR) : 0);
  edges.push(total);
  for (const part of parts) {
    const from = edges[part.index], to = edges[part.index + 1];
    if (!(to - from > 1e-6)) continue;          // shorter than half a bar: nothing to draw
    const count = Math.max(1, Math.round((to - from) / size));
    for (let i = 0; i < count; i++) {
      const a = from + i * size, b = i === count - 1 ? to : a + size;
      out.push({ index: out.length, part: part.index, first: i === 0, from: a, to: b, start: timeOf(a), end: timeOf(b), loud: grid.loudness(a, b) });
    }
  }
  return out;
}

/** The shortest of `choices` (in bars) that cuts the mix into at most `most` pieces. */
export const fewestBars = (grid, choices, most) => choices.find(bars => grid.bars / bars <= most) ?? choices.at(-1);

/** "8 BARS" or "1 BEAT", or the time they take in a mix without a steady beat. */
export function spanLabel(grid, bars) {
  if (!grid.timed) { const seconds = grid.duration / grid.bars * bars; return `${seconds < 3 ? seconds.toFixed(1) : Math.round(seconds)} S`; }
  const [count, word] = bars < 1 ? [bars * BAR, 'BEAT'] : [bars, 'BAR'];
  return `${count} ${word}${count === 1 ? '' : 'S'}`;
}

/** "CHAMBER 5 OF 20": which track is playing, in a picture's own word for one. */
export function countLabel(word, parts, index) {
  const tracks = parts.filter(part => part.number).length;
  if (!tracks) return `${word} ${index + 1} OF ${parts.length}`;
  return parts[index].number ? `${word} ${parts[index].number} OF ${tracks}` : 'INTRO';
}

/** The playing track, the one before it, and how far (0–1) a picture has gone over
 * from that one. It takes `seconds`, or less in a track that is too short for them. */
export function turnTo(grid, time, seconds) {
  const index = grid.partAt(time), { start, end } = grid.parts[index];
  return { index, before: Math.max(0, index - 1), share: index ? smooth((time - start) / Math.max(1e-6, Math.min(seconds, (end - start) * .8))) : 1 };
}
/** Numbers every track has of its own, on their way from the last track's to the
 * playing one's. `make(random)` returns them for one track. */
export function between({ index, before, share }, seed, make) {
  const from = make(randomFrom(seed + before * 17)), to = make(randomFrom(seed + index * 17));
  return to.map((value, i) => mixOf(from[i], value, share));
}
/** The same for a track's shares of the three colours. */
export const sharesAt = (grid, { index, before, share }) => grid.parts[index].shares.map((value, i) => mixOf(grid.parts[before].shares[i], value, share));

/** Rises over the last half minute of a mix, so the finished picture is seen at
 * its best before the video ends. */
export const finale = (duration, time) => smooth((time - duration + Math.min(30, duration * .1)) / Math.min(18, duration * .06));
