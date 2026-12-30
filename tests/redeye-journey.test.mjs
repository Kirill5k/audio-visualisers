import assert from 'node:assert/strict';
import test from 'node:test';
import { pagesOf } from '../js/atlas-mix/mix-model.js';
import { CELL, climbAt, journeyOf } from '../js/redeye/journey.js';
import { BLOCK, BOX, LAMP, OFFICE, SIDE, STRETCH, TOWER, buildStretch, pick, siteAt } from '../js/redeye/city.js';
import { FLIGHT_DEFAULTS, FLIGHT_RANGES, HEIGHT_STEPS, RUNWAYS, aside, bend, flightAt, heightAt, stepOf, viewOf } from '../js/redeye/route.js';

const close = (actual, expected, tolerance, message = 'value') => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const RATE = 62.5, VIEW = viewOf({});

/** Levels of a mix with a kick on every beat. `rests` are the seconds of a track in
 * which its bass is gone, `parts` how strong each band is. */
function mixOfTracks(tracks) {
  const duration = tracks.reduce((sum, { seconds }) => sum + seconds, 0), count = Math.round(duration * RATE), levels = new Uint8Array(count * 3);
  let track = 0, start = 0;
  for (let i = 0; i < count; i++) {
    const time = i / RATE;
    while (track < tracks.length - 1 && time >= start + tracks[track].seconds) start += tracks[track++].seconds;
    const { bpm = 125, loud = 1, rests = [], parts = [1, 1, 1] } = tracks[track], since = time - start, hit = Math.exp(-(since * bpm / 60 % 1) * 7);
    const bass = rests.some(([from, to]) => since >= from && since < to) ? .02 : 1;
    levels.set([(60 + 170 * hit) * loud * parts[0] * bass, 120 * loud * parts[1], 90 * loud * parts[2]], i * 3);
  }
  return { duration, levels, levelRate: RATE, store: new Map() };
}
const listOf = tracks => { let time = 0; return tracks.map((track, i) => { const entry = { time, title: `Track ${i + 1}` }; time += track.seconds; return entry; }); };
const flightOver = (tracks, { titled = true, setlist = titled ? listOf(tracks) : [] } = {}) => { const A = mixOfTracks(tracks); return journeyOf(A, pagesOf(A, setlist)); };
const even = (count, seconds) => Array.from({ length: count }, (_, i) => ({ seconds, bpm: 122 + i % 5, loud: [1, .8, .55][i % 3], rests: [[seconds * .45, seconds * .55]] }));

const MIX = [{ seconds: 300 }, { seconds: 330, loud: .5, bpm: 128 }, { seconds: 360, rests: [[150, 190]] }], JOURNEY = flightOver(MIX);

test('the plane only ever moves ahead, and times and places match', () => {
  const { duration, end, metresAt, timeAt } = JOURNEY;
  assert.equal(metresAt(0), 0);
  assert.equal(metresAt(duration), end);
  let before = -1;
  for (let time = 0; time <= duration; time += .7) {
    const place = metresAt(time);
    assert.ok(place > before, `further along at ${time} s`);
    close(timeAt(place), time, .01, 'the time that belongs to a place');
    before = place;
  }
  assert.equal(timeAt(-50), 0);
  assert.equal(timeAt(end + 50), duration);
});

test('a beat is one cell of land, in any tempo', () => {
  const speed = time => JOURNEY.metresAt(time + 5) - JOURNEY.metresAt(time - 5);
  close(speed(150), 10 * 125 / 60 * CELL, 12, 'metres in ten seconds at 125 BPM');
  close(speed(450), 10 * 128 / 60 * CELL, 12, 'metres in ten seconds at 128 BPM');
  const slow = flightOver([{ seconds: 400, bpm: 80 }]), fast = flightOver([{ seconds: 400, bpm: 174 }]);
  for (const { end } of [slow, fast]) assert.ok(end / 400 > 45 && end / 400 < 105, `${end / 400} m/s is a sensible speed`);
});

