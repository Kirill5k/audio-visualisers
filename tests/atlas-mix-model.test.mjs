import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chaptersOf, estimateBeat, pagesOf, startedAt, ruling, fixedPages, lineLevels, levelAt, mixProfile, createBeatClock, windRings, colourMixes,
  SEISMIC_DEFAULTS, ANGLES, titleScroll,
} from '../js/atlas-suite/mix-model.js';
import { analyseSuite, packLevels, LEVEL_RATE } from '../js/atlas-suite/suite-analysis-core.js';

const close = (actual, expected, tolerance, message = 'value') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

/** Levels of a mix whose tracks each have a tempo: a kick in every band on the
 * beat, and a hat and bass note halfway between. */
function mix(tracks, rate = 125) {
  const duration = tracks.reduce((sum, track) => sum + track.seconds, 0), count = Math.round(duration * rate);
  const levels = new Uint8Array(count * 3);
  let start = 0;
  for (const { seconds, bpm, offset = 0, quiet = false } of tracks) {
    const beat = 60 / bpm;
    for (let i = Math.round(start * rate); i < Math.min(count, Math.round((start + seconds) * rate)); i++) {
      if (quiet) { levels.set([12, 12, 12], i * 3); continue; }
      const phase = (((i / rate - start - offset) / beat) % 1 + 1) % 1, half = (phase + .5) % 1;
      const hit = Math.exp(-phase * 6), off = Math.exp(-half * 9);
      levels[i * 3] = 230 * Math.max(hit, .7 * off); levels[i * 3 + 1] = 200 * hit; levels[i * 3 + 2] = 210 * Math.max(.6 * hit, off);
    }
    start += seconds;
  }
  const frames = Math.floor(duration * 50) + 1;
  return { duration, levels, levelRate: rate, frames, rms: new Float32Array(frames).fill(-12), store: new Map() };
}
const setlist = tracks => { let time = 0; return tracks.map((track, i) => { const entry = { time, title: `Track ${i + 1}` }; time += track.seconds; return entry; }); };

test('the setlist splits the mix into chapters, with an untitled one before a late start', () => {
  assert.deepEqual(chaptersOf([], 60), [{ number: 0, title: '', start: 0, end: 60, index: 0 }]);
  const chapters = chaptersOf([{ time: 10, title: 'A' }, { time: 40, title: 'B' }, { time: 90, title: 'late' }], 60);
  assert.deepEqual(chapters.map(({ number, title, start, end }) => [number, title, start, end]), [[0, '', 0, 10], [1, 'A', 10, 40], [2, 'B', 40, 60]]);
  assert.equal(startedAt(chapters, 9.99), 0);
  assert.equal(startedAt(chapters, 10), 1);
  assert.equal(startedAt(chapters, 1000), 2);
});

test('the tempo of a track is found precisely, whatever its fractional BPM and first beat', () => {
  for (const [bpm, offset] of [[125, 0], [121.37, .2], [128.6, .31], [98.2, .05], [140, .1]]) {
    const A = mix([{ seconds: 240, bpm, offset }]), found = estimateBeat(A, 0, 240), beat = 60 / bpm;
    close(60 / found.beat, bpm, .02, 'BPM');
    const early = ((found.phase - offset) / beat % 1 + 1.5) % 1 - .5;
    close(early, 0, .06, `kick phase at ${bpm} BPM`);
    assert.ok(found.confidence > .5);
  }
});

test('silence, steady noise floors and very short stretches have no tempo of their own', () => {
  const A = mix([{ seconds: 30, bpm: 120, quiet: true }]);
  assert.equal(estimateBeat(A, 0, 30).confidence, 0);
  assert.equal(estimateBeat(mix([{ seconds: 5, bpm: 120 }]), 0, 5).confidence, 0);
  assert.ok(estimateBeat(A, 0, 30).beat > 0);
});

test('each track keeps its own tempo and a beatless one borrows its neighbour’s', () => {
  const tracks = [{ seconds: 60, bpm: 122, quiet: true }, { seconds: 200, bpm: 122 }, { seconds: 220, bpm: 126.4 }];
  const A = mix(tracks), { pages, titled } = pagesOf(A, setlist(tracks));
  assert.equal(titled, true);
  assert.deepEqual(pages.map(page => page.timed), [true, true, true]);
  close(60 / pages[0].beat, 122, .03); close(60 / pages[1].beat, 122, .03); close(60 / pages[2].beat, 126.4, .03);
  assert.equal(pagesOf(A, setlist(tracks)), pagesOf(A, setlist(tracks)), 'measured once');
});

