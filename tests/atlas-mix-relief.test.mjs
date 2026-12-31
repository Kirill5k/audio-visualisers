import assert from 'node:assert/strict';
import test from 'node:test';
import { GRID_ROWS, hzRow } from '../js/atlas-suite/suite-analysis-core.js';
import { bassAt, pagesOf } from '../js/atlas-mix/mix-model.js';
import { PER_BAR, PER_BEAT, PER_PHRASE, ROWS, VIEW_DEFAULTS, WARP, chartOf, closing, settleInto, spectraOf, viewOf } from '../js/atlas-mix/relief-model.js';

const close = (actual, expected, tolerance, message = 'value') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

const FRAMES = 50, LEVELS = 125, BASS = hzRow(60), LEAD = hzRow(2000), QUIET = hzRow(9000);
/** Analysis of a mix with a kick on every beat and a steady note above it. */
function mixOfTracks(tracks) {
  const duration = tracks.reduce((sum, track) => sum + track.seconds, 0), count = Math.round(duration * LEVELS), frames = Math.floor(duration * FRAMES) + 1;
  const levels = new Uint8Array(count * 3), grid = new Uint8Array(frames * GRID_ROWS).fill(4), starts = [];
  for (const { seconds } of tracks) { const at = starts.at(-1)?.end ?? 0; starts.push({ at, end: at + seconds }); }
  let track = 0;
  const hitAt = time => {
    while (track < tracks.length - 1 && time >= starts[track].end) track++;
    while (track > 0 && time < starts[track].at) track--;
    return Math.exp(-((time - starts[track].at) * (tracks[track].bpm ?? 125) / 60 % 1) * 7);
  };
  for (let i = 0; i < count; i++) { const hit = hitAt(i / LEVELS), loud = tracks[track].loud ?? 1; levels.set([230 * hit * loud, 120 * loud * (.4 + .6 * hit), 90 * loud], i * 3); }
  for (let i = 0; i < frames; i++) {
    const hit = hitAt(i / FRAMES), loud = tracks[track].loud ?? 1, row = i * GRID_ROWS;
    for (let d = -6; d <= 6; d++) grid[row + Math.round(BASS) + d] = 110 + 120 * hit * loud;
    for (let d = -3; d <= 3; d++) grid[row + Math.round(LEAD) + d] = 130 + 40 * loud;
  }
  return { duration, levels, levelRate: LEVELS, frames, frameRate: FRAMES, grid, rms: new Float32Array(frames).fill(-12), store: new Map() };
}
const listOf = tracks => { let time = 0; return tracks.map((track, i) => { const entry = { time, title: `Track ${i + 1}` }; time += track.seconds; return entry; }); };
const spectraFrom = (tracks, { titled = true } = {}) => { const A = mixOfTracks(tracks); return { A, spectra: spectraOf(A, pagesOf(A, titled ? listOf(tracks) : [])) }; };
const evenTracks = (count, seconds = 20) => Array.from({ length: count }, (_, i) => ({ seconds, bpm: 120 + i % 5, loud: .6 + .4 * (i % 3) / 2 }));
const bandOf = hz => Math.floor(Math.log(hz / 36) / Math.log(13500 / 36) * ROWS);

const TRACKS = [{ seconds: 60, bpm: 120 }, { seconds: 90, bpm: 126, loud: .5 }, { seconds: 45, bpm: 132 }];

test('the spectrum is counted in beats, so kicks line up through changes of tempo', () => {
  const { A, spectra } = spectraFrom(TRACKS), [first] = spectra.levels, band = bandOf(60);
  assert.equal(spectra.count % PER_PHRASE, 0);
  assert.ok(spectra.end <= spectra.count && spectra.end > spectra.count - PER_PHRASE);
  close(spectra.end / PER_BEAT, 60 * 2 + 90 * 2.1 + 45 * 2.2, 3, 'beats in the mix');
  assert.equal(spectra.at(0), 0);
  assert.equal(spectra.at(A.duration), spectra.end);
  for (const beat of [12, 60, 100, 170, 250, 330]) {
    const levels = Array.from({ length: PER_BEAT }, (_, i) => first[(beat * PER_BEAT + i) * ROWS + band]), top = levels.indexOf(Math.max(...levels));
    assert.ok(top <= 2 || top === PER_BEAT - 1, `the kick of beat ${beat} is at its start, not at ${top}`);
    assert.ok(levels[10] < Math.max(...levels) * .6, 'and fades before the next');
  }
});

test('coarser levels are averages of finer ones, down to one spectrum per four bars', () => {
  const { spectra: { levels, count } } = spectraFrom(TRACKS), band = bandOf(60);
  assert.equal(levels.length, Math.log2(PER_PHRASE) + 1);
  levels.forEach((level, k) => assert.equal(level.length, count / 2 ** k * ROWS));
  for (const bar of [1, 7, 30]) {
    let sum = 0;
    for (let i = 0; i < PER_BAR; i++) sum += levels[0][(bar * PER_BAR + i) * ROWS + band];
    close(levels[Math.log2(PER_BAR)][bar * ROWS + band], sum / PER_BAR, 4, `bar ${bar}`);
  }
});

test('every band spans its own quiet and loud moments, and one without sound stays empty', () => {
  const { spectra: { levels: [first], end } } = spectraFrom(TRACKS), most = band => { let top = 0; for (let i = 0; i < end; i++) top = Math.max(top, first[Math.floor(i) * ROWS + band]); return top; };
  // These kicks are sharper than real ones, and most fall between two frames.
  assert.ok(most(bandOf(60)) > 180);
  assert.ok(most(bandOf(2000)) > 240);
  assert.equal(most(bandOf(9000)), 0, 'silence is not amplified');
  assert.ok(QUIET > LEAD);
});