test('it starts and lands at rest on its two runways', () => {
  const { duration, end } = JOURNEY, first = flightAt(JOURNEY, 0, VIEW), last = flightAt(JOURNEY, duration, VIEW);
  for (const at of [first, last]) { close(at.altitude, 3.2, .01, 'height of the camera on the ground'); close(at.x, 0, 1e-9); close(at.roll, 0, 1e-9); }
  assert.ok(first.camera >= RUNWAYS[0][0] && last.camera - end >= RUNWAYS[1][0] && last.camera - end <= RUNWAYS[1][1]);
  assert.ok(JOURNEY.metresAt(1) < 5 && end - JOURNEY.metresAt(duration - 1) < 5);
  const highest = flightAt(JOURNEY, 450, VIEW);
  assert.ok(highest.altitude > 400 && highest.climb === 1);
});

test('every track is a city, and an untitled mix is cut at its quiet moments', () => {
  assert.deepEqual(JOURNEY.cities.map(({ number, start, end }) => [number, start, end]), [[1, 0, 300], [2, 300, 630], [3, 630, 990]]);
  JOURNEY.cities.forEach(({ from, to }, i) => { assert.equal(JOURNEY.cityAt((from + to) / 2), i); assert.ok(JOURNEY.townAt((from + to) / 2) > .9); assert.ok(JOURNEY.townAt(from) < .02, 'fields between two cities'); });
  assert.equal(flightOver(even(47, 40)).cities.length, 47);

  const A = mixOfTracks([{ seconds: 340 }, { seconds: 20, loud: .15 }, { seconds: 300 }]), { cities } = journeyOf(A, pagesOf(A, []));
  assert.equal(cities.length, 2);
  close(cities[1].start, 350, 12, 'the cut lies in the quiet part');
  assert.equal(cities[1].number, 0, 'and has no number to show');
});

test('a short intro belongs to the first city', () => {
  const { cities } = flightOver(MIX, { setlist: [{ time: 20, title: 'First' }, { time: 300, title: 'Second' }] });
  assert.deepEqual(cities.map(({ number, start }) => [number, start]), [[1, 0], [2, 300]]);
});

test('louder tracks are bigger cities, and the plane flies higher over quiet ones', () => {
  assert.ok(JOURNEY.cities[0].loud > JOURNEY.cities[1].loud + .2);
  assert.ok(flightAt(JOURNEY, 465, VIEW).altitude > flightAt(JOURNEY, 200, VIEW).altitude * 1.15);
  for (const { shares } of JOURNEY.cities) close(shares.reduce((a, b) => a + b), 1, 1e-9, 'shares of the three colours');
});

test('a breakdown opens a bay, and the bass that comes back is a drop', () => {
  const [drop, ...others] = JOURNEY.drops;
  assert.equal(others.length, 0);
  close(drop.time, 630 + 190, .1, 'found to the kick');
  assert.ok(JOURNEY.waterAt(JOURNEY.metresAt(630 + 170)) > .8);
  assert.ok(JOURNEY.waterAt(JOURNEY.metresAt(150)) < .05);
});

test('short tracks, silence and three hours are all worth a flight', () => {
  for (const tracks of [[{ seconds: 4 }], [{ seconds: 30 }], [{ seconds: 90, loud: 0 }], even(3, 3600)]) {
    const journey = flightOver(tracks, { titled: false }), { duration, land } = journey;
    for (const list of [land.loud, land.water, land.town]) assert.ok(list.every(value => value >= 0 && value <= 1));
    for (let i = 0; i <= 40; i++) for (const value of Object.values(flightAt(journey, duration * i / 40, VIEW))) assert.ok(Number.isFinite(value), `at ${i / 40} of ${duration} s`);
    assert.ok(climbAt(journey, 0) === 0 && climbAt(journey, duration) === 0);
    const stretch = buildStretch(journey, 0);
    assert.ok(stretch.box.every(Number.isFinite) && stretch.lamp.every(Number.isFinite));
  }
});

test('the camera moves calmly', () => {
  let before = flightAt(JOURNEY, 0, VIEW);
  for (let time = 1 / 60; time < JOURNEY.duration; time += 1 / 60) {
    const at = flightAt(JOURNEY, time, VIEW);
    if (Math.abs(at.altitude - before.altitude) > .5 || Math.abs(at.yaw - before.yaw) > .002 || Math.abs(at.roll - before.roll) > .002 || Math.abs(at.camera - before.camera) > 3) assert.fail(`jumps at ${time.toFixed(2)} s`);
    before = at;
  }
});

