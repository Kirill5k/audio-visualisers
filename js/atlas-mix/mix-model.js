// How the Atlas Mix visualisers read a whole mix: the tracks its setlist describes,
// the tempo inside each one, the lines Seismic writes a track on and the turns
// Rings winds the mix into. Everything follows from the analysis and the setlist,
// so preview, seeking and export agree. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { once } from '../atlas-suite/suite-model.js';

export const SEISMIC_DEFAULTS = Object.freeze({ seismicSize: 54, seismicThickness: 2.5, seismicGlow: .3, seismicDot: 7, seismicFixed: false, seismicBars: 16 });
export const RINGS_DEFAULTS = Object.freeze({ ringSize: 100 });
/** `skyTurn`: minutes the sky takes to go round once. */
export const POLARIS_DEFAULTS = Object.freeze({ northernLights: true, lightsLevel: 100, skyTurn: 5, straightTimeline: false });
/** `gardenAhead`: whether stones that are still to come are outlined. */
export const GARDEN_DEFAULTS = Object.freeze({ gardenLines: 100, gardenAhead: false });
export const PLUME_DEFAULTS = Object.freeze({ plumeWidth: 100, plumeLines: 100 });
/** `seedWhole`: whether the whole flower is always in view. */
export const SEED_DEFAULTS = Object.freeze({ seedSize: 100, seedWhole: false });
/** `sandThrow`: how far the bass throws the grains. */
export const SAND_DEFAULTS = Object.freeze({ sandGrains: 100, sandThrow: 100, sandPlates: true });
/** `zodiacWhole`: whether every constellation so far is always in view. */
export const ZODIAC_DEFAULTS = Object.freeze({ zodiacStars: 100, zodiacLines: 100, zodiacWhole: false });
/** `poolCells`: size of the net of light; `poolShake`: how far a kick pulls it out of
 * its pattern; `poolRipples`: how high the rings are that follow. */
export const POOL_DEFAULTS = Object.freeze({ poolCells: 100, poolDepth: 100, poolShake: 100, poolRipples: 100 });
/** `rotoDepth`: how far the circles are off centre; `rotoTurn`: beats to one turn. */
export const ROTO_DEFAULTS = Object.freeze({ rotoDepth: 100, rotoLines: 100, rotoTurn: 8 });
/** `silkCrossing`: seconds a sound takes from one side to the other; `silkWaves`: every
 * thread draws the waveform of its part of the sound. */
export const SILK_DEFAULTS = Object.freeze({ silkWaves: false, silkWaveHeight: 100, silkFolds: 100, silkLines: 100, silkCrossing: 3 });
export const BPM_RANGE = Object.freeze({ min: 20, max: 400 });

const BANDS = 3;
const LONGEST_PAGE = 600;                 // seconds; longer tracks continue on another page
const FALLBACK_BEAT = .48, SLOWEST = 84, FASTEST = 168, USUAL_BPM = 125;
const BEATS_PER_TURN = 16, STEER_BEATS = 8;
export const ANGLES = 192;                // points per ring
const RINGS = 117;                        // about how many a finished disc holds

export const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };

/** Level (0–1) of one pulse band at a time: 0 low, 1 mid, 2 high. */
export function levelAt(A, band, time) {
  const at = time * A.levelRate, last = A.levels.length / BANDS - 1;
  if (!(at >= 0) || at > last) return 0;
  const i = Math.min(Math.floor(at), Math.max(0, last - 1)), t = Math.min(1, at - i);
  const a = A.levels[i * BANDS + band], b = last > 0 ? A.levels[(i + 1) * BANDS + band] : a;
  return (a + (b - a) * t) / 255;
}

/** The level of the bass, 0–1, without the tremble of its own waves: measured in
 * slices shorter than one of them, it goes up and down with almost every frame. */