test('tracks follow each other without gaps, whatever their number', () => {
  for (const [tracks, options, expected] of [[TRACKS, {}, 3], [evenTracks(100, 6), {}, 100], [[{ seconds: 200 }], { titled: false }, 4], [[{ seconds: 30 }, { seconds: .2 }, { seconds: 30 }], {}, 3]]) {
    const { spectra: { parts, end } } = spectraFrom(tracks, options);
    assert.equal(parts.length, expected);
    assert.equal(parts[0].g0, 0);
    close(parts.at(-1).g1, end, 1.01);
    parts.forEach((part, i) => {
      assert.ok(part.g1 - part.g0 >= 1, 'no track is empty');
      if (i) close(part.g0, parts[i - 1].g1, 1.01, 'where one ends the next begins');
      close(part.tint.reduce((a, b) => a + b), 1, 1e-6, 'shares of a colour');
    });
  }
});

test('the spectra are made once, and again only when the bars change', () => {
  const A = mixOfTracks(TRACKS), list = listOf(TRACKS), first = spectraOf(A, pagesOf(A, list));
  assert.equal(spectraOf(A, pagesOf(A, list.map(entry => ({ ...entry, title: 'Another title' })))), first);
  assert.notEqual(spectraOf(A, pagesOf(A, list.slice(0, 2))), first);
});

test('the level of the bass follows kicks without trembling', () => {
  // A kick every half second, on a low note whose own waves the slices pick up.
  const levelRate = 125, count = levelRate * 20, levels = new Uint8Array(count * 3);
  for (let i = 0; i < count; i++) { const time = i / levelRate; levels[i * 3] = 220 * Math.exp(-(time % .5) * 7) * (.75 + .25 * Math.sin(time * Math.PI * 2 * 47)); }
  const A = { levels, levelRate, store: new Map() }, seen = Array.from({ length: 60 * 18 }, (_, f) => bassAt(A, 1 + f / 60));
  let turns = 0;
  for (let f = 2; f < seen.length; f++) if ((seen[f] - seen[f - 1]) * (seen[f - 1] - seen[f - 2]) < 0) turns++;
  assert.ok(turns <= 18 * 2 * 2 + 2, `up and down once a kick, not ${turns} times`);
  for (let kick = 2; kick < 18; kick += .5) {
    const around = Array.from({ length: 50 }, (_, i) => bassAt(A, kick - .2 + i * .01)), top = around.indexOf(Math.max(...around)) * .01 - .2;
    assert.ok(Math.abs(top) < .05, `a kick is seen when it is heard, not ${top} s off`);
    assert.ok(Math.max(...around) > Math.min(...around) * 4, 'and stands out');
  }
  assert.equal(bassAt(A, -1), 0); assert.equal(bassAt(A, 21), 0);
});

test('fresh sound settles from the pen to its place, and never jumps', () => {
  const out = new Float32Array(WARP * 2), part = { g0: 1000, g1: 9000 };
  let last = 0;
  for (let now = 1000; now <= 9000; now += 40) {
    const { first, pen } = settleInto(out, part, now, .16), share = (now - 1000) / 8000;
    assert.ok(pen >= share - 1e-6 && pen <= share + .161, 'the pen runs a little ahead');
    assert.ok(pen >= last - 1e-6 && pen - last < .03, 'and always forwards');
    assert.ok(first >= 0 && first <= pen);
    close(out[(WARP - 1) * 2], 0, .01, 'the newest sound is at the pen');
    for (let i = 2; i < WARP * 2; i += 2) assert.ok(out[i] <= out[i - 2] + 1e-3, 'older sound lies further back');
    assert.ok(out.every(Number.isFinite));
    last = pen;
  }
  close(last, 1, 1e-3, 'at the end the track fills its place');
  for (const short of [{ g0: 0, g1: 1 }, { g0: 50, g1: 58 }]) { settleInto(out, short, short.g1, .16); assert.ok(out.every(Number.isFinite), 'even a very short one'); }
});

test('islands never touch, and the whole chart is in view', () => {
  for (let count = 1; count <= 100; count += count < 45 ? 1 : 11) {
    const parts = Array.from({ length: count }, (_, i) => ({ start: i * 100, end: i * 100 + (i % 7 ? 100 : 180) })), { islands, far, rows, columns } = chartOf(parts, count * 100);
    assert.equal(islands.length, count);
    assert.ok(rows * columns >= count && far >= 11);
    islands.forEach(([x, z, radius], i) => islands.slice(0, i).forEach(([u, w, other]) => assert.ok(Math.hypot(x - u, z - w) > radius + other + .1, `islands of ${count} are apart`)));
  }
});

test('the closing view arrives before the end, and not at all before it', () => {
  for (const duration of [60, 450, 7200]) {
    assert.equal(closing(duration, duration * .5), 0);
    assert.equal(closing(duration, duration), 1);
    assert.ok(closing(duration, duration - Math.min(3, duration * .01)) > .95);
  }
});

test('each visualiser has a camera of its own, within its limits', () => {
  assert.deepEqual(viewOf({}, 'archipelago'), { turn: 0, tilt: 0, zoom: 1, drift: 1 });
  const settings = { views: { archipelago: { ...VIEW_DEFAULTS, turn: 90, zoom: 1000, tilt: 'x' } } };
  close(viewOf(settings, 'archipelago').turn, Math.PI / 2, 1e-9);
  assert.equal(viewOf(settings, 'archipelago').zoom, 2);
  assert.equal(viewOf(settings, 'archipelago').tilt, 0);
  assert.deepEqual(viewOf(settings, 'another'), viewOf({}, 'another'));
});