test('the height slider reaches both ends and finds the default', () => {
  const [low, high] = FLIGHT_RANGES.flightHeight;
  assert.deepEqual([heightAt(0), heightAt(HEIGHT_STEPS), heightAt(stepOf(FLIGHT_DEFAULTS.flightHeight))], [low, high, FLIGHT_DEFAULTS.flightHeight]);
  for (let height = low; height <= high; height += 50) close(heightAt(stepOf(height)), height, 5, 'there and back');
  assert.deepEqual([viewOf({ flightHeight: 9e9 }).height, viewOf({ lookDown: NaN }).down], [high, FLIGHT_DEFAULTS.lookDown * Math.PI / 180]);
  assert.deepEqual([viewOf({ lampGlow: 0 }).lamps, viewOf({ dropBeams: 50 }).beams, viewOf({ routeLine: false }).line], [0, .5, false]);
});

// ── The land ────────────────────────────────────────────────────────────────

const boxesOf = ({ start, box }) => Array.from({ length: box.length / BOX }, (_, i) => { const [place, side, depth, width, height, foot, seed, kind] = box.subarray(i * BOX); return { place: place + start, side, depth, width, height, foot, seed, kind }; });
const middle = Math.floor(JOURNEY.cities[0].to * .5 / STRETCH);

test('a stretch comes out the same whenever it is asked for', () => {
  const once = buildStretch(JOURNEY, middle), other = buildStretch(JOURNEY, middle + 1), again = buildStretch(JOURNEY, middle);
  assert.deepEqual([again.box, again.lamp, again.mask], [once.box, once.lamp, once.mask]);
  assert.notDeepEqual(other.box, once.box);
  assert.ok(once.boxes > 1000 && once.lamps > 1000, `${once.boxes} buildings and ${once.lamps} lamps`);
  assert.equal(once.lamp.length, once.lamps * LAMP);
});

test('a loud city has towers, fields have next to nothing', () => {
  const tall = boxesOf(buildStretch(JOURNEY, middle)).filter(({ kind, height, foot }) => (kind === TOWER || kind === OFFICE) && height + foot > 80);
  assert.ok(tall.length > 10, `${tall.length} towers`);
  const field = buildStretch(JOURNEY, Math.floor(JOURNEY.cities[1].from / STRETCH));
  assert.ok(field.boxes < buildStretch(JOURNEY, middle).boxes / 4);
});

test('nothing is built on the motorway, the runways or water', () => {
  const lanes = 23, last = Math.floor(JOURNEY.end / STRETCH);
  for (const number of [-1, 0, 1, middle, middle + 1, last - 3, last - 2, last - 1, last, last + 1]) for (const { place, side, width, depth, foot, height, kind } of boxesOf(buildStretch(JOURNEY, number))) {
    const near = Math.abs(side) - width / 2;
    for (const [n, [from, to]] of RUNWAYS.entries()) {
      const at = place - n * JOURNEY.end;
      if (at > from && at < to) assert.ok(near > 31, `a building ${near} m from the middle of runway ${n + 1}`);
    }
    if (kind > OFFICE + 1 || foot > 0 || height < 3) continue;
    assert.ok(Math.abs(side - aside(place, JOURNEY.end)) - width / 2 > lanes, `a building ${Math.abs(side - aside(place, JOURNEY.end)) - width / 2} m from the motorway at ${place}`);
  }
  const bay = Math.floor(JOURNEY.metresAt(630 + 172) / STRETCH), stretch = buildStretch(JOURNEY, bay);
  assert.ok(stretch.wettest > .9);
  for (const { place, side, kind, foot } of boxesOf(stretch)) if (kind <= TOWER && foot === 0 && Math.abs(side) > 60) assert.ok(siteAt(JOURNEY, Math.floor(place / BLOCK) * BLOCK + BLOCK / 2, (Math.floor(side / 104) + .5) * 104).water < .35, 'a house in the water');
  assert.ok(boxesOf(stretch).every(({ side }) => Math.abs(side) <= SIDE * 104));
});

test('the numbers that place streets are spread evenly', () => {
  const list = Array.from({ length: 4000 }, (_, i) => pick(i % 80 - 40, Math.floor(i / 80) - 25));
  assert.ok(list.every(value => value >= 0 && value <= 1));
  close(list.reduce((sum, value) => sum + value, 0) / list.length, .5, .02, 'their average');
  assert.equal(pick(-3, 17), pick(-3, 17));
  close(bend(0, JOURNEY.end), 0, 1e-9, 'the bend at the start');
});
