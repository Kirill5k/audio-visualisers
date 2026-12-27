// The one line Ink draws: where the ink is poured, how the pen circles there and
// moves on with the next track, and how the ink carries off what is drawn.
// Pure: no DOM or graphics, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { smooth } from './mix-model.js';
import { BAR, STEPS, blur, fewestBars, mixOf, randomFrom, stretchesOf } from './mix-grid.js';

const TAU = Math.PI * 2;
export const WAVES = 4;                   // currents that stir the water a little with every drop
/** Radius of all the ink of a mix: it ends up covering a bit more than the frame. */
export const FULL_RADIUS = Math.sqrt(1920 * 1080 * 1.12 / Math.PI);
const DROP_BARS = [2, 4, 8, 16, 32], MOST_DROPS = 600, USUAL_DROPS = 470;
const RIM = 64;                           // a rim shows the sixteenth notes of four bars
const OUTLINE = 110, TRIES = 700, CROWD = 24;   // points per track outline, landing places to choose from, and tracks from which on they get fewer
// Where a new track may land, in the frame and measured from its middle.
const BERTH = { x: 600, up: 235, down: 200 };
const HOLE = 1.6, WIDEN = .3;             // area the pen circles, in average drops, and the most of a drop it may widen by
const SWING = .12, FREE = 2.5;            // how far the kicks bend a turn of up to eight bars, and how soon after a track's first turn
const LEAVE = 8, LEAN = .7;               // beats the pen takes to the place of the next track, and how far to the side it sets off
const SPOT = 1;                           // area of the spot where it lands

/** The view starts close in and pulls back as the ink spreads. */
export const zoomAt = radius => (.44 * FULL_RADIUS + .56 * radius) / radius;

/** Where a drop's currents carry a point. `share` is how much of it is poured. */
export function stirred({ wave, amp }, x, y, share = 1) {
  let vx = 0, vy = 0;
  for (let i = 0; i < WAVES; i++) {
    const kx = wave[i * 4], ky = wave[i * 4 + 1], c = amp[i] * Math.cos(kx * x + ky * y + wave[i * 4 + 2]);
    vx += c * ky; vy -= c * kx;
  }
  return [x + share * vx, y + share * vy];
}
/** Where the currents would carry a point from, for it to end up here. */
function unstirred(drop, x, y, share = 1) {
  let from = [x, y];
  for (let i = 0; i < 8; i++) { const to = stirred(drop, ...from, share); from = [from[0] + x - to[0], from[1] + y - to[1]]; }
  return from;
}
/** Where a drop sends a point: outwards, so that the ink keeps its area. `share` is
 * how much of it is poured, and `since` how much was when the point was drawn. */
export function pushed(drop, x, y, share = 1, since = 0) {
  const dx = x - drop.centre[0], dy = y - drop.centre[1], far = Math.sqrt(1 + drop.area * (share - since) / Math.PI / Math.max(1e-8, dx * dx + dy * dy));
  return stirred(drop, drop.centre[0] + dx * far, drop.centre[1] + dy * far, share);
}
/** A point on the rim of a fresh drop, which keeps the rhythm of its bars. */
export function rimAt(drop, turn) {
  const at = turn * RIM, slot = Math.floor(at) % RIM, angle = -Math.PI / 2 + turn * TAU;
  const swell = mixOf(drop.rim[slot], drop.rim[(slot + 1) % RIM], smooth(at % 1)) - drop.mean;
  const radius = Math.sqrt(drop.area / Math.PI) * (1 + .2 * swell);
  return stirred(drop, drop.centre[0] + Math.cos(angle) * radius, drop.centre[1] + Math.sin(angle) * radius);
}

const inside = (outline, x, y) => {
  let hit = false;
  for (let i = 0, j = outline.length - 2; i < outline.length; j = i, i += 2) {
    if (outline[i + 1] > y !== outline[j + 1] > y && x < (outline[j] - outline[i]) * (y - outline[i + 1]) / (outline[j + 1] - outline[i + 1]) + outline[i]) hit = !hit;
  }
  return hit;
};

