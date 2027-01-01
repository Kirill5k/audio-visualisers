// Pool, Roto and Silk of Atlas Mix, and what they hear: the soft levels, the jolt of a
// kick and the slowed-down waveform.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { between, gridOf, sharesAt, turnTo } from '../js/atlas-mix/mix-grid.js';
import * as model from '../js/atlas-mix/mix-model.js';
import { WAVES, stillWater, waterAt } from '../js/atlas-mix/pool-model.js';
import { CIRCLES, MIDDLE, discAt, radiusAt } from '../js/atlas-mix/roto-model.js';
import { FEWEST, THREADS, bandAt, bandAtRest } from '../js/atlas-mix/silk-model.js';
import { ACROSS, PITCHES, createWaveform } from '../js/atlas-mix/waveform-model.js';

const { SOFT, SOFT_RATE, pagesOf, softLevels, swellAt } = model;
const LEVEL_RATE = 125;
/** The analysis of a sound whose three bands are as loud (0–1) as `level(time)` says. */
function soundOf(duration, level, extra = {}) {
  const count = Math.round(duration * LEVEL_RATE), levels = new Uint8Array(count * 3);
  for (let i = 0; i < count; i++) levels.set(level(i / LEVEL_RATE).map(value => 255 * value), i * 3);
  const frames = Math.floor(duration * 50) + 1;
  return { duration, levels, levelRate: LEVEL_RATE, frames, frameRate: 50, rms: new Float32Array(frames).fill(-12), store: new Map(), ...extra };
}
const kick = time => [.9 * Math.exp(-(time * 2 % 1) * 7), .24, .16];
function gridWith(lengths, titled = true) {
  let time = 0;
  const A = soundOf(lengths.reduce((a, b) => a + b, 0), kick), list = lengths.map((length, i) => { const entry = { time, title: `Track ${i + 1}` }; time += length; return entry; });
  return gridOf(A, pagesOf(A, titled ? list : [], 120));
}
const GRIDS = { usual: gridWith([70, 90, 60, 80, 75]), many: gridWith(new Array(60).fill(8)), short: gridWith([60, 1.2, 60]), one: gridWith([120]), untitled: gridWith([240], false) };
const finite = (values, what) => assert.ok(Array.from(values).every(Number.isFinite), `${what} are all numbers`);

// ── From one track to the next ──
test('a picture goes over from one track to the next without a jump, and gets there even in short ones', () => {
  for (const [name, grid] of Object.entries(GRIDS)) {
    const numbers = time => between(turnTo(grid, time, 14), 5, random => [random(), 100 * random()]);
    for (const { index, start, end } of grid.parts) {
      assert.equal(turnTo(grid, end - 1e-3, 14).share, 1, `${name}: track ${index + 1} is reached`);
      if (!index) continue;
      const [a, b] = [numbers(start - 1e-4), numbers(start + 1e-4)];
      assert.ok(Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < .1, `${name}: at ${start} s`);
    }
    const shares = sharesAt(grid, turnTo(grid, grid.duration * .6, 14));
    assert.ok(Math.abs(shares.reduce((a, b) => a + b) - 1) < 1e-6, 'colours stay whole');
  }
});

// ── What is heard ──
test('a kick gives a jolt that dies away, and a bass note that goes on gives none', () => {
  const at = (A, time, k) => softLevels(A)[Math.round(time * SOFT_RATE) * SOFT + k], hit = time => time < 4 ? 0 : .9 * Math.exp(-(time - 4) * 9);
  const A = soundOf(20, time => [time < 10 ? hit(time) : .8, .3, 0]);
  assert.ok(at(A, 3.5, 2) < .01 && at(A, 4.1, 2) > .7, 'strong after a quiet moment');
  assert.ok(at(A, 4.9, 2) < .05, 'gone within a second');
  assert.ok(at(A, 16, 0) > .9 && at(A, 16, 2) < .02, 'none while the bass only goes on');
  assert.ok(Math.abs(at(A, 16, 1) - .3) < .01, 'the mids are kept too');
  assert.ok(softLevels(A).every(value => value >= 0 && value <= 1));
  assert.ok(Math.abs(swellAt(A, 16) - at(A, 16, 0)) < .02 && swellAt(A, 20) >= 0 && swellAt(A, 0) >= 0);
});

test('every kick of a steady beat gives a jolt', () => {
  const A = soundOf(30, kick), jolt = time => softLevels(A)[Math.round(time * SOFT_RATE) * SOFT + 2];
  for (let beat = 10; beat < 50; beat++) assert.ok(jolt(beat / 2 + .04) > jolt(beat / 2 - .1) + .3, `beat ${beat}`);
});