test('long tracks and mixes without a setlist continue on further pages that meet exactly', () => {
  const A = mix([{ seconds: 1500, bpm: 125 }]), { pages, titled } = pagesOf(A, []);
  assert.equal(titled, false);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].start, 0);
  assert.equal(pages.at(-1).end, A.duration);
  for (let i = 1; i < pages.length; i++) assert.equal(pages[i].start, pages[i - 1].end);
});

test('a page always holds its whole track in whole bars, at every waveform size', () => {
  for (const seconds of [8, 31, 95, 216, 360, 492, 600]) for (let size = 28; size <= 140; size += 7) {
    const page = { start: 100, end: 100 + seconds, beat: .48 }, rows = ruling(page, 772, size);
    assert.ok(Number.isInteger(rows.bars) && rows.bars >= 1);
    assert.ok(rows.rows * rows.span >= seconds - rows.span * .021, `${seconds} s at ${size} px fits`);
    assert.ok((rows.rows - 1) * rows.span < seconds, 'no empty line');
    assert.ok(rows.rows * rows.pitch <= 772.001, 'inside the page');
    assert.ok(rows.pitch >= size - .001, 'lines never crowd below the waveform size');
  }
  const at = size => ruling({ start: 0, end: 360, beat: .48 }, 772, size).rows;
  assert.ok(at(30) > at(SEISMIC_DEFAULTS.seismicSize) && at(SEISMIC_DEFAULTS.seismicSize) > at(120), 'smaller waveforms give more lines');
});

test('fixed lines hold the same number of bars on every page, and only a track’s last line may be cut short', () => {
  const tracks = [{ seconds: 212, bpm: 124 }, { seconds: 431, bpm: 126.5 }, { seconds: 1390, bpm: 122 }, { seconds: 20, bpm: 128 }, { seconds: 300, bpm: 128 }];
  const A = mix(tracks), read = pagesOf(A, setlist(tracks));
  for (const bars of [4, 16, 32, 64]) for (const size of [28, 54, 140]) {
    const pages = fixedPages(A, read, 772, size, bars), fit = Math.floor(772 / size);
    assert.equal(pages[0].start, 0);
    assert.equal(pages.at(-1).end, A.duration);
    assert.equal(new Set(pages.map(page => page.pitch)).size, 1, 'one pitch for the whole mix');
    assert.ok(pages[0].pitch >= size - .001 && pages[0].most * pages[0].pitch <= 772.001);
    pages.forEach((page, i) => {
      assert.equal(page.index, i);
      if (i) close(page.start, pages[i - 1].end, 1e-9, 'pages meet');
      assert.equal(page.bars, bars);
      close(page.span, bars * 4 * page.beat, 1e-9, 'line length');
      assert.ok(page.rows >= 1 && page.rows <= fit);
      const lines = (page.end - page.start) / page.span;
      assert.ok(lines > page.rows - 1 && lines <= page.rows + .021);
      const chapter = read.chapters[page.chapter];
      if (page.end !== chapter.end) close(lines, page.rows, 1e-6, 'cut at a line’s end');
      assert.ok(page.start >= chapter.start - 1e-9 && page.end <= chapter.end + 1e-9, 'a page belongs to one track');
    });
    assert.deepEqual([...new Set(pages.map(page => page.chapter))], read.chapters.map(chapter => chapter.index));
  }
  // An ordinary track stays on one page; pages of a longer one are about as full as each other.
  const usual = fixedPages(A, read, 772, 54, 16);
  assert.equal(usual.filter(page => page.chapter === 0).length, 1);
  const dense = fixedPages(A, read, 772, 54, 8).filter(page => page.chapter === 1);
  assert.ok(dense.length === 3 || dense.length === 2);
  assert.ok(Math.max(...dense.map(page => page.rows)) - Math.min(...dense.map(page => page.rows)) <= dense.length);
  assert.equal(fixedPages(A, read, 772, 54, 16), fixedPages(A, read, 772, 54, 16), 'worked out once');
});

test('a line being written only ever gains columns, which never change afterwards', () => {
  const A = mix([{ seconds: 60, bpm: 125 }]), make = () => [0, 1, 2].map(() => new Float32Array(800));
  const whole = make(), part = make();
  assert.equal(lineLevels(A, 10, 15.36, 25.36, 800, whole), 800);
  let before = 0;
  for (let time = 10; time <= 25.36; time += .37) {
    const filled = lineLevels(A, 10, 15.36, time, 800, part);
    assert.ok(filled >= before);
    before = filled;
    for (let i = 0; i < filled; i++) assert.equal(part[0][i], whole[0][i]);
  }
  assert.equal(lineLevels(A, 10, 15.36, 5, 800, part), 0);
  assert.ok(whole.every(band => band.every(value => value >= 0 && value <= 1)));
  assert.equal(levelAt(A, 0, -1), 0);
  assert.equal(levelAt(A, 0, 1e6), 0);
});