const BELL = .02;                         // seconds
const bassOf = A => once(A, 'steady-bass', () => {
  const count = A.levels.length / BANDS, wide = Math.ceil(BELL * 3 * A.levelRate), bell = Array.from({ length: wide * 2 + 1 }, (_, i) => Math.exp(-.5 * ((i - wide) / (BELL * A.levelRate)) ** 2));
  const sum = bell.reduce((a, b) => a + b), bass = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let level = 0;
    for (let j = -wide; j <= wide; j++) if (i + j >= 0 && i + j < count) level += bell[j + wide] * A.levels[(i + j) * BANDS];
    bass[i] = level / sum / 255;
  }
  return bass;
});
export function bassAt(A, time) {
  const bass = bassOf(A), at = time * A.levelRate, last = bass.length - 1;
  if (!(at >= 0) || at > last) return 0;
  const i = Math.floor(at);
  return bass[i] + (bass[Math.min(last, i + 1)] - bass[i]) * (at - i);
}

/** The sound as something soft can follow it, three values for every fiftieth of a
 * second: the bass and the mids, where each kick swells and sinks over a tenth of a
 * second or two, and the jolt, which is what is new in the bass. A kick after a quiet
 * moment gives a strong one that dies away within half a second or so, a bass note
 * that goes on and on gives none. */
export const SOFT_RATE = 50, SOFT = 3;
const SOFT_BELLS = [.072, .04], SOFT_GAIN = [1.25, 1];
const USUAL = 1, JOLT = 2.2, SETTLE = .2; // seconds the bass is compared with, strength, seconds to lose two thirds
export const softLevels = A => once(A, 'soft-levels', () => {
  const samples = A.levels.length / BANDS, count = Math.ceil(A.duration * SOFT_RATE) + 2, out = new Float32Array(count * SOFT);
  SOFT_BELLS.forEach((width, band) => {
    const wide = Math.ceil(width * 3 * A.levelRate), step = A.levelRate / SOFT_RATE;
    for (let i = 0; i < count; i++) {
      const middle = i * step;
      let sum = 0, weight = 0;
      for (let k = Math.ceil(middle - wide); k <= middle + wide; k++) {
        const share = Math.exp(-.5 * ((k - middle) / (width * A.levelRate)) ** 2);
        weight += share;
        if (k >= 0 && k < samples) sum += share * A.levels[k * BANDS + band];
      }
      out[i * SOFT + band] = Math.min(1, SOFT_GAIN[band] * sum / weight / 255);
    }
  });
  const before = USUAL * SOFT_RATE, keep = Math.exp(-1 / SETTLE / SOFT_RATE), jolts = new Float32Array(count);
  let sum = 0, jolt = 0;
  for (let i = 0; i < count; i++) {
    const level = out[i * SOFT];
    jolts[i] = jolt = Math.max(clamp(JOLT * (level - sum / before)), jolt * keep);
    sum += level - (i >= before ? out[(i - before) * SOFT] : 0);
  }
  for (let i = 0; i < count; i++) out[i * SOFT + 2] = (jolts[Math.max(0, i - 1)] + 2 * jolts[i] + jolts[Math.min(count - 1, i + 1)]) / 4;
  return out;
});
/** The soft bass at a time, 0–1. */
export function swellAt(A, time) {
  const list = softLevels(A), at = clamp(time * SOFT_RATE, 0, list.length / SOFT - 2), i = Math.floor(at);
  return list[i * SOFT] + (list[(i + 1) * SOFT] - list[i * SOFT]) * (at - i);
}

/** The mix split at its track starts. Audio before the first start is an
 * untitled chapter 0; without a setlist the whole mix is one. */
export function chaptersOf(setlist, duration) {
  const starts = (setlist || []).filter(entry => entry.time >= 0 && entry.time < duration);
  const chapters = starts.map((entry, i) => ({
    number: i + 1, title: entry.title, start: entry.time, end: starts[i + 1]?.time ?? duration,
  }));
  if (!starts.length || starts[0].time > 0) chapters.unshift({ number: 0, title: '', start: 0, end: starts[0]?.time ?? duration });
  return chapters.map((chapter, index) => ({ ...chapter, index }));
}