/** All drops of the mix in order. Every track pours at a place of its own, which
 * drifts with the ink. `eye` is where the view looks once a drop is poured. */
export function planDrops(grid) {
  const bars = fewestBars(grid, DROP_BARS, MOST_DROPS), stretches = stretchesOf(grid, bars), random = randomFrom(8);
  const shares = stretches.map(({ loud, from, to }) => (.5 + .9 * loud) * (to - from)), whole = shares.reduce((sum, share) => sum + share, 0);
  // A mix of few drops is stirred more with each.
  const stir = clamp(USUAL_DROPS / stretches.length, .8, 2.4);
  const places = [], outlines = [], drops = [];
  let area = 0, wave = null, amp = null;
  const lookAt = () => [0, 1].map(k => .5 * places.reduce((sum, place) => sum + place[k], 0) / places.length);

  /** A landing place for the next track, well in the frame and clear of the
   * outlines of the tracks before it. */
  function berth() {
    const zoom = zoomAt(Math.sqrt(area / Math.PI)), eye = lookAt();
    let best = Infinity, at = [0, 0];
    for (let i = 0, tries = TRIES * Math.min(1, CROWD / outlines.length); i < tries; i++) {
      const sx = (random() * 2 - 1) * BERTH.x, sy = mixOf(-BERTH.up, BERTH.down, random()), x = eye[0] + sx / zoom, y = eye[1] + sy / zoom;
      let cost = Math.hypot(sx / 1.8, sy) / 420 + .5 * random(), near = Infinity;
      for (const outline of outlines) {
        if (cost >= best) break;
        if (inside(outline, x, y)) cost += places.length < 3 ? 1.7 : .5;
        for (let k = 0; k < outline.length; k += 4) near = Math.min(near, (outline[k] - x) ** 2 + (outline[k + 1] - y) ** 2);
      }
      cost += 2.5 * clamp(1 - Math.sqrt(near) * zoom / 85);
      if (cost < best) { best = cost; at = [x, y]; }
    }
    return at;
  }

  stretches.forEach((stretch, index) => {
    if (stretch.first) {
      const reach = Math.sqrt(Math.max(area, 9e3) / Math.PI);
      places.push(places.length ? berth() : [0, 0]);
      wave = new Float32Array(WAVES * 4); amp = new Float32Array(WAVES);
      for (let i = 0; i < WAVES; i++) {
        const angle = random() * TAU, k = TAU / (reach * (i < 2 ? 2.3 : 1.15) * (.8 + .5 * random()));
        wave.set([Math.cos(angle) * k, Math.sin(angle) * k, random() * TAU, 0], i * 4);
        amp[i] = (i < 2 ? .0046 : .0024) * stir * reach / k;
      }
    }
    const rim = new Float32Array(RIM), first = stretch.from * STEPS, steps = Math.max(1, Math.round((stretch.to - stretch.from) * STEPS)), folds = Math.max(1, Math.floor(steps / RIM));
    let mean = 0;
    for (let slot = 0; slot < RIM; slot++) {
      for (let fold = 0; fold < folds; fold++) rim[slot] += grid.peak(0, first + (fold * RIM + slot) % steps) / folds;
      mean += rim[slot] / RIM;
    }
    const drop = { ...stretch, index, centre: [...places.at(-1)], area: shares[index] / whole * Math.PI * FULL_RADIUS ** 2, before: area, wave, amp, rim, mean, eye: null };
    for (const outline of outlines) for (let i = 0; i < outline.length; i += 2) [outline[i], outline[i + 1]] = pushed(drop, outline[i], outline[i + 1]);
    if (stretch.first) outlines.push(Float64Array.from({ length: OUTLINE * 2 }, (_, i) => rimAt(drop, (i >> 1) / OUTLINE)[i & 1]));
    places.forEach((place, i) => { places[i] = i < places.length - 1 ? pushed(drop, ...place) : stirred(drop, ...place); });
    drop.eye = lookAt();
    drops.push(drop); area += drop.area;
  });
  const plan = { grid, bars, drops, rhythm: rhythmOf(grid), swing: SWING * Math.min(1, 8 / bars), hole: HOLE * area / drops.length };
  planLine(plan);
  return plan;
}