test('the beat clock never jumps or runs backwards, and each track’s kicks return to whole beats', () => {
  const tracks = [{ seconds: 200, bpm: 122, offset: .1 }, { seconds: 200, bpm: 124.7, offset: .33 }, { seconds: 200, bpm: 127.1, offset: .21 }];
  const A = mix(tracks), { pages } = pagesOf(A, setlist(tracks)), beats = createBeatClock(pages);
  assert.equal(beats(0), 0);
  let previous = 0;
  for (let time = 0; time <= A.duration; time += 1 / 60) {
    const now = beats(time);
    assert.ok(now >= previous - 1e-9, `backwards at ${time}`);
    assert.ok(now - previous < .06, `jump at ${time}`);
    previous = now;
  }
  let start = 0;
  for (const { seconds, bpm, offset } of tracks) {
    for (const beat of [40, 200, 380]) { const at = beats(start + offset + beat * 60 / bpm); close(at - Math.round(at), 0, .08, `beat ${beat}`); }
    start += seconds;
  }
});

test('the rings cover the mix once, inside out, and a longer mix fills rings rather than adding them', () => {
  for (const seconds of [420, 4320, 7200]) {
    const tracks = Array.from({ length: seconds > 1000 ? 20 : 2 }, (_, i, all) => ({ seconds: seconds / (seconds > 1000 ? 20 : 2), bpm: 121 + i * .35 }));
    const A = mix(tracks), wound = windRings(A, pagesOf(A, setlist(tracks))), { rings } = wound;
    assert.equal(rings.length, wound.count);
    assert.ok(wound.count >= 40 && wound.count <= 175, `${wound.count} rings`);
    assert.equal(rings[0].inner, 0);
    close(rings.at(-1).outer, 1, 1e-6);
    for (let i = 1; i < rings.length; i++) { assert.equal(rings[i].inner, rings[i - 1].outer); assert.ok(rings[i].outer > rings[i].inner); assert.ok(rings[i].chapter >= rings[i - 1].chapter); }
    assert.equal(rings.filter(ring => ring.first).length, tracks.length - 1, 'one bright ring per track change');
    assert.equal(wound.chapterMixes.length, tracks.length);
    for (const ring of rings) { assert.equal(ring.shape.length, ANGLES); assert.ok(ring.shape.every(Number.isFinite)); close(ring.mix[0] + ring.mix[1] + ring.mix[2], 1, 1e-9); }
    assert.ok(wound.beats(A.duration) / 16 / wound.per <= wound.count + 1e-6);
  }
});

test('kicks line up around a ring even when the ring averages many turns', () => {
  const tracks = Array.from({ length: 20 }, (_, i) => ({ seconds: 360, bpm: 121 + i * .35, offset: (i * .07) % .4 }));
  const A = mix(tracks), { rings, per } = windRings(A, pagesOf(A, setlist(tracks)));
  assert.ok(per >= 7);
  const step = ANGLES / 16;
  let aligned = 0;
  for (const ring of rings) {
    let on = 0, off = 0;
    for (let beat = 0; beat < 16; beat++) { on += Math.max(ring.shape[beat * step], ring.shape[beat * step + 1]); off += ring.shape[beat * step + 3]; }
    if (on / 16 > off / 16 + .15) aligned++;
  }
  assert.ok(aligned / rings.length > .9, `${aligned} of ${rings.length} rings peak on the beat`);
});

test('colours follow what stands out in each track', () => {
  const [low, mid, high] = colourMixes([
    { sums: [60, 20, 20], samples: 100 }, { sums: [30, 60, 20], samples: 100 }, { sums: [30, 20, 60], samples: 100 },
  ]);
  assert.ok(low[0] > low[1] && low[0] > low[2]);
  assert.ok(mid[1] > mid[0] && mid[1] > mid[2]);
  assert.ok(high[2] > high[0] && high[2] > high[1]);
  assert.deepEqual(colourMixes([{ sums: [0, 0, 0], samples: 0 }]), [[1, 0, 0]]);
});

test('silent and very short audio stay finite everywhere', () => {
  for (const samples of [100, 48000, 48000 * 12]) {
    const A = { ...analyseSuite([new Float32Array(samples)], 48000), store: new Map() };
    assert.ok(A.levels.every(value => value === 0));
    const read = pagesOf(A, []), wound = windRings(A, read);
    assert.ok(read.pages.every(page => page.beat > 0 && !page.timed));
    assert.ok(wound.rings.every(ring => [ring.inner, ring.outer, ring.loud, ...ring.mix, ...ring.shape].every(Number.isFinite)));
    assert.ok(mixProfile(A, 200).every(value => value === 0));
    assert.ok(Number.isFinite(wound.beats(A.duration)));
  }
});