// ── Pool ──
const heightAt = ({ waves }, x, y) => waves.reduce((sum, [kx, ky, moment, high]) => sum + high * Math.sin(kx * x + ky * y + moment), 0);
test('the water is never still, never jumps and is as lively between two tracks as within one', () => {
  for (const [name, grid] of Object.entries(GRIDS)) {
    const power = ({ waves }) => waves.reduce((sum, wave) => sum + wave[3] ** 2, 0), whole = power(stillWater());
    for (let i = 0; i <= 200; i++) {
      const time = grid.duration * i / 200, water = waterAt(grid, time);
      finite([...water.waves.flat(), ...water.bend, ...water.twist, water.depth], name);
      assert.ok(water.waves.length <= WAVES.length * 2 && water.depth > 40, name);
      assert.ok(Math.abs(power(water) / whole - 1) < 1e-6, `${name}: as lively at ${time} s`);
    }
    for (const { start } of grid.parts.slice(1)) for (const [x, y] of [[0, 0], [400, -200], [-900, 300]]) assert.ok(Math.abs(heightAt(waterAt(grid, start - 1e-4), x, y) - heightAt(waterAt(grid, start + 1e-4), x, y)) < .1, `${name}: at ${start} s`);
  }
});

// ── Roto ──
test('a circle appears with every beat and grows without a jump until it is past the corners', () => {
  for (const [name, grid] of Object.entries(GRIDS)) {
    const disc = (time, options) => { const { rings, looks } = discAt(grid, time, options); return { rings: Array.from({ length: CIRCLES }, (_, i) => rings.slice(i * 4, i * 4 + 4)), looks }; };
    for (const beat of [20, 57, Math.floor(grid.total * .7)]) {
      const time = grid.timeOf(beat), before = disc(time - 1e-5), after = disc(time + 1e-5);
      for (let i = 1; i < CIRCLES; i++) for (let k = 0; k < 4; k++) assert.ok(Math.abs(before.rings[i - 1][k] - after.rings[i][k]) < .5, `${name}: circle ${i} at beat ${beat}`);
      assert.ok(after.rings[0][3] < .01 && before.rings.at(-1)[3] < .01, 'fades in, and out');
    }
    for (let i = 0; i <= 60; i++) { const { rings, looks } = disc(grid.duration * i / 60, { depth: 2, swell: 1 }); finite([...rings.flatMap(ring => [...ring]), ...looks], name); }
    assert.equal(disc(grid.timeOf(3.5)).rings.filter(ring => ring[3] > 0).length, 4, 'none from before the mix');
    for (const [x, y] of disc(grid.duration).rings.filter(ring => ring[3] > 0)) assert.ok(Math.hypot(x - MIDDLE[0], y - MIDDLE[1]) < .01, 'all in the middle at the end');
  }
  assert.ok(radiusAt(CIRCLES - 2) > Math.hypot(960, 1080 - MIDDLE[1]) , 'past the corners before it fades');
});

test('the funnel follows its depth and turns in as many beats as asked for', () => {
  const grid = GRIDS.usual, off = (time, options) => { const { rings } = discAt(grid, time, options); return [rings[80] - MIDDLE[0], rings[81] - MIDDLE[1]]; }, time = grid.timeOf(200);
  assert.ok(Math.hypot(...off(time, { depth: 0 })) < 1e-3);
  assert.ok(Math.abs(Math.hypot(...off(time, { depth: 2 })) / Math.hypot(...off(time)) - 2) < 1e-3);
  for (const turn of [4, 8, 32]) { const [a, b] = [off(time, { turn }), off(grid.timeOf(200 + turn), { turn })]; assert.ok(Math.abs(Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])) < .03, `${turn} beats`); }
});

// ── Silk ──
test('the band gains threads with every track, up to all of them in the last', () => {
  for (const [name, grid] of Object.entries(GRIDS)) {
    let last = 0;
    for (let i = 0; i <= 300; i++) {
      const band = bandAt(grid, grid.duration * i / 300);
      finite([...band.curves.flat(), band.open, band.threads], name);
      assert.ok(band.threads >= last - 1e-9 && band.threads >= FEWEST && band.threads <= THREADS && band.open > .3, name);
      last = band.threads;
    }
    assert.equal(Math.round(last), THREADS, name);
    for (const { start } of grid.parts.slice(1)) assert.ok(Math.abs(bandAt(grid, start - 1e-4).threads - bandAt(grid, start + 1e-4).threads) < .1, name);
  }
  finite(bandAtRest().curves.flat(), 'curves at rest');
});

