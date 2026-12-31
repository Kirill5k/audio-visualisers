import assert from 'node:assert/strict';
import test from 'node:test';
import { GRID_ROWS } from '../js/atlas-suite/suite-analysis-core.js';
import { BOTTOM, EDGE, STEP, STEPS, TOP, gardenOf, outlineOf, stripOf } from '../js/atlas-mix/garden-model.js';
import { FRAME } from '../js/atlas-mix/mix-frame.js';
import { BAR, gridOf, randomFrom } from '../js/atlas-mix/mix-grid.js';
import { pagesOf } from '../js/atlas-mix/mix-model.js';
import { barsPerBarb, fanAt, rankOf } from '../js/atlas-mix/plume-model.js';
import { SECTION, grainsOn, platesOf, restAt, ringAt, sectionsOf } from '../js/atlas-mix/sand-model.js';
import { GOLDEN, TOP as CROWN, anglesOf, headAt } from '../js/atlas-mix/seed-model.js';
import { soundOf } from '../js/atlas-mix/sound-model.js';
import { MIDDLE, skyOf, viewAt } from '../js/atlas-mix/zodiac-model.js';

const TEXT = 905;                         // where the text below a picture begins, at its usual size
/** A mix with a kick on every beat and a melody that wanders. */
function mixOf(lengths, { bpm = 120, titled = true } = {}) {
  const levelRate = 125, frameRate = 50, duration = lengths.reduce((a, b) => a + b, 0), count = Math.round(duration * levelRate), levels = new Uint8Array(count * 3), frames = Math.floor(duration * frameRate) + 1, cells = new Uint8Array(frames * GRID_ROWS), random = randomFrom(3);
  for (let i = 0; i < count; i++) { const phase = i / levelRate * bpm / 60 % 1; levels.set([230 * Math.exp(-phase * 7), 60, 40], i * 3); }
  for (let f = 0, note = 20; f < frames; f++) { if (f % 25 === 0) note = Math.floor(4 + 40 * random()); for (let row = 0; row < 4; row++) { cells[f * GRID_ROWS + 24 + 6 * 4 + row] = 200 * Math.exp(-(f / frameRate * bpm / 60 % 1) * 7); cells[f * GRID_ROWS + 24 + note * 4 + row] = 160; } }
  const A = { duration, levels, levelRate, frames, frameRate, grid: cells, rms: new Float32Array(frames).fill(-12), store: new Map() };
  let time = 0;
  const mix = pagesOf(A, titled ? lengths.map((length, i) => { const entry = { time, title: `Track ${i + 1}` }; time += length; return entry; }) : []);
  return { grid: gridOf(A, mix), sound: soundOf(A, mix) };
}
const even = (count, length) => new Array(count).fill(length), partsOf = lengths => { let start = 0; return lengths.map((length, index) => { const part = { index, number: index + 1, start, end: start + length }; start += length; return part; }); };
const finite = (values, what) => assert.ok(values.every(Number.isFinite), `${what} are all numbers`);
const MIXES = { usual: mixOf([70, 90, 60, 80, 75]), many: mixOf(even(60, 8)), short: mixOf([60, 1.2, 60]), one: mixOf([120]), untitled: mixOf([240], { titled: false }) };

// ── Garden ──
test('every track rakes a strip of its own, from the middle outwards', () => {
  for (const count of [1, 2, 3, 20, 25, 100]) assert.deepEqual(Array.from({ length: count }, (_, i) => stripOf(i, count)).sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i), `${count} tracks`);
  assert.equal(stripOf(0, 25), 12);
});

test('stones stand inside the garden and apart from each other, however many there are', () => {
  for (const count of [1, 4, 20, 25, 45, 100]) {
    const { stones, teeth, passes, gap } = gardenOf(partsOf(even(count, 300))), touching = stones.filter((a, i) => stones.some((b, j) => j < i && Math.hypot(a.x - b.x, a.y - b.y) < a.size + b.size));
    assert.equal(stones.length, count); assert.equal(touching.length, 0, `${count} stones, none on another`);
    for (const { x, y, reach } of stones) assert.ok(y - reach >= TOP && y + reach <= BOTTOM && x > 100 && x < 1820, `${count} stones inside`);
    assert.ok(teeth * passes * count <= 130 && Math.abs(teeth * passes * count * gap - (BOTTOM - TOP)) < 1e-6, 'the strips fill the garden');
  }
});

