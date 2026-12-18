import test from 'node:test';
import assert from 'node:assert/strict';
import { zoomTiming, beatPage, phrasePage } from '../js/atlas-suite/zoom-model.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
const synced = (bpm = 120, offset = 0) => ({ zoomBpmSync: true, zoomBpm: bpm, zoomBeatOffset: offset });
const track = () => {
  const left = Float32Array.from({ length: 4000 }, (_, i) => i < 1000 ? .2 : i < 2000 ? -.8 : .5);
  return { left, right: left, length: left.length, sampleRate: 1000, cache: new Map() };
};

test('sync off retains the original three windows and ignores BPM and offset', () => {
  const timing = zoomTiming({ ...synced(150, .3), zoomBpmSync: false }, 1.3);
  assert.equal(timing.synced, false);
  assert.equal(timing.cycleSpan, .03);
  assert.equal(timing.beatSpan, .6);
  assert.equal(timing.phraseSpan, 12);
  close(timing.beatStart, 1.2);
  close(timing.phraseStart, 0);
});

test('120 BPM aligns cycle, beat and 16-beat phrase on a single grid', () => {
  const timing = zoomTiming(synced(), 8.5);
  assert.equal(timing.cycleSpan, .03125);
  assert.equal(timing.beatSpan, .5);
  assert.equal(timing.phraseSpan, 8);
  close(timing.cycleStart, 8.5);
  close(timing.cycleEnd, 8.53125);
  close(timing.beatStart, 8.5);
  close(timing.phraseStart, 8);
});

test('fractional BPM stays aligned at exact phrase boundaries after hours of playback', () => {
  const settings = synced(127.35, .137), beat = 60 / settings.zoomBpm;
  for (const index of [1, 2, 31, 1000, 10000]) {
    const time = settings.zoomBeatOffset + index * 16 * beat;
    const timing = zoomTiming(settings, time);
    close(timing.phraseStart, time);
    close(timing.beatStart, time);
    close(timing.cycleStart, time);
    const before = zoomTiming(settings, time - .00001);
    close(before.phraseStart, time - 16 * beat);
  }
});

test('first-beat offset shifts every window, including before the first beat', () => {
  const settings = synced(120, .2);
  const before = zoomTiming(settings, .1);
  close(before.beatStart, -.3);
  close(before.phraseStart, -7.8);
  assert.ok(before.cycleStart <= .1 && before.cycleEnd > .1);
  const onBeat = zoomTiming(settings, .7);
  close(onBeat.beatStart, .7);
  close(onBeat.cycleStart, .7);
  close(onBeat.phraseStart, .2);
});

test('seeking and paused redraws reproduce the same windows without accumulated drift', () => {
  const settings = synced(138.5, .125);
  const expected = zoomTiming(settings, 42.123);
  for (let time = 0; time < 100; time += 1 / 60) zoomTiming(settings, time);
  assert.deepEqual(zoomTiming(settings, 42.123), expected);
  for (let i = 0; i < 5; i++) assert.deepEqual(zoomTiming(settings, 42.123), expected);
});

test('invalid or out-of-range settings always produce finite bounded windows', () => {
  for (const bpm of [0, -30, NaN, Infinity, undefined, 10, 1000]) {
    const timing = zoomTiming({ ...synced(bpm), zoomBeatOffset: NaN }, 1);
    assert.ok(timing.bpm >= 20 && timing.bpm <= 400);
    for (const key of ['cycleSpan', 'beatSpan', 'phraseSpan', 'cycleStart', 'cycleEnd', 'beatStart', 'phraseStart']) {
      assert.ok(Number.isFinite(timing[key]), key);
    }
  }
});

test('BPM and offset changes rebuild waveform pages instead of using stale measurements', () => {
  const A = track();
  const a = beatPage(A, 0, .5, 10);
  const b = beatPage(A, 0, 2, 10);
  const c = beatPage(A, 1, .5, 10);
  assert.equal(beatPage(A, 0, .5, 10), a);
  assert.ok(Math.abs(a.peakDb - 20 * Math.log10(.2)) < .001);
  assert.ok(b.peakDb > a.peakDb + 10);
  assert.ok(c.peakDb > a.peakDb + 10);
  const phraseA = phrasePage(A, 0, .5, 10);
  const phraseB = phrasePage(A, 0, 2, 10);
  const phraseC = phrasePage(A, 1, .5, 10);
  assert.equal(phrasePage(A, 0, .5, 10), phraseA);
  assert.ok(phraseB.peaks.some(value => value > .7));
  assert.ok(phraseC.peaks.every(value => value > .7));
  assert.ok(phraseA.peaks.every(value => value < .3));
});

test('waveform pages safely pad track edges and silent or very short audio', () => {
  const A = track();
  for (const [start, span] of [[-.3, .5], [-7.8, 8], [3.9, .5], [4, 8], [-8, .5], [0, .0001]]) {
    const beat = beatPage(A, start, span, 100), phrase = phrasePage(A, start, span, 100);
    for (const values of [beat.low, beat.high, phrase.peaks, phrase.levels]) assert.ok(values.every(Number.isFinite));
    assert.ok(Number.isFinite(beat.peakDb) && Number.isFinite(phrase.crest));
  }
  assert.ok(beatPage(A, -8, .5, 100).low.every(value => value === 0));
  assert.ok(phrasePage(A, 4, 8, 100).levels.every(value => value === 0));
});
