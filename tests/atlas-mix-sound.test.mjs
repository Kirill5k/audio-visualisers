import assert from 'node:assert/strict';
import test from 'node:test';
import { GRID_ROWS } from '../js/atlas-suite/suite-analysis-core.js';
import { gridOf } from '../js/atlas-mix/mix-grid.js';
import { pagesOf } from '../js/atlas-mix/mix-model.js';
import { HILL, SWEEP, hillsOf, laidAt, meteorsOf, plainOf, ridgeAt, stopsOf } from '../js/atlas-mix/sky-model.js';
import { LONG, MARKS, MEMORY, NOTES, PARTS, noteAt, notesAt, partsBack, soundOf } from '../js/atlas-mix/sound-model.js';

const close = (actual, expected, tolerance, message = 'value') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

const KICK = 6, HAT = 44, SILENT = 30;    // notes
/** Analysis of a mix with a kick on every beat, a hat between two, and breaks without a kick. */
function mixOfTracks(tracks, breaks = []) {
  const levelRate = 125, frameRate = 50, duration = tracks.reduce((sum, track) => sum + track.seconds, 0), count = Math.round(duration * levelRate), levels = new Uint8Array(count * 3), frames = Math.floor(duration * frameRate) + 1, grid = new Uint8Array(frames * GRID_ROWS);
  const quiet = time => breaks.some(([from, to]) => time >= from && time < to);
  let start = 0;
  for (const { seconds, bpm } of tracks) {
    const end = start + seconds, phaseAt = time => (time - start) * bpm / 60;
    for (let i = Math.round(start * levelRate); i < Math.min(count, Math.round(end * levelRate)); i++) { const phase = phaseAt(i / levelRate) % 1; levels.set([quiet(i / levelRate) ? 8 : 230 * Math.exp(-phase * 7), 60, 40], i * 3); }
    for (let f = Math.ceil(start * frameRate); f < Math.min(frames, end * frameRate); f++) {
      const phase = phaseAt(f / frameRate), low = quiet(f / frameRate) ? 20 : 20 + 200 * Math.exp(-(phase % 1) * 7), high = 30 + 150 * Math.exp(-((phase + .5) % 1) * 9);
      // A kick spans a few notes.
      for (let row = -8; row < 12; row++) grid[f * GRID_ROWS + 24 + KICK * 4 + row] = low;
      for (let row = 0; row < 4; row++) grid[f * GRID_ROWS + 24 + HAT * 4 + row] = high;
    }
    start = end;
  }
  return { duration, levels, levelRate, frames, frameRate, grid, rms: new Float32Array(frames).fill(-12), store: new Map() };
}
const listOf = tracks => { let time = 0; return tracks.map((track, i) => { const entry = { time, title: `Track ${i + 1}` }; time += track.seconds; return entry; }); };
const TRACKS = [{ seconds: 240, bpm: 120 }, { seconds: 300, bpm: 126 }, { seconds: 180, bpm: 132 }];
const pages = (A, tracks = TRACKS) => pagesOf(A, listOf(tracks));

test('every note is heard in the part of the beat it sounds in, through changes of tempo', () => {
  const A = mixOfTracks(TRACKS), sound = soundOf(A, pages(A)), cell = (part, note) => sound.cells[part * NOTES + note] / 255;
  assert.equal(PARTS, 2);
  assert.equal(sound.cells.length, sound.count * NOTES);
  for (const time of [61, 299, 420.5, 640]) {
    const beat = Math.round(sound.grid.beatAt(time));
    assert.ok(cell(beat * 2, KICK) > .8, `a kick on beat ${beat}`);
    assert.ok(cell(beat * 2 + 1, KICK) < .3, 'and none after it');
    assert.ok(cell(beat * 2 + 1, HAT) > .7 && cell(beat * 2, HAT) < .4, 'the hat stands between two beats');
    assert.equal(cell(beat * 2, SILENT), 0, 'a note without sound stays empty');
  }
  close(sound.average(KICK, 40, 104), .5, .12, 'average of a kick note');
  close(sound.long[3 * NOTES + KICK] / 255, sound.average(KICK, 3 * LONG / PARTS, 4 * LONG / PARTS), .01, 'the average over four bars');
});

test('the sound is measured once, and again only when the bars change', () => {
  const A = mixOfTracks(TRACKS), first = soundOf(A, pages(A));
  assert.equal(soundOf(A, pages(A)), first);
  assert.notEqual(soundOf(A, pages(A, [{ seconds: 200 }, { seconds: 520 }])), first);
});