/** Tempo of a stretch of the mix, from how its onsets repeat. The beat length is
 * found over a minute and then sharpened against ever longer distances, so lines
 * many bars apart still line up. `phase` is the time of a beat; `confidence`
 * (0–1) is how strongly the onsets repeat every four beats. With a known `bpm`
 * only the phase is looked for. */
export function estimateBeat(A, from, to, bpm = null) {
  const rate = A.levelRate, levels = A.levels, total = levels.length / BANDS;
  const first = clamp(Math.floor(from * rate), 0, total), count = clamp(Math.ceil(to * rate), first, total) - first;
  const none = bpm ? { beat: 60 / bpm, phase: from, confidence: 1 } : { beat: FALLBACK_BEAT, phase: from, confidence: 0 };
  if (count < rate * 8) return none;
  const onsets = new Float32Array(count), kicks = new Float32Array(count);
  let mean = 0;
  for (let i = 1; i < count; i++) {
    const k = (first + i) * BANDS, rise = band => Math.max(0, levels[k + band] - levels[k + band - BANDS]) / 255;
    onsets[i] = rise(0) + .35 * rise(1) + .25 * rise(2);
    // A kick rises in every band at once, unlike an off-beat hat or bass note.
    const near = band => Math.max(rise(band), i > 1 ? (levels[k + band - BANDS] - levels[k + band - BANDS * 2]) / 255 : 0, i < count - 1 ? (levels[k + band + BANDS] - levels[k + band]) / 255 : 0);
    kicks[i] = rise(0) * near(1) * near(2);
    mean += onsets[i] / count;
  }
  if (bpm) return { ...none, phase: kickPhase(kicks, 60 / bpm * rate, first) / rate };
  // Widened slightly, so a beat that falls between two samples still counts.
  const signal = new Float32Array(count);
  for (let i = 0; i < count; i++) signal[i] = .5 * onsets[i] + .25 * ((onsets[i - 1] || 0) + (onsets[i + 1] || 0)) - mean;
  const repeat = (lag, begin = 0, end = count) => {
    let sum = 0;
    for (let i = begin + lag; i < end; i++) sum += signal[i] * signal[i - lag];
    return sum / Math.max(1, end - begin - lag);
  };

  const shortest = 60 / FASTEST * rate, longest = 60 / SLOWEST * rate;
  const size = Math.min(count, Math.round(60 * rate)), begin = (count - size) >> 1, power = repeat(0, begin, begin + size);
  if (!(power > 1e-7)) return none;
  const reach = Math.min(size >> 1, Math.ceil(longest * 8) + 1), curve = new Float32Array(reach + 1);
  for (let lag = Math.floor(shortest); lag <= reach; lag++) curve[lag] = repeat(lag, begin, begin + size) / power;
  const at = lag => { const i = Math.floor(lag); return i >= reach ? 0 : curve[i] + (curve[i + 1] - curve[i]) * (lag - i); };
  let beat = 0, best = 0;
  // Three and six beats matter as much as four: without them, three quarters of
  // a slow beat would pass for a beat near the usual tempo.
  for (let lag = shortest; lag <= longest; lag += .125) {
    const octaves = Math.log2(60 * rate / lag / USUAL_BPM);
    const score = [1, 2, 3, 4, 6, 8].reduce((sum, beats) => sum + at(lag * beats), 0) * Math.exp(-.5 * (octaves / .4) ** 2);
    if (score > best) { best = score; beat = lag; }
  }
  if (!beat) return none;
  const confidence = clamp(at(beat * 4));
  for (let beats = 8; beats <= 256 && beats * beat < count * .6; beats *= 2) {
    const expected = beats * beat, slack = Math.max(2, Math.round(beat * .08)), centre = Math.round(expected);
    const values = [];
    for (let lag = centre - slack; lag <= centre + slack; lag++) values.push(repeat(lag));
    const peak = values.indexOf(Math.max(...values));
    // A maximum on the rim, or a weak one, says nothing about this distance.
    if (peak === 0 || peak === values.length - 1 || values[peak] < power * confidence * .35) continue;
    const a = values[peak - 1], b = values[peak], c = values[peak + 1], bend = a - 2 * b + c;
    beat = (centre - slack + peak + (bend < 0 ? .5 * (a - c) / bend : 0)) / beats;
  }

  return { beat: beat / rate, phase: kickPhase(kicks, beat, first) / rate, confidence };
}