test('lines flow round the stones and never through one', () => {
  for (const count of [3, 20, 60]) {
    const garden = gardenOf(partsOf(even(count, 240)));
    let raked = 0, points = 0, last = 0;
    for (let i = 0; i < count; i += Math.ceil(count / 10)) for (let pass = 0; pass < garden.passes; pass++) for (const { ys, press } of garden.passOf(i, pass)) {
      finite([...ys, ...press], 'heights'); assert.equal(ys.length, STEPS + 1);
      for (let k = 0; k <= STEPS; k++) {
        points++;
        if (press[k] < .01) continue;
        raked++;
        assert.ok(ys[k] > TOP - 40 && ys[k] < BOTTOM + 25, `inside the garden: ${ys[k]}`);
        assert.ok(garden.stones.every(({ x, y, size }) => Math.hypot(EDGE + k * STEP - x, ys[k] - y) > size), 'clear of every stone');
        if (k && press[k - 1] >= .01) last = Math.max(last, Math.abs(ys[k] - ys[k - 1]));
      }
    }
    assert.ok(raked > points * .8, `${count} tracks: most of every line is drawn (${raked / points})`);
    assert.ok(last < STEP * 2, 'without a jump');
  }
  const { xs, ys } = outlineOf({ x: 500, y: 400, size: 20, seed: 3 });
  assert.ok(Math.abs(xs[0] - xs.at(-1)) < 1e-3 && Math.abs(ys[0] - ys.at(-1)) < 1e-3, 'an outline is closed');
});

// ── Plume ──
test('the newest feather is upright and the others stand on both sides of it', () => {
  const ranks = Array.from({ length: 7 }, (_, i) => rankOf(i, 6));
  assert.deepEqual([...ranks].sort((a, b) => a - b), [-3, -2, -1, 0, 1, 2, 3]); assert.equal(ranks[6], 0);
});

test('the fan opens without a jump and stays in the frame, for any number of tracks', () => {
  for (const lengths of [even(1, 300), even(25, 260), even(100, 60), [300, 2, 300, .5, 300]]) {
    const feathers = partsOf(lengths).map(part => ({ ...part, share: 1 })), at = (i, time) => Array.from(fanAt(feathers, i, time));
    feathers.forEach((feather, i) => {
      const fan = at(i, feather.start); finite(fan, 'places');
      if (i) at(i - 1, feather.start - 1e-6).forEach((value, k) => { if (k < i * 4) assert.ok(Math.abs(value - fan[k]) < .02 * (k % 4 ? 100 : 1), `feather ${k >> 2} when track ${i + 1} starts`); });
      for (let k = 0; k <= i; k++) { const [turn, long, wide] = at(i, feather.end).slice(k * 4); assert.ok(Math.abs(turn) < 1.3 && 960 + Math.sin(Math.abs(turn)) * long < 1920 && wide > 0, 'in the frame'); }
    });
  }
});

test('a barb stands for more bars when a feather would have too many, and for beats when it would have few', () => {
  const tracksOf = seconds => barsPerBarb({ parts: [{ start: 0, end: seconds }], beatAt: time => time * 2 });
  assert.deepEqual([60, 100, 240, 420, 600].map(tracksOf), [.25, .5, 1, 1, 2]);
  const long = { parts: [{ start: 0, end: 3600 }], beatAt: time => time * 2 }, bars = barsPerBarb(long);
  assert.ok(7200 / BAR / bars <= 230 && 7200 / BAR / bars > 100, `${bars} bars`);
});

// ── Seed ──
test('seeds turn by nearly the golden angle', () => {
  const angles = anglesOf(500, bar => Math.floor(bar / 40));
  for (let i = 1; i < angles.length; i++) { const step = (angles[i] - angles[i - 1] + Math.PI * 2) % (Math.PI * 2); assert.ok(Math.abs(step - GOLDEN) < 1e-3); }
});

test('the flower grows evenly, and is seen whole above the text at the end', () => {
  for (const [name, { grid }] of Object.entries(MIXES)) for (const [room, whole] of [[TEXT - 15, false], [TEXT - 15, true], [600, true]]) {
    let last = 0;
    for (let i = 0; i <= 400; i++) {
      const head = headAt(grid, i / 400 * grid.duration, room, whole); finite(Object.values(head), 'the head');
      assert.ok(head.bar >= last, 'never fewer seeds'); last = head.bar;
      assert.ok(head.gap < 44.01, 'and none of them huge');
      if (whole || i === 400) assert.ok(head.cy - head.radius >= CROWN - 1 && head.cy + head.radius <= room + 1, `${name}: all of it above ${room}`);
    }
  }
});

