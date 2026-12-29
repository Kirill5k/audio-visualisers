import assert from 'node:assert/strict';
import test from 'node:test';
import { PULSE_COLOR_PRESETS } from '../js/pulse/pulse-settings.js';

const KEYS = ['colorLow', 'colorMid', 'colorHigh', 'colorText', 'colorGuides'];
const presets = Object.entries(PULSE_COLOR_PRESETS);

const linear = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);

/** Contrast with black, which is what both Atlas pages draw on. */
function onBlack(hex) {
  const [r, g, b] = linear(hex);
  return (.2126 * r + .7152 * g + .0722 * b) / .05 + 1;
}

/** How different two colours look: their distance in OKLab. */
function apart(one, other) {
  const [p, q] = [one, other].map(hex => {
    const [r, g, b] = linear(hex);
    const l = Math.cbrt(.4122 * r + .5363 * g + .0514 * b), m = Math.cbrt(.2119 * r + .6807 * g + .1074 * b), s = Math.cbrt(.0883 * r + .2817 * g + .63 * b);
    return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
  });
  return Math.hypot(...p.map((value, i) => value - q[i]));
}

test('the fifteen colour presets are complete, and the pages start with the first', () => {
  assert.equal(presets.length, 15);
  assert.equal(presets[0][0], 'atlas');
  for (const [id, { name, colors }] of presets) {
    assert.ok(name, id);
    assert.deepEqual(Object.keys(colors), KEYS, id);
    for (const key of KEYS) assert.match(colors[key], /^#[\da-f]{6}$/, `${id}: ${key}`);
  }
});

test('no two presets share a name, an accent or a set of colours', () => {
  // The menu finds the preset in use by its colours.
  for (const of of [preset => preset.name, preset => preset.colors.colorLow, preset => JSON.stringify(preset.colors)]) {
    assert.equal(new Set(presets.map(([, preset]) => of(preset))).size, presets.length);
  }
});

test('every preset can be read on black', () => {
  for (const [id, { colors }] of presets) {
    assert.ok(onBlack(colors.colorText) > 12, `${id}: labels`);
    assert.ok(onBlack(colors.colorGuides) > 5, `${id}: guides`);
    for (const key of ['colorLow', 'colorMid', 'colorHigh']) assert.ok(onBlack(colors[key]) > 7.5, `${id}: ${key}`);
  }
});

test('what has been played stands out from what is still to come', () => {
  // The overview draws the one in the accent and the other in the colour of the labels.
  for (const [id, { colors }] of presets) assert.ok(apart(colors.colorLow, colors.colorText) > .14, id);
});