/** Where in the beat the kicks fall: the position of a beat, in level samples. */
function kickPhase(kicks, beat, first) {
  const slots = 48, fold = new Float32Array(slots);
  for (let i = 1; i < kicks.length; i++) fold[Math.floor((i / beat % 1) * slots) % slots] += kicks[i];
  let slot = 0, most = -1;
  for (let i = 0; i < slots; i++) {
    const value = 3 * fold[i] + 2 * (fold[(i + 1) % slots] + fold[(i + slots - 1) % slots]) + fold[(i + 2) % slots] + fold[(i + slots - 2) % slots];
    if (value > most) { most = value; slot = i; }
  }
  return first + (slot + .5) / slots * beat;
}

/** One page per track, each with its own tempo. A page whose onsets don't settle
 * on a tempo, such as an ambient intro, borrows its nearest neighbour's. A `bpm`
 * that was entered by hand replaces the tempo of every page. */
export function pagesOf(A, setlist, bpm = null) {
  bpm = Number.isFinite(bpm) ? clamp(bpm, BPM_RANGE.min, BPM_RANGE.max) : null;
  const chapters = chaptersOf(setlist, A.duration);
  // `shape` leaves the titles out: typing one changes no bar, so nothing that is
  // only counted in bars has to be worked out again.
  const shape = `${A.duration}|${bpm ?? 'auto'}|${chapters.map(chapter => `${chapter.number}:${chapter.start}`).join(',')}`;
  const key = `${shape}|${chapters.map(chapter => chapter.title).join('\u0001')}`;
  const kept = A.store.get('mix');
  if (kept?.key === key) return kept;
  const pages = [];
  for (const chapter of chapters) {
    const length = chapter.end - chapter.start, parts = Math.max(1, Math.ceil(length / LONGEST_PAGE));
    for (let part = 0; part < parts; part++) {
      const start = chapter.start + length * part / parts, end = part === parts - 1 ? chapter.end : chapter.start + length * (part + 1) / parts;
      const name = `beat:${start}:${end}:${bpm ?? 'auto'}`;
      if (!A.store.has(name)) A.store.set(name, estimateBeat(A, start, end, bpm));
      pages.push({ index: pages.length, chapter: chapter.index, start, end, tempo: A.store.get(name) });
    }
  }
  const steady = pages.filter(page => page.tempo.confidence >= .12);
  for (const page of pages) {
    const source = steady.reduce((best, other) => !best || Math.abs(other.index - page.index) < Math.abs(best.index - page.index) ? other : best, null);
    page.timed = Boolean(source);
    page.beat = (source || page).tempo.beat;
    page.phase = source === page || !source ? page.tempo.phase : page.start;
  }
  const mix = { key, shape, bpm, chapters, pages, titled: chapters.some(chapter => chapter.number > 0), tracks: chapters.at(-1).number };
  A.store.set('mix', mix);
  return mix;
}

/** Index of the last item that has started. */
export function startedAt(items, time) {
  let low = 0, high = items.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (items[middle].start <= time) low = middle; else high = middle - 1; }
  return low;
}