test('the notes of a moment follow the kicks without trembling', () => {
  const A = mixOfTracks([{ seconds: 120, bpm: 120 }]), sound = soundOf(A, pages(A, [{ seconds: 120 }])), levels = Array.from({ length: 240 }, (_, i) => notesAt(A, sound, 30 + i / 60)[KICK]);
  let turns = 0;
  for (let i = 1; i < levels.length - 1; i++) if ((levels[i] - levels[i - 1]) * (levels[i + 1] - levels[i]) < -1e-9) turns++;
  assert.ok(turns <= 18, `up and down once a beat, not ${turns / 2} times in 8 beats`);
  assert.ok(Math.max(...levels) > .5 && Math.min(...levels) < .15, 'a kick still stands out');
  for (const time of [0, A.duration, A.duration + 5]) assert.ok(notesAt(A, sound, time).every(Number.isFinite), 'both ends of the mix are safe');
  assert.equal(noteAt(Float32Array.from({ length: NOTES }, (_, i) => i), 1), NOTES - 1);
});

test('looking back counts the beats that were played, and none before the mix', () => {
  const A = mixOfTracks(TRACKS), { grid } = soundOf(A, pages(A)), back = partsBack(grid, 250);
  assert.equal(back.length, MARKS + 1);
  back.forEach((part, i) => close(part, PARTS * grid.beatAt(250 - i * MEMORY / MARKS), 1e-3, 'across a change of tempo'));
  const early = partsBack(grid, 3);
  assert.ok(early[2] > 0 && early[4] < 0 && early.at(-1) < early[4], 'before the first beat it goes on below zero');
});

test('trails only ever grow, to the same length in every mix', () => {
  for (const duration of [300, 5400, 11000]) {
    let last = 0;
    for (let share = .01; share <= 1; share += .01) { const laid = laidAt(share * duration, duration); assert.ok(laid > last); last = laid; }
    close(laidAt(duration, duration), SWEEP, 1e-9, 'at the end'); assert.equal(laidAt(0, duration), 0);
  }
});

test('meteors fall in a shower for every track, where the music returns, and now and then between', () => {
  const A = mixOfTracks(TRACKS, [[120, 152]]), grid = gridOf(A, pages(A)), meteors = meteorsOf(grid, [1130, 452]), within = (from, to) => meteors.filter(({ start }) => start >= from && start < to).length;
  assert.equal(within(239.9, 247), 7, 'the second track'); assert.equal(within(539.9, 547), 7, 'the third');
  assert.equal(within(0, 10), 0, 'the mix does not begin with one');
  assert.equal(within(148, 158), 3, 'the end of the break');
  assert.ok(meteors.every(({ start }, i) => !i || start >= meteors[i - 1].start), 'in order');
  assert.ok(within(300, 520) >= 5 && within(300, 520) <= 8, 'one every sixteen bars');
  assert.deepEqual(meteorsOf(grid, [1130, 452]), meteors, 'the same every time');
});

test('the hills stand clear of the times below them', () => {
  const A = mixOfTracks(TRACKS), { xs, ys } = hillsOf(gridOf(A, pages(A)));
  assert.equal(xs.length, HILL); assert.equal(xs[0], 0); assert.equal(xs.at(-1), 1920);
  assert.ok(ys.every(y => Number.isFinite(y) && y > 738 && y < 913));
});

test('every track has a stop on the ridge where it starts', () => {
  const A = mixOfTracks(TRACKS), grid = gridOf(A, pages(A)), hills = hillsOf(grid), stops = stopsOf(grid, hills);
  assert.deepEqual(stops.map(({ number, start }) => [number, start]), [[1, 0], [2, 240], [3, 540]]);
  stops.forEach(({ x }, i) => close(x, 114 + (1806 - 114) * [0, 240, 540][i] / 720, 1e-6, 'spread over the time of the mix'));
  assert.ok(stops.every(({ x, y }) => y === ridgeAt(hills, x)), 'on the line itself');
  close(ridgeAt(hills, hills.xs[200]), hills.ys[200], 1e-3, 'the ridge at one of its points');
  assert.ok(Number.isFinite(ridgeAt(hills, 0)) && Number.isFinite(ridgeAt(hills, 1920)), 'to both edges of the frame');
});

test('a straight timeline keeps every stop at its time, clear of the text below', () => {
  const A = mixOfTracks(TRACKS), grid = gridOf(A, pages(A)), plain = plainOf(), stops = stopsOf(grid, plain);
  assert.deepEqual(stops.map(({ x }) => x), stopsOf(grid, hillsOf(grid)).map(({ x }) => x));
  assert.equal(new Set([...plain.ys, ...stops.map(({ y }) => y)]).size, 1, 'all on one level');
  assert.ok(plain.ys[0] < 893, 'no lower than the foot of the hills');
});

test('an intro has no stop, and neither has a mix without a setlist', () => {
  const A = mixOfTracks(TRACKS), stopsFor = setlist => { const grid = gridOf(A, pagesOf(A, setlist)); return stopsOf(grid, hillsOf(grid)); };
  assert.deepEqual(stopsFor([{ time: 60, title: 'First' }, { time: 400, title: 'Second' }]).map(({ number, start }) => [number, start]), [[1, 60], [2, 400]]);
  assert.deepEqual(stopsFor([]), []);
});
