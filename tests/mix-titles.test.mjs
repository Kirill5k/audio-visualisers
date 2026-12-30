import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAME, textOf } from '../js/atlas-mix/mix-frame.js';
import { writeMixTitle, writeTrack } from '../js/atlas-mix/mix-titles.js';

// Letters half as wide as they are tall, except for a narrow 1.
const board = {
  measure: (label, { size }) => [...label].reduce((sum, letter) => sum + (letter === '1' ? .3 : .5) * size, 0),
  inset: (label, { size }) => (label ? .05 * size : 0),
  fit: (label, room, style) => (board.measure(label, style) <= room ? label : `${label.slice(0, Math.floor(room / style.size / .5) - 1)}…`),
};
const palette = { text: '#text', artist: '#artist', title: '#title' }, text = textOf({}, 'stack');
const TRACKS = [{ time: 10, title: 'First Artist - One' }, { time: 100, title: 'Second Artist - Two' }, ...Array.from({ length: 9 }, (_, i) => ({ time: 200 + i * 100, title: `Artist ${i} - Title ${i}` }))];

function written(time, { tracks = TRACKS, right = FRAME.right } = {}) {
  const labels = [];
  writeTrack(board, (label, x, y, style) => { if (label) labels.push({ label, x, y, ...style }); }, { tracks, time, text, palette, right });
  return labels;
}

test('the playing track is a number, its artist and its title, in two colours', () => {
  const [number, artist, title, ...rest] = written(50);
  assert.deepEqual([number.label, artist.label, title.label, rest.length], ['01', 'First Artist', 'One', 0]);
  assert.deepEqual([number.color, artist.color, title.color], ['#text', '#artist', '#text']);
  assert.ok(artist.y < title.y && title.y === FRAME.now && number.y === FRAME.now);
});

test('names stand in the same place whatever the number is', () => {
  assert.equal(new Set(TRACKS.map(({ time }) => written(time + 50)[1].x)).size, 1);
});

test('the number changes at the start of a track, at full strength', () => {
  const [before, after] = [99.99, 100].map(time => written(time)[0]);
  assert.deepEqual([before.label, after.label], ['01', '02']);
  assert.deepEqual([before.alpha, after.alpha], [undefined, undefined]);
});

test('nothing is written before the first track or without a setlist', () => {
  assert.deepEqual(written(5), []);
  assert.deepEqual(written(50, { tracks: [] }), []);
});

test('long names end where they have to', () => {
  const tracks = [{ time: 0, title: `${'A'.repeat(300)} - ${'B'.repeat(300)}` }], [, artist, title] = written(50, { tracks, right: 1500 });
  for (const { label, x, size } of [artist, title]) { assert.match(label, /…$/); assert.ok(x + board.measure(label, { size }) <= 1500); }
});

test('the mix title and number stand at the margins, and do not meet', () => {
  const labels = [], put = (label, x, y, style) => labels.push({ label, x, y, ...style });
  writeMixTitle(board, put, { mixTitle: ` ${'Mix '.repeat(200)}`, mixNumber: 'Deep Break #107 ' }, palette);
  const [number, title] = labels;
  assert.deepEqual([number.label, number.x, number.y, number.align, number.color], ['Deep Break #107', FRAME.right, FRAME.title, 'right', '#title']);
  assert.deepEqual([title.x, title.y], [FRAME.left, FRAME.title]);
  assert.ok(title.x + board.measure(title.label, title) < FRAME.right - board.measure(number.label, number));
});