// ── Long titles ──────────────────────────────────────────────────────────────

const TITLE_SPEED = 60, TITLE_REST = 5, TITLE_EASE = .6, TITLE_GAP = 90;

/** How far a title of `width` has moved to the left `since` seconds after it
 * appeared. One that fits its `room` stays put. A longer one rests, then runs
 * once round until its next copy, `gap` behind it, stands where it began. */
export function titleScroll(since, width, room) {
  if (!(width > room)) return { offset: 0, gap: 0 };
  // At 1080p and 60 fps the speed is exactly one pixel per frame.
  const distance = width + TITLE_GAP, run = distance / TITLE_SPEED + TITLE_EASE, t = Math.max(0, since) % (TITLE_REST + run) - TITLE_REST;
  const eased = seconds => TITLE_SPEED * seconds * seconds / (2 * TITLE_EASE);
  const offset = t <= 0 ? 0 : t < TITLE_EASE ? eased(t) : t > run - TITLE_EASE ? distance - eased(run - t) : TITLE_SPEED * (t - TITLE_EASE / 2);
  return { offset, gap: TITLE_GAP };
}

// ── Seismic ──────────────────────────────────────────────────────────────────

/** How a page is ruled. The waveform size decides how many lines fit; a line then
 * holds the fewest whole bars that let the track end on its own page, so every
 * page is full whatever the track's length. */
export function ruling(page, height, size) {
  const length = page.end - page.start, bar = page.beat * 4, bars = length / bar;
  const fit = Math.max(1, Math.floor(height / size)), rowsFor = perLine => Math.max(1, Math.ceil(bars / perLine - .02));
  let perLine = 1;
  while (rowsFor(perLine) > fit) perLine += perLine < 2 ? 1 : perLine < 4 ? 2 : 4;
  const rows = rowsFor(perLine);
  return { rows, bars: perLine, span: perLine * bar, pitch: Math.min(height / rows, size * 1.7) };
}

/** The same for lines that all hold `bars` bars. A track with more lines than fit
 * at the waveform size is shared evenly between pages, cut only at line ends.
 * Lines keep one pitch through the whole mix, set by its fullest page. */
export function fixedPages(A, mix, height, size, bars) {
  const kept = A.store.get('fixed'), key = `${mix.shape}|${height}|${size}|${bars}`;
  if (kept?.key === key) return kept.pages;
  const fit = Math.max(1, Math.floor(height / size)), pages = [];
  for (const chapter of mix.chapters) {
    const parts = mix.pages.filter(page => page.chapter === chapter.index);
    let start = chapter.start;
    for (const part of parts) {
      const { beat, timed } = part, span = beat * 4 * bars, linesTo = end => Math.max(1, Math.ceil((end - start) / span - .02));
      // A long track changes tempo between its parts; it does so at a line's end.
      let lines = Math.max(1, Math.round((part.end - start) / span)), end = start + lines * span;
      if (part === parts.at(-1) || end > chapter.end - span * .02) { end = chapter.end; lines = linesTo(end); }
      const share = Math.ceil(lines / Math.ceil(lines / fit));
      for (let first = 0; first < lines; first += share) {
        const rows = Math.min(share, lines - first);
        pages.push({ index: pages.length, chapter: chapter.index, start: start + first * span, end: first + rows === lines ? end : start + (first + rows) * span, beat, timed, rows, bars, span });
      }
      if (end === chapter.end) break;
      start = end;
    }
  }
  const most = Math.max(...pages.map(page => page.rows)), pitch = Math.min(height / most, size * 1.7);
  for (const page of pages) { page.pitch = pitch; page.most = most; }
  A.store.set('fixed', { key, pages });
  return pages;
}

/** The columns of one line that are complete by `until`: the highest level of
 * each band in every column, written to `out[band]`. Column edges are fixed to
 * the line's start, so a line never shimmers while it is being drawn. */