// ── Sand ──
test('sand comes to rest where the plate stands still', () => {
  const random = randomFrom(4), { grid, sound } = MIXES.usual, valueAt = (x, y, ways) => ways.reduce((sum, way) => sum + ringAt(x, y, way)[0], 0);
  for (const { ways } of sectionsOf(grid, sound)) {
    let still = 0;
    for (let i = 0; i < 200; i++) { const [x, y] = restAt(random(), random(), ways); assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1); if (Math.abs(valueAt(x, y, ways)) < .1) still++; }
    assert.ok(still > 150, `${still} of 200 grains at rest`);
  }
});

test('every track gets a figure, and long ones a new one every sixteen bars', () => {
  for (const [name, { grid, sound }] of Object.entries(MIXES)) {
    const sections = sectionsOf(grid, sound);
    assert.deepEqual([...new Set(sections.map(({ part }) => part))], grid.parts.map(({ index }) => index), name);
    assert.equal(sections[0].start, 0); sections.forEach((section, i) => { if (i) assert.ok(Math.abs(section.start - sections[i - 1].end) < 1e-6, 'without a gap'); finite(section.ways.flat(), 'ways'); });
  }
  const long = mixOf([128]);
  assert.equal(sectionsOf(long.grid, long.sound).length, Math.round(128 * 2 / BAR / SECTION));
});

test('the small plates stand beside the large one, however many tracks there are', () => {
  assert.deepEqual(platesOf(1), []);
  for (const count of [2, 3, 7, 20, 25, 45, 100]) {
    const plates = platesOf(count); assert.equal(plates.length, count);
    plates.forEach(({ x, y, size }, i) => {
      assert.ok(size >= 24 && (i < Math.ceil(count / 2) ? x >= FRAME.left - 1 && x + size < 566 : x > 1354 && x + size <= FRAME.right + 1), `${count} plates: at the side`);
      assert.ok(y > 80 && y + size + 24 < TEXT, 'between the header and the text');
      assert.ok(plates.every((other, j) => j === i || Math.abs(other.x - x) >= size || Math.abs(other.y - y) >= size + 24), 'apart, with room for a number');
    });
    assert.ok(plates.reduce((sum, plate) => sum + grainsOn(plate), 0) < 120000, 'and no more grains than can be drawn');
  }
});

// ── Zodiac ──
test('every track has a constellation, and every star comes as its beat is played', () => {
  for (const [name, { grid, sound }] of Object.entries(MIXES)) {
    const chart = skyOf(grid, sound);
    assert.equal(chart.places.length, grid.parts.length, name);
    for (const star of [...chart.dust, ...chart.majors, ...chart.sky]) assert.ok(Number.isFinite(star.x + star.y + star.size) && star.pitch >= 0 && star.pitch <= 1, name);
    for (const { from, to } of chart.links) finite([...from, ...to], 'lines');
    for (const list of [chart.dust, chart.majors]) assert.ok(list.every(({ time }, i) => time >= 0 && time <= grid.duration && (!i || time >= list[i - 1].time - 1e-6)), 'in order');
    assert.ok(Math.abs(chart.dust.length - grid.total * 2) <= grid.parts.length * 2, 'two for each beat');
  }
});

test('the whole chart is in view at the end, or always if wished', () => {
  for (const [name, { grid, sound }] of Object.entries(MIXES)) {
    const chart = skyOf(grid, sound), room = TEXT - 10;
    const outside = (time, whole) => {
      const part = grid.parts[grid.partAt(time)], view = viewAt(chart, part, time, grid.duration, room, whole);
      return chart.majors.filter(star => star.time <= time && (Math.abs(star.x - view.x) * view.zoom > MIDDLE[0] || (star.y - view.y) * view.zoom < 40 - MIDDLE[1] || (star.y - view.y) * view.zoom > room - MIDDLE[1] + 20)).length;
    };
    assert.equal(outside(grid.duration, false), 0, `${name}: at the end`);
    // The view needs most of a short track to get there.
    for (const { end } of grid.parts) assert.equal(outside(end - .01, true), 0, `${name}: at ${end} s, when asked for`);
  }
});

test('the view moves on without a jump, even past very short tracks', () => {
  for (const { grid, sound } of Object.values(MIXES)) for (const whole of [false, true]) {
    const chart = skyOf(grid, sound), at = time => viewAt(chart, grid.parts[grid.partAt(time)], time, grid.duration, TEXT, whole);
    for (const { start } of grid.parts.slice(1)) {
      const a = at(start - 1e-4), b = at(start + 1e-4);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1 && Math.abs(a.zoom / b.zoom - 1) < .01, `at ${start} s`);
    }
  }
});
