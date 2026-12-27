import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAME, GLOW_DEFAULTS, glowOf, middleRow, paintPen, patchAt, shortTime, textOf, textSettings, textTop, TEXT_DEFAULTS } from '../js/atlas-mix/mix-frame.js';

test('the mix title and number stand where the published videos have them', () => {
  assert.deepEqual([FRAME.left, FRAME.right, FRAME.title], [114, 1806, 1020]);
  assert.equal(FRAME.now, 978, 'times are on the line above');
});

test('times are written without a leading zero on the hours', () => {
  assert.equal(shortTime(75), '01:15');
  assert.equal(shortTime(3725), '1:02:05');
  assert.equal(shortTime(75, { forceHours: true }), '0:01:15');
  assert.equal(shortTime(36125), '10:02:05');
});

test('text sizes are kept apart for each place, times are shared', () => {
  const settings = { text: textSettings() };
  settings.text.vessel.nameSize = 26; settings.text.duration.durationSize = 30; settings.text.row.numberShift = -7;
  assert.deepEqual(textOf(settings, 'vessel').name, { size: 26, shift: 0 });
  assert.deepEqual(textOf(settings, 'row').name, { size: 21, shift: 0 });
  assert.deepEqual(textOf(settings, 'row').number, { size: 21, shift: -7 });
  assert.equal(textOf(settings, 'seismic').duration.size, 30);
  assert.equal(textOf(settings, 'rings').name.size, null, 'follows the length of the setlist');
  assert.equal(TEXT_DEFAULTS.vessel.nameSize, 18, 'defaults are untouched');
});

test('out-of-range and missing text settings fall back to usable ones', () => {
  const settings = { text: { row: { nameSize: 9999, nameShift: -9999 } } }, text = textOf(settings, 'row');
  assert.deepEqual(text.name, { size: 96, shift: -60 });
  assert.deepEqual(text.duration, { size: 21, shift: 0 });
  assert.deepEqual(textOf({}, 'seismic').number, { size: 31, shift: 0 });
});

test('the glow is 1 by default, scales with its sliders and is off with the switch', () => {
  assert.deepEqual(glowOf({ ...GLOW_DEFAULTS }), { level: 1, reach: 1, speed: 1, dot: 7 });
  assert.deepEqual(glowOf({}), { level: 1, reach: 1, speed: 1, dot: 7 });
  assert.equal(glowOf({ pulseLevel: 150 }).level, 1.5);
  assert.equal(glowOf({ glowPulses: false, pulseLevel: 150 }).level, 0);
  assert.equal(glowOf({ glowPulses: false }).dot, 7, 'the pen stays');
  assert.equal(glowOf({ pulseSpeed: 0 }).speed, .25, 'never stands still');
});

test('pictures keep clear of the tallest text on the line with the times', () => {
  const text = { duration: { size: 20, shift: 0 }, number: { size: 60, shift: -10 }, name: { size: 20, shift: 5 } };
  assert.equal(textTop(text, false), FRAME.now - .74 * 20);
  assert.equal(textTop(text, true), FRAME.now - (.74 * 60 - 10));
});

test('a track\'s number and name stand together in the middle of the frame', () => {
  const clockEnd = { left: 190, right: 1720 }, { numberX, nameX, room } = middleRow(24, 16, 300, clockEnd);
  assert.equal(nameX, numberX + 24 + 16);
  assert.equal((numberX + nameX + 300) / 2, 960);
  assert.ok(room > 300, 'a name that fits does not run');
});

test('a name too long for the middle runs, as far from one time as from the other', () => {
  const clockEnd = { left: 190, right: 1720 }, { numberX, nameX, room } = middleRow(24, 16, 4000, clockEnd);
  assert.equal((numberX + nameX + room) / 2, 960);
  assert.equal(nameX + room, clockEnd.right - 48, 'clear of the remaining time, which is the wider one');
  assert.ok(numberX >= clockEnd.left + 48);
  // It stays where it is however much longer the name gets, and fills up to there without a jump.
  assert.deepEqual(middleRow(24, 16, 9000, clockEnd), { numberX, nameX, room });
  assert.deepEqual(middleRow(24, 16, room, clockEnd), { numberX, nameX, room });
});

test('a picture is darkened behind text only where it reaches the text', () => {
  assert.equal(patchAt({ patch: .8 }, FRAME.now, 21), .8, 'no floor: the picture may be anywhere');
  assert.equal(patchAt({}, FRAME.now, 21), 0);
  const shell = { patch: .8, floor: 943 };
  assert.equal(patchAt(shell, 56, 21), .8, 'the header');
  assert.equal(patchAt(shell, FRAME.now, 21), 0, 'the line with the times, at its usual size');
  assert.equal(patchAt(shell, FRAME.now, 72), .8, 'large text on that line');
  const some = patchAt(shell, FRAME.now, 52);
  assert.ok(some > 0 && some < .8, 'comes in gradually as the text grows');
});

test('the pen has a halo only while the pulses are on, and can be taken away', () => {
  const calls = [], painter = new Proxy({}, { get: (_, name) => () => calls.push(name) });
  paintPen(painter, 0, 0, glowOf({}), [1, 1, 1], .5);
  assert.deepEqual(calls.splice(0), ['glow', 'bloom', 'glow', 'disk', 'disk']);
  paintPen(painter, 0, 0, glowOf({ glowPulses: false }), [1, 1, 1], .5);
  assert.deepEqual(calls.splice(0), ['disk', 'disk']);
  paintPen(painter, 0, 0, glowOf({ dotSize: 0 }), [1, 1, 1], .5);
  assert.deepEqual(calls, []);
});