export function lineLevels(A, start, span, until, columns, out) {
  const step = span / columns, filled = clamp(Math.floor((until - start) / step + 1e-6), 0, columns);
  const last = A.levels.length / BANDS;
  for (let column = 0; column < filled; column++) {
    const a = Math.max(0, Math.floor((start + column * step) * A.levelRate)), b = Math.max(a + 1, Math.floor((start + (column + 1) * step) * A.levelRate));
    for (let band = 0; band < BANDS; band++) {
      let peak = 0;
      for (let i = a; i < b && i < last; i++) { const value = A.levels[i * BANDS + band]; if (value > peak) peak = value; }
      out[band][column] = peak / 255;
    }
  }
  return filled;
}

/** Average level of the mix in `count` equal slices, 0–1. */
export function mixProfile(A, count) {
  const bars = new Float32Array(count);
  let top = 0;
  for (let bar = 0; bar < count; bar++) {
    const a = Math.floor(bar / count * A.frames), b = Math.max(a + 1, Math.floor((bar + 1) / count * A.frames));
    let sum = 0;
    for (let i = a; i < b && i < A.frames; i++) sum += 10 ** (A.rms[i] / 10);
    bars[bar] = Math.sqrt(sum / (b - a));
    top = Math.max(top, bars[bar]);
  }
  if (top > 1e-5) for (let bar = 0; bar < count; bar++) bars[bar] = (bars[bar] / top) ** 1.5; else bars.fill(0);
  return bars;
}

// ── Rings ────────────────────────────────────────────────────────────────────

/** Beats played since the mix's first beat. Each page counts at its own tempo.
 * Where two pages' beats don't meet exactly, the count steers onto the new beat
 * over a couple of bars, so the pen never jumps and kicks keep their angle. */
export function createBeatClock(pages) {
  const parts = [];
  for (const page of pages) {
    const { beat, phase, start, end } = page, free = time => (time - phase) / beat;
    // The disc begins on the first beat; the pen waits there for it.
    if (!parts.length) { parts.push({ start, beat, phase, offset: 0, error: 0, steer: 1 }); continue; }
    const previous = parts.at(-1), arrived = read(previous, start), offset = Math.round(arrived - free(start));
    parts.push({ start, beat, phase, offset, error: free(start) + offset - arrived, steer: Math.min(STEER_BEATS * beat, (end - start) / 2) || 1 });
  }
  function read(part, time) {
    return (time - part.phase) / part.beat + part.offset - part.error * (1 - smooth((time - part.start) / part.steer));
  }
  return time => Math.max(0, read(parts[startedAt(parts, time)], time));
}

/** The whole mix wound into rings. The pen turns once every sixteen beats; a
 * longer mix puts more turns into each ring rather than drawing thinner ones.
 * Radii run from 0 to 1; louder passages grow wider rings. `outline` is a ring's
 * shape at the edges between its angles, closed. */