/** How far each sixteenth note stands out from the bars around it. */
function rhythmOf(grid) {
  const peaks = Float32Array.from({ length: grid.steps }, (_, step) => grid.peak(0, step)), usual = blur(peaks, 2 * BAR * STEPS);
  return peaks.map((peak, step) => peak - usual[step]);
}

/** The way of the pen. In every track it circles where the ink is poured, about one
 * turn to a drop, and sets off in time to be at the next place when that track begins. */
function planLine(plan) {
  const { grid, drops } = plan;
  let angle = -Math.PI / 2;
  for (let first = 0, end; first < drops.length; first = end) {
    for (end = first + 1; end < drops.length && !drops[end].first;) end++;
    const last = drops[end - 1], next = drops[end], run = { from: drops[first].from, leave: last.to, to: last.to, turns: end - first, angle, before: drops[first].before, spot: first && SPOT, closed: Infinity, flight: null };
    let heading = 0;
    if (next) {
      run.leave -= Math.min(LEAVE, (last.to - last.from) / 2);
      // It leaves where its circle is about to point to the next place. The turns are
      // stretched a little for that, but the first one is always completed.
      const goal = unstirred(last, ...next.centre), least = Math.max(1, run.turns - .5);
      heading = Math.atan2(goal[1] - last.centre[1], goal[0] - last.centre[0]) - LEAN;
      const turns = (heading - Math.PI / 2 - angle) / TAU - least;
      run.turns = least + turns - Math.floor(turns);
    }
    const once = run.from + (run.leave - run.from) / run.turns, closing = drops.slice(first, end).findLast(drop => drop.from <= once);
    run.closed = inkAt(run, closing, pouredAt(grid, closing, once));
    for (let i = first; i < end; i++) {
      const drop = drops[i], older = drops[i - 1];
      Object.assign(drop, { run, slip: [0, 0] });
      if (i === first) continue;
      // The currents bend the circle a little: carry on from exactly there.
      const was = circleAt(plan, older, older.to), is = circleAt(plan, drop, drop.from);
      drop.slip = [0, 1].map(k => stirred(older, was.x, was.y)[k] - [is.x, is.y][k]);
    }
    if (!next) break;
    // An arc to the next place, which it reaches from the side where its first turn
    // there begins.
    const { x, y, out: [cos, sin], radius } = circleAt(plan, last, run.leave), goal = unstirred(last, ...next.centre), far = .6 * Math.hypot(goal[0] - x, goal[1] - y), bend = [x - sin * far, y + cos * far];
    angle = Math.atan2(bend[1] - goal[1], bend[0] - goal[0]);
    const spot = Math.sqrt(SPOT / Math.PI), speed = radius * TAU * run.turns / (run.leave - run.from);
    run.flight = { from: [x, y], bend, to: unstirred(last, next.centre[0] + Math.cos(angle) * spot, next.centre[1] + Math.sin(angle) * spot), rate: speed * (run.to - run.leave) / (2 * far), centre: next.centre };
  }
}

/** Ink poured for a track so far. */
const inkAt = (run, drop, share) => drop.before - run.before + drop.area * share;
/** Turns the pen has made round the place of its track. */
const turnAt = (run, beat) => (beat - run.from) / Math.max(1e-6, run.leave - run.from) * run.turns;

