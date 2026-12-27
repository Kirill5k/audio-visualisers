import assert from 'node:assert/strict';
import test from 'node:test';
import { pagesOf } from '../js/atlas-mix/mix-model.js';
import { BAR, STEPS, blur, countLabel, fewestBars, finale, gridOf, oncePerMix, randomFrom, spanLabel, stretchesOf } from '../js/atlas-mix/mix-grid.js';

const close = (actual, expected, tolerance, message = 'value') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

/** Analysis of a mix with a kick on every beat of every track. */
function mixOfTracks(tracks, rate = 125) {
  const duration = tracks.reduce((sum, track) => sum + track.seconds, 0), count = Math.round(duration * rate), levels = new Uint8Array(count * 3);
  let start = 0;
  for (const { seconds, bpm = 125, loud = 1 } of tracks) {
    for (let i = Math.round(start * rate); i < Math.min(count, Math.round((start + seconds) * rate)); i++) {
      const phase = (i / rate - start) * bpm / 60 % 1, hit = Math.exp(-phase * 7);
      levels.set([230 * hit * loud, 120 * loud * (.4 + .6 * hit), 90 * loud], i * 3);
    }
    start += seconds;
  }
  const frames = Math.floor(duration * 50) + 1;
  return { duration, levels, levelRate: rate, frames, rms: new Float32Array(frames).fill(-12), store: new Map() };
}
const listOf = (tracks, first = 0) => { let time = first; return tracks.map((track, i) => { const entry = { time, title: `Track ${i + 1}` }; time += track.seconds; return entry; }); };

const TRACKS = [{ seconds: 240, bpm: 120 }, { seconds: 300, bpm: 126, loud: .5 }, { seconds: 180, bpm: 132 }];

test('beats and times convert back and forth exactly, through changes of tempo', () => {
  const A = mixOfTracks(TRACKS), grid = gridOf(A, pagesOf(A, listOf(TRACKS)));
  assert.equal(grid.beatAt(0), 0);
  assert.equal(grid.beatAt(A.duration), grid.total);
  assert.equal(grid.timeOf(grid.total), A.duration);
  close(grid.total, 240 * 2 + 300 * 2.1 + 180 * 2.2, 3, 'beats in the mix');
  let last = -1;
  for (let time = 0; time <= A.duration; time += 1.37) {
    const beat = grid.beatAt(time);
    assert.ok(beat > last, 'beats only ever go forwards');
    close(grid.timeOf(beat), time, 1e-6, 'time and back');
    last = beat;
  }
});

test('kicks land in the first sixteenth note of a beat', () => {
  const A = mixOfTracks([{ seconds: 200, bpm: 125 }]), grid = gridOf(A, pagesOf(A, []));
  for (const beat of [40, 101, 333]) {
    assert.ok(Math.max(grid.peak(0, beat * STEPS), grid.peak(0, beat * STEPS - 1)) > .8, 'a kick on the beat');
    assert.ok(grid.peak(0, beat * STEPS + 2) < .4, 'and none between two');
  }
  assert.equal(grid.peak(0, -1), 0);
  assert.equal(grid.peak(0, 1e6), 0);
});

test('tracks are the parts of a mix, and a few seconds before the first one belong to it', () => {
  const A = mixOfTracks(TRACKS);
  const numbers = first => gridOf({ ...A, store: new Map() }, pagesOf(A, listOf(TRACKS, first))).parts.map(({ index, number, start }) => [index, number, start]);
  assert.deepEqual(numbers(0), [[0, 1, 0], [1, 2, 240], [2, 3, 540]]);
  assert.deepEqual(numbers(8), [[0, 1, 0], [1, 2, 248], [2, 3, 548]]);
  assert.deepEqual(numbers(60), [[0, 0, 0], [1, 1, 60], [2, 2, 300], [3, 3, 600]], 'a real intro is a part of its own');
});

test('without a setlist the mix is divided evenly', () => {
  const short = mixOfTracks([{ seconds: 90 }]), long = mixOfTracks([{ seconds: 3300 }], 25);
  assert.equal(gridOf(short, pagesOf(short, [])).parts.length, 4);
  const { parts } = gridOf(long, pagesOf(long, []));
  assert.equal(parts.length, 10);
  assert.ok(parts.every(part => part.number === 0));
  assert.equal(parts.at(-1).end, long.duration);
});

