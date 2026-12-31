import assert from 'node:assert/strict';
import test from 'node:test';
import { CAPS, FRAME, GLOW_DEFAULTS, TITLE_STYLE, glowOf, middleRow, paintPen, patchAt, shortTime, stackLines, textOf, textSettings, textTop, TEXT_DEFAULTS } from '../js/atlas-mix/mix-frame.js';
import { BASE } from '../js/atlas-mix/sky-model.js';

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

test('a stack stands above the mix title, with a number as tall as its two lines', () => {
  const text = textOf({}, 'stack'), { number, artist, title, elapsed, remaining, top } = stackLines(text), near = (actual, expected) => assert.ok(Math.abs(actual - expected) < .25, `${actual} vs ${expected}`);
  near(title, FRAME.now); near(number, FRAME.now);
  near(number - CAPS * text.number.size, artist - CAPS * text.name.size);
  near(elapsed, artist); near(remaining, title);
  assert.ok(title < FRAME.title - CAPS * TITLE_STYLE.size, 'clear of the mix title');
  assert.ok(top > BASE - 22 + 12, 'and of the foot of the hills');
});

test('the text of a stack grows upwards, and moves with its sliders', () => {
  const text = textOf({}, 'stack'), large = { ...text, name: { size: 60, shift: 0 }, number: { size: 150, shift: 0 }, duration: { size: 60, shift: 0 } }, lines = stackLines(large);
  assert.deepEqual([lines.number, lines.title, lines.remaining], [FRAME.now, FRAME.now, FRAME.now], 'never down into the mix title');
  assert.equal(lines.top, Math.min(FRAME.now - CAPS * 150, lines.artist - CAPS * 60, lines.elapsed - CAPS * 60));
  assert.ok(stackLines({ ...text, duration: { size: 72, shift: 0 } }).elapsed <= FRAME.now - 72, 'large times do not touch');
  const moved = stackLines({ duration: { size: 21, shift: 3 }, number: { size: 87, shift: -4 }, name: { size: 30, shift: 5 } });
  assert.deepEqual([moved.number, moved.title, moved.remaining], [FRAME.now + 4, FRAME.now - 5, FRAME.now - 3]);
});

test('a title without an artist stands beside the middle of the number', () => {
  const text = textOf({}, 'stack'), { number, title } = stackLines(text, false);
  assert.equal(title - CAPS / 2 * text.name.size, number - CAPS / 2 * text.number.size);
});

test('a picture is darkened behind text only where it reaches the text', () => {
  assert.equal(patchAt({ patch: .8 }, FRAME.now, 21), .8, 'no floor: the picture may be anywhere');
  assert.equal(patchAt({}, FRAME.now, 21), 0);
  const picture = { patch: .8, floor: 943 };
  assert.equal(patchAt(picture, 56, 21), .8, 'the header');
  assert.equal(patchAt(picture, FRAME.now, 21), 0, 'the line with the times, at its usual size');
  assert.equal(patchAt(picture, FRAME.now, 72), .8, 'large text on that line');
  const some = patchAt(picture, FRAME.now, 52);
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