test('the analysis measures low, mid and high pulse levels where they sound', () => {
  const rate = 48000, tone = (hz, from, to) => i => i / rate >= from && i / rate < to ? .5 * Math.sin(2 * Math.PI * hz * i / rate) : 0;
  const parts = [tone(70, 0, 1), tone(500, 1, 2), tone(9000, 2, 3)];
  const A = analyseSuite([Float32Array.from({ length: rate * 3 }, (_, i) => parts.reduce((sum, part) => sum + part(i), 0))], rate);
  assert.equal(A.levelRate, LEVEL_RATE);
  assert.equal(A.levels.length, 3 * LEVEL_RATE * 3);
  [.5, 1.5, 2.5].forEach((time, band) => {
    for (let other = 0; other < 3; other++) {
      const level = levelAt(A, other, time);
      if (other === band) assert.ok(level > .8, `band ${band} sounds`); else assert.ok(level < .1, `band ${other} is quiet at ${time}`);
    }
  });
  assert.deepEqual([...packLevels([Float32Array.of(0, .5, 1), Float32Array.of(0, 0, 0)])].filter((_, i) => i % 2), [0, 0, 0]);
});

test('an entered BPM sets every page’s bars while the kicks still set where they begin', () => {
  const tracks = [{ seconds: 200, bpm: 124, offset: .1 }, { seconds: 60, bpm: 124, quiet: true }, { seconds: 220, bpm: 124, offset: .3 }];
  const A = mix(tracks), list = setlist(tracks), detected = pagesOf(A, list), entered = pagesOf(A, list, 124), beat = 60 / 124;
  assert.equal(detected.bpm, null);
  assert.equal(entered.bpm, 124);
  assert.notEqual(entered.key, detected.key);
  for (const page of entered.pages) { assert.equal(page.beat, beat); assert.equal(page.timed, true); }
  for (const [index, first] of [[0, .1], [2, 260.3]]) {
    close(((entered.pages[index].phase - first) / beat % 1 + 1.5) % 1 - .5, 0, .06, 'kick phase');
    close(entered.pages[index].phase, detected.pages[index].phase, .02, 'same phase as when detected');
  }
  // Half the tempo makes bars twice as long, so a line holds half as many.
  const [full] = pagesOf(A, list, 124).pages, [half] = pagesOf(A, list, 62).pages;
  close(half.beat, full.beat * 2, 1e-9);
  assert.ok(ruling(half, 772, 54).bars < ruling(full, 772, 54).bars);
  // Emptying the box brings the detected tempo back; nonsense never gets through.
  assert.equal(pagesOf(A, list, null).key, detected.key);
  assert.equal(pagesOf(A, list, NaN).key, detected.key);
  assert.equal(pagesOf(A, list, 9000).bpm, 400);
  assert.ok(windRings(A, pagesOf(A, list, 62)).turns < windRings(A, pagesOf(A, list, 124)).turns * .6);
  // Audio with no beat of its own can still be counted in bars.
  const silent = mix([{ seconds: 5, bpm: 120, quiet: true }]);
  assert.equal(pagesOf(silent, [], null).pages[0].timed, false);
  assert.deepEqual([pagesOf(silent, [], 120).pages[0].timed, pagesOf(silent, [], 120).pages[0].beat], [true, .5]);
});

test('only titles wider than their column scroll: they rest, run once round and never jump', () => {
  assert.deepEqual(titleScroll(30, 588, 588), { offset: 0, gap: 0 });
  assert.deepEqual(titleScroll(30, 100, 588), { offset: 0, gap: 0 });
  const width = 900, { gap } = titleScroll(0, width, 588), distance = width + gap;
  assert.ok(gap > 0);
  let previous = titleScroll(0, width, 588).offset, rounds = 0, furthest = 0, steady = 0;
  assert.equal(previous, 0);
  for (let frame = 1; frame < 60 * 90; frame++) {
    const { offset } = titleScroll(frame / 60, width, 588);
    assert.ok(offset >= 0 && offset <= distance + 1e-9);
    // One whole turn back is where the next copy stands, so it looks still.
    let step = offset - previous;
    if (step < 0) { step += distance; rounds++; }
    assert.ok(step >= -1e-9 && step <= 1 + 1e-6, `moved ${step} px in a frame`);
    if (Math.abs(step - 1) < 1e-6) steady++;
    furthest = Math.max(furthest, offset);
    previous = offset;
  }
  assert.ok(rounds >= 3 && furthest > distance - 1 && steady > 60 * 40);
  assert.equal(titleScroll(4.9, width, 588).offset, 0);
  assert.equal(titleScroll(-1, width, 588).offset, 0);
});
