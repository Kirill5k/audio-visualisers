import assert from 'node:assert/strict';
import test from 'node:test';
import { FULL_RADIUS, carried, lookOf, penAt, planDrops, pouredAt, pushed, rimAt, zoomAt } from '../js/atlas-mix/ink-model.js';
import { gridOf } from '../js/atlas-mix/mix-grid.js';
import { pagesOf } from '../js/atlas-mix/mix-model.js';
import { GAP, HALF, STEP, cardOf, edgeAt, ridgesOf } from '../js/atlas-mix/print-model.js';

const close = (actual, expected, tolerance, message = 'value') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);

/** The beat grid of a mix with `tracks` tracks of four minutes, kicks on the beat. */
function gridWith(tracks) {
  const duration = tracks * 240, rate = 25, count = duration * rate, levels = new Uint8Array(count * 3), frames = duration * 50 + 1;
  for (let i = 0; i < count; i++) levels.set([230 * Math.exp(-(i / rate * 2 % 1) * 6), 100, 80], i * 3);
  const A = { duration, levels, levelRate: rate, frames, rms: new Float32Array(frames).fill(-12), store: new Map() };
  return gridOf(A, pagesOf(A, Array.from({ length: tracks }, (_, i) => ({ time: i * 240, title: `Track ${i + 1}` })), 120));
}
const areaOf = points => Math.abs(points.reduce((sum, [x, y], i) => { const [nx, ny] = points[(i + 1) % points.length]; return sum + x * ny - nx * y; }, 0) / 2);
const rim = (drop, count = 720) => Array.from({ length: count }, (_, i) => rimAt(drop, i / count));
const between = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by);
/** Where a point drawn at the beat `at` of drop `own` is by the beat `now` of drop `index`. */
function drawnAt(plan, own, at, index = own, now = at) {
  const { x, y, share } = penAt(plan, plan.drops[own], at);
  return carried(plan.drops, own, index, x, y, share, pouredAt(plan.grid, plan.drops[index], now));
}

test('all the drops of a mix cover the frame, and every track pours at a place of its own', () => {
  const { drops } = planDrops(gridWith(12));
  close(drops.reduce((sum, drop) => sum + drop.area, 0), Math.PI * FULL_RADIUS ** 2, 1, 'area of all ink');
  const starts = drops.filter(drop => drop.first);
  assert.equal(starts.length, 12);
  assert.equal(new Set(starts.map(drop => drop.centre.map(Math.round).join())).size, 12);
  for (const { centre, eye, before } of starts) {
    const zoom = zoomAt(Math.sqrt(before / Math.PI) || 1);
    assert.ok(Math.abs(centre[0] - eye[0]) * zoom < 960 && Math.abs(centre[1] - eye[1]) * zoom < 540, 'pours inside the frame');
  }
});

test('the plan of a mix is the same every time, also with a hundred tracks', () => {
  for (const tracks of [6, 100]) {
    const plan = () => { const made = planDrops(gridWith(tracks)); return made.drops.map((drop, i) => [drop.centre, drawnAt(made, i, (drop.from + drop.to) / 2)]); };
    assert.deepEqual(plan(), plan());
  }
});

test('a drop pushes older ink outwards without changing how much there is', () => {
  const { drops } = planDrops(gridWith(4)), [first, second] = drops;
  const before = rim(first), after = before.map(point => pushed(second, ...point));
  close(areaOf(after), areaOf(before) + second.area, areaOf(after) * .03, 'ink inside the first ring');
});

test('a rim is closed and a drop is poured from nothing to all of it', () => {
  const grid = gridWith(4), drop = planDrops(grid).drops[5], [a, b] = [rimAt(drop, 0), rimAt(drop, 1)];
  close(a[0], b[0], 1e-6); close(a[1], b[1], 1e-6);
  let last = -1;
  for (let i = 0; i <= 60; i++) {
    const share = pouredAt(grid, drop, drop.from + (drop.to - drop.from) * i / 60);
    assert.ok(share >= last && share <= 1);
    last = share;
  }
  close(pouredAt(grid, drop, drop.from), 0, 1e-3, 'start');
  close(last, 1, 1e-3, 'end');
});

test('the pen draws the whole mix as one line, across every drop and track', () => {
  const plan = planDrops(gridWith(12)), { drops } = plan;
  for (const { index, from, to, first } of drops.slice(1)) {
    // What one drop leaves off is where the next one carries on.
    assert.ok(between(drawnAt(plan, index - 1, from), drawnAt(plan, index, from)) < .5, `${first ? 'track' : 'drop'} at beat ${from}`);
  }
  // And within a drop it never moves further than a pen can in a thirty-second note.
  for (const { index, from, to } of drops) {
    let last = drawnAt(plan, index, from);
    for (let beat = from + 1 / 8; beat <= to; beat += 1 / 8) { const at = drawnAt(plan, index, beat); assert.ok(between(last, at) < 60, `beat ${beat}: ${between(last, at)}`); last = at; }
  }
});