test('stretches cover the whole mix in order, counted afresh from every track', () => {
  const A = mixOfTracks(TRACKS), grid = gridOf(A, pagesOf(A, listOf(TRACKS)));
  for (const bars of [.25, 1, 8, 64]) {
    const stretches = stretchesOf(grid, bars);
    assert.equal(stretches[0].from, 0);
    assert.equal(stretches.at(-1).to, grid.total);
    for (let i = 1; i < stretches.length; i++) assert.equal(stretches[i].from, stretches[i - 1].to);
    assert.deepEqual(stretches.filter(stretch => stretch.first).map(stretch => stretch.part), [0, 1, 2]);
    for (const { from, first, part } of stretches) if (first && part) {
      assert.equal(from % BAR, 0, 'tracks begin on a bar');
      close(grid.timeOf(from), grid.parts[part].start, 1.1, 'near their start');
    }
  }
  assert.equal(fewestBars(grid, [1, 2, 4, 8], grid.bars / 3), 4);
  assert.equal(fewestBars(grid, [1, 2], 5), 2, 'the longest, if none is long enough');
});

test('quieter tracks are measured as quieter', () => {
  const A = mixOfTracks(TRACKS), grid = gridOf(A, pagesOf(A, listOf(TRACKS)));
  const [first, second] = [grid.energy(120), grid.energy(400)];
  assert.ok(second < first * .65 && second > 0 && first <= 1, `${first} and ${second}`);
  for (const stretch of stretchesOf(grid, 8)) assert.ok(stretch.loud >= 0 && stretch.loud <= 1);
});

test('measurements are kept until a track start or the tempo changes', () => {
  const A = mixOfTracks(TRACKS), list = listOf(TRACKS), grid = gridOf(A, pagesOf(A, list));
  assert.equal(gridOf(A, pagesOf(A, list.map(entry => ({ ...entry, title: 'Renamed' })))), grid);
  assert.notEqual(gridOf(A, pagesOf(A, list.slice(1))), grid);
  assert.notEqual(gridOf(A, pagesOf(A, list, 100)), gridOf(A, pagesOf(A, list)));
  let made = 0;
  const mix = pagesOf(A, list), make = () => ({ made: ++made });
  assert.equal(oncePerMix(A, mix, 'thing', make), oncePerMix(A, mix, 'thing', make));
  assert.equal(made, 1);
});

test('descriptions name bars, beats, seconds and tracks', () => {
  const timed = { timed: true, bars: 100, duration: 200 };
  assert.deepEqual([.25, .5, 1, 8].map(bars => spanLabel(timed, bars)), ['1 BEAT', '2 BEATS', '1 BAR', '8 BARS']);
  assert.deepEqual([.25, 1, 8].map(bars => spanLabel({ ...timed, timed: false }, bars)), ['0.5 S', '2.0 S', '16 S']);
  const tracks = [{ number: 0 }, { number: 1 }, { number: 2 }];
  assert.deepEqual([0, 1, 2].map(index => countLabel('CHAMBER', tracks, index)), ['INTRO', 'CHAMBER 1 OF 2', 'CHAMBER 2 OF 2']);
  assert.equal(countLabel('PRINT', [{ number: 0 }, { number: 0 }], 1), 'PRINT 2 OF 2');
});

test('the finale rises over the last half minute only', () => {
  assert.equal(finale(7200, 7100), 0);
  assert.equal(finale(7200, 7200), 1);
  assert.ok(finale(7200, 7180) > 0 && finale(7200, 7180) < 1);
});

test('smoothing keeps a level line level, and random numbers repeat', () => {
  assert.ok(blur(new Array(50).fill(.5), 6).every(value => Math.abs(value - .5) < 1e-6));
  const take = seed => { const random = randomFrom(seed); return Array.from({ length: 5 }, random); };
  assert.deepEqual(take(3), take(3));
  assert.notDeepEqual(take(3), take(4));
});