/** The circle the pen follows, before a drop's currents. `out` points away from it. */
function circleAt({ grid, rhythm, swing, hole }, drop, beat) {
  const { run } = drop, share = pouredAt(grid, drop, beat), turn = turnAt(run, beat), angle = run.angle + turn * TAU, ink = inkAt(run, drop, share), more = Math.max(0, ink - run.closed);
  // The first turn is the edge of the ink. From then on the circle keeps its size,
  // or gets there slowly, so that every turn lies inside the one before.
  const wider = clamp(hole - run.closed, -WIDEN * more, WIDEN * more), area = Math.max(run.spot, Math.min(ink, run.closed) + wider);
  // It keeps the rhythm of its bars, but closes a track's first turn neatly, and
  // bends as far as there is room for when it carries on inside.
  const at = clamp(beat * STEPS, 0, rhythm.length - 1), step = Math.floor(at), free = turn < 1 ? smooth((1 - turn) * 6) : Math.min(1, FREE * (more - wider) / area);
  const bent = swing * free * mixOf(rhythm[step], rhythm[Math.min(rhythm.length - 1, step + 1)], smooth(at - step));
  const radius = Math.sqrt(area / Math.PI) * (1 + bent), out = [Math.cos(angle), Math.sin(angle)], rest = 1 - smooth((beat - drop.from) / (drop.to - drop.from));
  return { x: drop.centre[0] + out[0] * radius + drop.slip[0] * rest, y: drop.centre[1] + out[1] * radius + drop.slip[1] * rest, share, radius, out, way: 0 };
}

/** Where the pen is at a beat, before the currents of that drop: `pushed` says where
 * the point it draws there is later. `out` is the side away from the ink it goes
 * round, and `way` how far it has come to the next track's place. */
export function penAt(plan, drop, beat) {
  const { run } = drop;
  if (!run.flight || beat <= run.leave) return circleAt(plan, drop, beat);
  // It sets off at the speed of its circle and comes to rest where it lands.
  const { from, bend, to, rate } = run.flight, t = clamp((beat - run.leave) / (run.to - run.leave)), way = rate * t * (1 - t) ** 2 + smooth(t);
  const [x, y] = [0, 1].map(k => mixOf(mixOf(from[k], bend[k], way), mixOf(bend[k], to[k], way), way)), [vx, vy] = [0, 1].map(k => mixOf(bend[k] - from[k], to[k] - bend[k], way)), speed = Math.max(1e-9, Math.hypot(vx, vy));
  return { x, y, share: pouredAt(plan.grid, drop, beat), radius: Infinity, out: [vy / speed, -vx / speed], way };
}

/** Where a point drawn during the drop `from` is once `share` of the drop `to` is
 * poured. `since` is how much of its own drop was poured when it was drawn. */
export function carried(drops, from, to, x, y, since, share) {
  let at = [x, y];
  for (let i = from; i <= to; i++) { at = pushed(drops[i], ...at, i === to ? share : 1, since); since = 0; }
  return at;
}

/** Colour and weight of the line at a beat: `white`, a share, is 1 in a track's
 * first turn, which marks where the track begins. */
export function lookOf({ drops }, drop, beat) {
  const { run } = drop, turn = turnAt(run, beat), t = (beat - drop.from) / (drop.to - drop.from), other = drops[drop.index + (t < .5 ? -1 : 1)] ?? drop;
  const loud = mixOf(drop.loud, other.loud, Math.abs(t - .5)), white = run.flight && beat > run.leave ? smooth((beat - run.leave) / (run.to - run.leave)) : turn <= 1 ? 1 : 1 - smooth((turn - 1) * 6);
  return { white, alpha: mixOf(.4 + .5 * loud, .95, white), width: mixOf(1 + .85 * loud, 2, white) };
}

/** How much of a drop is poured at a beat, 0–1. Ink comes with the kicks: the
 * share follows the bass so far, a gulp with every sixteenth note. */
export function pouredAt(grid, drop, beat) {
  const first = Math.round(drop.from * STEPS), steps = Math.max(1, Math.round(drop.to * STEPS) - first);
  if (!drop.sums) {
    drop.sums = new Float32Array(steps + 1);
    for (let i = 0; i < steps; i++) drop.sums[i + 1] = drop.sums[i] + .15 + grid.peak(0, first + i) ** 2;
  }
  const at = clamp(beat * STEPS - first, 0, steps - 1e-6), i = Math.floor(at);
  // Never quite nothing, or the view of the first drop would be endlessly close.
  return Math.max(1e-6, mixOf(drop.sums[i], drop.sums[i + 1], 1 - (1 - (at - i)) ** 3) / drop.sums[steps]);
}