test('the pen reaches the place of a new track in time, and its first turn there closes', () => {
  const plan = planDrops(gridWith(12)), { drops } = plan;
  for (const { index, from, centre, run } of drops.filter(drop => drop.first)) {
    if (index) assert.ok(between(drawnAt(plan, index - 1, from), centre) < 2, `lands in the middle at beat ${from}`);
    const once = run.from + (run.leave - run.from) / run.turns, closing = drops.findLast(drop => drop.from <= once);
    const start = drawnAt(plan, index, from, closing.index, once), end = drawnAt(plan, closing.index, once);
    assert.ok(between(start, end) < .01 * between(end, closing.centre), `the turn begun at beat ${from} is closed`);
    // White marks where a track begins, and fades once its outline is complete.
    assert.equal(lookOf(plan, closing, once).white, 1);
    assert.equal(lookOf(plan, closing, once + (once - from) * .2).white, 0);
  }
});

test('every turn lies inside the one before, so the line never crosses itself in a track', () => {
  for (const tracks of [2, 6, 20]) {
    const plan = planDrops(gridWith(tracks)), { drops } = plan;
    for (const { index, from, to, run, centre } of drops) for (let beat = from; beat < Math.min(to, run.leave); beat += 1 / 8) {
      const before = beat - (run.leave - run.from) / run.turns;
      if (before < run.from + .5) continue;       // the first turn, and where it closes
      const own = drops.findLast(drop => drop.from <= before).index;
      const outside = between(drawnAt(plan, own, before, index, beat), centre), here = between(drawnAt(plan, index, beat), centre);
      assert.ok(here < outside, `beat ${beat} of ${tracks} tracks: ${here} vs ${outside}`);
    }
  }
});

test('ridges stay inside the print, keep their distance and leave no bare patches', () => {
  for (const index of [0, 1, 2, 5]) {
    const ridges = ridgesOf(index), points = ridges.flatMap((ridge, number) => ridge.map(([x, y]) => [x, y, number]));
    assert.ok(points.every(([x, y]) => edgeAt(x, y) < 1));
    for (const ridge of ridges) for (let i = 1; i < ridge.length; i++) {
      // Only the step that closes a ring may be longer.
      const closing = ridge[0] === ridge.at(-1) && (i === 1 || i === ridge.length - 1);
      assert.ok(Math.hypot(ridge[i][0] - ridge[i - 1][0], ridge[i][1] - ridge[i - 1][1]) < STEP * (closing ? 2.2 : 1.01), 'ridges have no gaps');
    }
    let tight = 0;
    for (let i = 0; i < points.length; i += 7) if (points.some(([x, y, number]) => number !== points[i][2] && Math.hypot(x - points[i][0], y - points[i][1]) < GAP * .6)) tight++;
    assert.ok(tight < points.length / 7 * .01, `${tight} points too close to another ridge`);
    let bare = 0, all = 0;
    for (let x = -HALF.width; x < HALF.width; x += 20) for (let y = -HALF.height; y < HALF.height; y += 20) if (edgeAt(x, y) < .85) { all++; if (!points.some(point => Math.hypot(point[0] - x, point[1] - y) < GAP * 1.6)) bare++; }
    assert.ok(bare < all * .03, `${bare} of ${all} places are bare`);
  }
});

test('a track always has the same print, and different tracks have different ones', () => {
  assert.equal(ridgesOf(3), ridgesOf(3));
  const shapes = Array.from({ length: 20 }, (_, index) => { const ridges = ridgesOf(index); return `${ridges.length}/${ridges[0][0].map(Math.round)}`; });
  assert.equal(new Set(shapes).size, 20);
});

test('the card has room for every print, as large as they fit', () => {
  const box = { x: 936, y: 104, w: 870, h: 832 };
  let last = Infinity;
  for (const count of [2, 5, 12, 20, 43, 80, 150]) {
    const card = cardOf(count, box, 18);
    assert.ok(card.columns * card.rows >= count);
    assert.ok(card.scale <= last, 'more prints are never larger');
    last = card.scale;
    for (let i = 0; i < count; i++) {
      const [x, y] = card.at(i);
      assert.ok(x - HALF.width * card.scale >= box.x - .01 && x + HALF.width * card.scale <= box.x + box.w + .01, `print ${i} of ${count} across`);
      assert.ok(y - HALF.height * card.scale >= box.y - .01 && y + HALF.height * card.scale + 18 * 1.45 <= box.y + box.h + .01, `print ${i} of ${count} down`);
    }
  }
});
