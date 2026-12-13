import assert from 'node:assert/strict';
import test from 'node:test';
import { createDensitySpectrum, sampleDensityCurve } from '../js/atlas-suite/variations/density-spectrum.js';
import { GRID_ROWS, SUITE_FPS, byteToDb } from '../js/atlas-suite/suite-analysis-core.js';

function model(seconds, valueAt) {
  const frames = Math.round(seconds * SUITE_FPS) + 1;
  return {
    frames, frameRate: SUITE_FPS,
    grid: Uint8Array.from({ length: frames * GRID_ROWS }, (_, i) => valueAt(Math.floor(i / GRID_ROWS) / SUITE_FPS, i % GRID_ROWS)),
  };
}

test('the live spectrum eases into hits and releases more gently, including between analysis frames', () => {
  const A = model(3, time => time >= .4 && time < 1.4 ? 204 : 0);
  const spectrumAt = createDensitySpectrum(A), out = new Float32Array(GRID_ROWS);
  const level = time => spectrumAt(time, out)[0];
  const before = level(.38), attack = level(.4), halfway = level(.41), next = level(.42);
  assert.equal(before, -100);
  assert.ok(attack > before && attack < byteToDb(204), 'a hit rises smoothly instead of jumping to the raw level');
  assert.ok(halfway > attack && halfway < next, 'motion continues between the 50 Hz analysis frames');
  const top = level(1.38), release = level(1.4);
  assert.ok(top - release < attack - before, 'the fall is slower than the rise');
  assert.ok(level(2.9) < -99, 'the trace settles back towards silence');
});

test('seeks and repeated paused redraws reproduce the same spectrum regardless of request order', () => {
  const A = model(14, (time, row) => Math.round(100 + 80 * Math.sin(time * 7 + row * .2)));
  const at = createDensitySpectrum(A), out = new Float32Array(GRID_ROWS);
  const expected = at(4.123, out).slice();
  for (const time of [12, .1, 8, 2, 13.7]) at(time, out);
  assert.deepEqual(at(4.123, out), expected, 'a seek rebuilds the response from track history');
  assert.deepEqual(at(4.123, out), expected, 'a paused redraw does not advance the response');
  assert.deepEqual(createDensitySpectrum(A)(4.123, out), expected, 'a fresh scene gives the same result');
  assert.deepEqual(at(-1, out), at(0, new Float32Array(GRID_ROWS)), 'the track start is bounded');
  assert.deepEqual(at(100, out), at(14, new Float32Array(GRID_ROWS)), 'the track end is bounded');
  assert.ok(out.every(Number.isFinite));
});

test('rise and fall durations independently control response speed and support instant response', () => {
  const A = model(3, time => time >= .4 && time < 1.4 ? 204 : 0), out = new Float32Array(GRID_ROWS);
  const fast = createDensitySpectrum(A, { riseMs: 10, fallMs: 50 });
  const slowRise = createDensitySpectrum(A, { riseMs: 300, fallMs: 50 });
  const slowFall = createDensitySpectrum(A, { riseMs: 10, fallMs: 1000 });
  assert.ok(fast(.5, out)[0] > slowRise(.5, out)[0] + 30, 'a longer rise softens the attack');
  assert.ok(slowFall(1.6, out)[0] > fast(1.6, out)[0] + 30, 'a longer fall holds the level longer');
  const instant = createDensitySpectrum(A, { riseMs: 0, fallMs: 0 });
  assert.ok(Math.abs(instant(.5, out)[0] - byteToDb(204)) < 1e-5);
  assert.equal(instant(1.6, out)[0], -100);
});

test('a long fall retains earlier hits across cached-block boundaries and seeks', () => {
  const A = model(12, time => time < 1 ? 204 : 0), out = new Float32Array(GRID_ROWS);
  const at = createDensitySpectrum(A, { riseMs: 0, fallMs: 1000 });
  const level = at(4, out)[0];
  assert.ok(level > -97, 'a one-second fall still includes the hit three seconds later');
  assert.ok(Math.abs(level - at(3.99999, out)[0]) < .04, 'block boundaries do not visibly reset a long decay');
  at(11, out);
  at(0, out);
  assert.equal(at(4, out)[0], level, 'seeking reconstructs the long decay');
});

test('rounded frequency joins retain peaks and stay within the measured levels', () => {
  const levels = Float32Array.of(-90, -70, -20, -65, -65, -40, -95);
  const curve = new Float32Array((levels.length - 1) * 16 + 1);
  assert.equal(sampleDensityCurve(levels, curve), curve, 'the supplied output buffer is reused');
  for (let i = 0; i < levels.length; i++) assert.equal(curve[i * 16], levels[i]);
  for (let i = 0; i < curve.length - 1; i++) {
    const row = Math.floor(i / 16);
    assert.ok(curve[i] >= Math.min(levels[row], levels[row + 1]) && curve[i] <= Math.max(levels[row], levels[row + 1]), 'interpolation creates no false peaks or dips');
  }
  assert.ok(Math.abs(curve[32] - curve[31]) < Math.abs(curve[31] - curve[30]), 'the peak rounds off');
  sampleDensityCurve(new Float32Array(4).fill(-100), curve);
  assert.ok(curve.every(value => value === -100), 'silence stays flat');
});