export function windRings(A, mix) {
  const kept = A.store.get('rings');
  if (kept?.key === mix.shape) return kept;
  const beats = createBeatClock(mix.pages), turns = Math.max(1e-6, beats(A.duration) / BEATS_PER_TURN);
  const per = Math.max(1, Math.round(turns / RINGS)), count = Math.max(1, Math.ceil(turns / per - 1e-6));
  const rings = Array.from({ length: count }, () => ({ shape: new Float32Array(ANGLES), hits: new Uint16Array(ANGLES), sums: [0, 0, 0], samples: 0, time: 0 }));
  const total = A.levels.length / BANDS;
  const balance = mix.chapters.map(() => ({ sums: [0, 0, 0], samples: 0 }));
  let chapter = 0;
  for (let i = 0; i < total; i++) {
    const time = i / A.levelRate, turn = beats(time) / BEATS_PER_TURN, ring = rings[Math.min(count - 1, Math.floor(turn / per))];
    while (chapter < mix.chapters.length - 1 && mix.chapters[chapter + 1].start <= time) chapter++;
    const angle = Math.min(ANGLES - 1, Math.floor((turn - Math.floor(turn)) * ANGLES));
    ring.shape[angle] += A.levels[i * BANDS] / 255; ring.hits[angle]++;
    ring.samples++; ring.time += time; balance[chapter].samples++;
    for (let band = 0; band < BANDS; band++) {
      const value = A.levels[i * BANDS + band] / 255;
      ring.sums[band] += value; balance[chapter].sums[band] += value;
    }
  }
  let widths = 0, loudest = 1e-6;
  for (const ring of rings) {
    let sum = 0, reached = 0;
    for (let angle = 0; angle < ANGLES; angle++) if (ring.hits[angle]) { ring.shape[angle] /= ring.hits[angle]; sum += ring.shape[angle]; reached++; }
    // An unfinished last ring lies flat where the mix has already ended.
    const mean = reached ? sum / reached : 0;
    for (let angle = 0; angle < ANGLES; angle++) ring.shape[angle] = ring.hits[angle] ? ring.shape[angle] - mean : 0;
    ring.loud = ring.samples ? (ring.sums[0] + .4 * ring.sums[1]) / ring.samples : 0;
    ring.width = .3 + ring.loud;
    ring.chapter = startedAt(mix.chapters, ring.samples ? ring.time / ring.samples : 0);
    widths += ring.width; loudest = Math.max(loudest, ring.loud);
  }
  let radius = 0;
  const mixes = colourMixes(mix.titled ? balance : rings);
  const wound = rings.map((ring, i) => {
    const inner = radius;
    radius += ring.width / widths;
    return {
      shape: ring.shape, outline: Float32Array.from({ length: ANGLES + 1 }, (_, i) => (ring.shape[i % ANGLES] + ring.shape[(i + 1) % ANGLES]) / 2), inner, outer: radius, loud: ring.loud / loudest, chapter: ring.chapter,
      first: i > 0 && rings[i - 1].chapter !== ring.chapter, mix: mixes[mix.titled ? ring.chapter : i],
    };
  });
  const result = { key: mix.shape, per, count, turns, beats, rings: wound, chapterMixes: mix.titled ? mixes : null };
  A.store.set('rings', result);
  return result;
}

/** Shares of the low, mid and high colours for each stretch: what stands out in
 * it compared with the rest of the mix. */
export function colourMixes(stretches) {
  const ratios = stretches.map(({ sums, samples }) => samples && sums[0] + sums[1] + sums[2] > 1e-6
    ? [Math.log((sums[1] + .01 * samples) / (sums[0] + .01 * samples)), Math.log((sums[2] + .01 * samples) / (sums[0] + .01 * samples))] : null);
  const known = ratios.filter(Boolean);
  const spread = [0, 1].map(k => {
    const mean = known.reduce((sum, ratio) => sum + ratio[k], 0) / Math.max(1, known.length);
    return { mean, deviation: Math.max(.08, Math.sqrt(known.reduce((sum, ratio) => sum + (ratio[k] - mean) ** 2, 0) / Math.max(1, known.length))) };
  });
  return ratios.map(ratio => {
    if (!ratio) return [1, 0, 0];
    const weights = [Math.exp(.5), ...ratio.map((value, k) => Math.exp(1.7 * clamp((value - spread[k].mean) / spread[k].deviation, -2, 2)))];
    const sum = weights[0] + weights[1] + weights[2];
    return weights.map(weight => weight / sum);
  });
}

/** `[r, g, b]` for a mix of the palette's three band colours. */
export const blend = (shares, bands) => [0, 1, 2].map(k => shares[0] * bands[0][k] + shares[1] * bands[1][k] + shares[2] * bands[2][k]);
export const cssOf = color => `rgb(${color.map(value => Math.round(clamp(value) * 255)).join(',')})`;