// ── Waveform ──
const RATE = 48000;
/** Ten seconds with a 45 Hz note from 2 to 4 s and hiss from 6 to 8 s. */
function recording() {
  const length = RATE * 10, left = new Float32Array(length);
  let seed = 1;
  const noise = () => (seed = seed * 16807 % 2147483647) / 1073741823.5 - 1;
  for (let i = 0; i < length; i++) { const time = i / RATE; left[i] = time > 2 && time < 4 ? .6 * Math.sin(2 * Math.PI * 45 * time) : time > 6 && time < 8 ? .3 * noise() : 0; }
  return soundOf(10, time => [time > 2 && time < 4 ? .8 : 0, 0, time > 6 && time < 8 ? .7 : 0], { left, right: left, length, sampleRate: RATE });
}
const rowOf = (values, part) => Array.from(values.subarray(part * (ACROSS + 3), (part + 1) * (ACROSS + 3)));
const highest = list => list.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

test('every part of the sound draws its own waves, and silence none', () => {
  const A = recording(), waveform = createWaveform(), at = time => { const { values } = waveform.at(A, time, 1.5); return Array.from({ length: PITCHES }, (_, part) => rowOf(values, part)); };
  const bass = at(3.8), hiss = at(7.8), silence = at(1.6);
  assert.ok(highest(bass[0]) > .6 && highest(bass.at(-1)) < .05, 'the note moves the lowest part only');
  assert.ok(highest(hiss.at(-1)) > .5 && highest(hiss[0]) < .05, 'the hiss moves the highest part only');
  assert.ok(silence.every(row => highest(row) < .05), 'silence draws a straight line');
  // The note is a clean tone, so its slowed-down waves are all equally long.
  const crossings = bass[0].slice(0, 700).flatMap((value, i, row) => i && row[i - 1] <= 0 && value > 0 ? [i] : []), lengths = crossings.slice(1).map((cross, i) => cross - crossings[i]);
  assert.ok(lengths.length > 12 && lengths.every(length => Math.abs(length - 40) <= 2), `waves of 40 points: ${lengths}`);
});

test('a wave keeps its shape while it crosses the picture, whatever was drawn before it', () => {
  const A = recording(), one = createWaveform(), other = createWaveform(), seconds = 3, rate = ACROSS / seconds, newest = time => Math.ceil(time * rate);
  const early = one.at(A, 7.1, seconds).values.slice();
  one.at(A, .5, seconds); one.at(A, 9.9, seconds);
  assert.deepEqual(one.at(A, 7.1, seconds).values, early, 'the same moment, after others');
  const later = other.at(A, 8.03, seconds), moved = newest(8.03) - newest(7.1);
  assert.ok(later.past >= 0 && later.past < 1);
  for (let part = 0; part < PITCHES; part++) {
    const [a, b] = [rowOf(early, part), rowOf(later.values, part)];
    for (let i = 0; i + moved < a.length; i++) assert.ok(Math.abs(a[i] - b[i + moved]) < 1e-5, `part ${part}, point ${i}`);
  }
  for (const time of [0, .01, 10]) finite(one.at(A, time, 8).values, `values at ${time} s`);
});

// ── The page ──
test('every setting of a visualiser has a control that starts at its default, and every variation a key', () => {
  const page = readFileSync(new URL('../atlas-mix.html', import.meta.url), 'utf8'), list = readFileSync(new URL('../js/atlas-mix/mix-variations.js', import.meta.url), 'utf8'), keys = readFileSync(new URL('../js/atlas-suite/atlas-page.js', import.meta.url), 'utf8');
  for (const [name, defaults] of Object.entries(model).filter(([name]) => name.endsWith('_DEFAULTS'))) for (const [id, value] of Object.entries(defaults)) {
    const input = page.match(new RegExp(`<input id="${id}"[^>]*>`))?.[0];
    assert.ok(input, `${name}: ${id} is on the page`);
    if (typeof value === 'boolean') { assert.equal(/ checked/.test(input), value, id); continue; }
    const read = key => Number(input.match(new RegExp(` ${key}="([^"]*)"`))[1]);
    assert.equal(read('value'), value, id);
    assert.ok(read('min') <= value && value <= read('max'), id);
  }
  const ids = [...list.matchAll(/^ {2}([a-z]+): mix\(/gm)].map(match => match[1]), codes = keys.match(/const CODES = \[(.*)\]/)[1].split(','), names = keys.match(/const KEYS = \[(.*)\];/)[1].split(', ');
  assert.ok(ids.includes('pool') && ids.includes('roto') && ids.includes('silk'));
  assert.ok(ids.length <= codes.length && codes.length === names.length, 'a key for each');
  for (const attribute of page.matchAll(/data-for="([^"]*)"/g)) for (const id of attribute[1].split(' ')) assert.ok(ids.includes(id), `data-for names ${id}`);
});
