// The land under the plane, one stretch of eight blocks at a time: which places
// are water, houses or towers, and every building, lamp and runway light on them.
// A stretch comes out the same whenever it is asked for. Pure: no DOM, so Node can
// test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { mixOf } from '../atlas-mix/mix-grid.js';
import { smooth } from '../atlas-mix/mix-model.js';
import { CELL } from './journey.js';
import { RUNWAYS, aside, deck } from './route.js';

export const BLOCK = CELL * 4, BLOCKS = 8, STRETCH = BLOCK * BLOCKS;   // metres along the route
export const AVENUE = 104, SIDE = 52, WIDE = SIDE * AVENUE;           // metres and blocks to either side
export const ACROSS = BLOCKS * 4 + 1, ALONG = 257;                    // samples of the mask, along the route and across it
/** Numbers per building: place, side, depth, width, height, foot, seed, kind. */
export const BOX = 8;
/** Numbers per lamp: place, side, height, kind, power, rank, seed. Lamps of a high
 * rank go out first in the distance. */
export const LAMP = 7;
export const HOUSE = 0, FLATS = 1, OFFICE = 2, TOWER = 3, HALL = 4, STEEL = 5, DECK = 6;
export const STREET = 0, MAIN = 1, GARDEN = 2, BEACON = 3, FLOOD = 4, CABLE = 5, EDGE = 7, GREEN = 8, RED = 9, AMBER = 10, BLUE = 11;

const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j), at = (a, b) => hash(a * 1.37 + b * 57.31 + .17);
  return mixOf(mixOf(at(i, j), at(i + 1, j), u), mixOf(at(i, j + 1), at(i + 1, j + 1), u), v);
}
const bell = value => Math.exp(-value * value);
/** A repeatable number for two whole ones, the same here as in the shaders. */
export function pick(a, b) {
  let h = Math.imul(a + 40503 | 0, 0x27d4eb2d) ^ Math.imul(b + 9973 | 0, 0x165667b1);
  h = Math.imul(h ^ h >>> 15, 0x85ebca6b); h ^= h >>> 13;
  return (h >>> 8 & 0xffff) / 65535;
}

/** What lies at a place, each 0–1: `water` of a bay or river, how densely built the
 * `city` is and how much of it is `tower`s. */
export function siteAt(journey, place, side) {
  const shore = place + 520 * (noise(side / 1500 + 7, place / 4000) - .5) + 170 * (noise(side / 420, place / 600 + 3) - .5);
  const bay = smooth((journey.waterAt(shore) - .42) / .16), town = journey.townAt(place), loud = journey.loudAt(place);
  // Every city has a river, on the left and on the right in turn.
  const k = journey.cityAt(place), bed = (k % 2 ? 1 : -1) * (1750 + 420 * Math.sin(place / 2600 + k) + 150 * Math.sin(place / 900));
  const river = smooth((95 + 60 * noise(place / 1700, 4.2) - Math.abs(side - bed)) / 26) * smooth(town * 3);
  const reach = 900 + 3900 * loud * loud, body = Math.exp(-((Math.abs(side) / reach) ** 2.4)), patches = noise(place / 900 + 11, side / 900 - 5);
  const centre = clamp(1.25 * town * body * (.42 + .95 * patches) * (.45 + .75 * loud));
  const suburb = .10 * town * bell(side / 7000) * (noise(place / 700, side / 700 + 40) > .52 ? 1 : .2);
  const tower = clamp(town * smooth((loud - .50) / .30) * bell(side / 980) * (.35 + noise(place / 520 + 3, side / 520 + 9)));
  return { water: Math.max(bay, river), bay, city: Math.max(centre, suburb), tower };
}

// Small streets come and go, which breaks the grid into blocks of different sizes.
const hasStreet = (bar, j) => bar % 4 === 0 || pick(bar, Math.floor(j / 4)) > .34;
const hasAvenue = (j, bar) => j % 4 === 0 || pick(j + 5000, Math.floor(bar / 4)) > .30;

/** Whether a stretch is part of an airport, where nothing is built near the route. */
const isAirport = (start, end) => start < 2100 || start > end - 2600;

/** The stretch with this number. `box` and `lamp` hold the numbers listed above;
 * the ground is painted from `mask`: water, city, bay and tone of the lamps. */
export function buildStretch(journey, number) {
  const start = number * STRETCH, box = [], lamp = [], at = (along, side) => siteAt(journey, start + along, side);
  let seed = number * 9176.3, wettest = 0;
  const random = () => hash(seed += 1.618);
  const put = (along, side, depth, width, height, foot, kind) => box.push(along, side, depth, width, height, foot, random(), kind);
  const light = (along, side, height, kind, power, rank) => lamp.push(along, side, height, kind, power, rank, random());

  const mask = new Uint8Array(ACROSS * ALONG * 4);
  for (let j = 0; j < ALONG; j++) for (let i = 0; i < ACROSS; i++) {
    const side = (j / (ALONG - 1) * 2 - 1) * WIDE, site = at(i * CELL, side);
    mask.set([site.water * 255, site.city * 255, site.bay * 255, noise((start + i * CELL) / 1300 + 90, side / 1300) * 255], (j * ACROSS + i) * 4);
    wettest = Math.max(wettest, site.water);
  }

  const airport = isAirport(start, journey.end), site = { journey, start, number, airport, at, random, put, light };
  for (let i = 0; i < BLOCKS; i++) for (let j = -SIDE; j < SIDE; j++) block(site, i, j);
  if (airport) runways(site); else bridge(site);
  motorwayLamps(site);
  return { number, start, airport, wettest, mask, box: new Float32Array(box), boxes: box.length / BOX, lamp: new Float32Array(lamp), lamps: lamp.length / LAMP };
}

/** One block of the city: the lamps along two of its streets, and what stands
 * between them. */
function block(site, i, j) {
  const { journey, start, number, airport, at, random, put, light } = site;
  const bar = number * BLOCKS + i, along = i * BLOCK + BLOCK / 2, side = (j + .5) * AVENUE;
  if (airport && Math.abs(side) < 900) return;
  const turned = aside(start + along, journey.end);
  if (turned && Math.abs(side - turned) < 90) return;       // the motorway passes here
  const here = at(along, side), dry = here.water < .3;
  const mainStreet = bar % 4 === 0, mainAvenue = j % 4 === 0;
  if (here.city > .03) streetLamps(site, i, j, here, { dry, mainStreet, mainAvenue, street: hasStreet(bar, j), avenue: hasAvenue(j, bar) });
  else if (dry && random() < .035) {
    // A lonely farm with a lamp in its yard.
    const place = along + (random() - .5) * 90, x = side + (random() - .5) * 70;
    if (Math.abs(x) > 60) { put(place, x, 14, 9, 6, 0, HOUSE); light(place + 12, x + 5, 6, GARDEN, .5, random() * .6); }
  }
  if (!dry || here.city < .05) return;
  if (hash((bar * 211 + j) * 7.13 + .31) < .045 && here.tower < .8) {
    // A park.
    for (let n = 0; n < 7; n++) light(along + (random() - .5) * 90, side + (random() - .5) * 66, 4, GARDEN, .35, .4 + random() * .6);
    return;
  }

  // The ground between the streets, clear of the motorway in the middle.
  const a0 = i * BLOCK + (mainStreet ? 19 : 11), a1 = (i + 1) * BLOCK - ((bar + 1) % 4 === 0 ? 19 : 11);
  const b0 = Math.max(j * AVENUE + (mainAvenue ? 19 : 11), j === 0 ? 38 : -Infinity), b1 = Math.min((j + 1) * AVENUE - ((j + 1) % 4 === 0 ? 19 : 11), j === -1 ? -38 : Infinity);
  const depth = a1 - a0, width = b1 - b0;
  if (width < 16) return;
  /** Shares the block out into n × m plots. */
  const plots = (n, m, build) => {
    for (let u = 0; u < n; u++) for (let v = 0; v < m; v++) build(a0 + (u + .5) * depth / n, b0 + (v + .5) * width / m, depth / n, width / m, v);
  };
  const dense = here.city + (random() - .5) * .22, high = here.tower + (random() - .5) * .16;
  const industry = noise((start + along) / 1600 + 31, side / 1600) > .80 && high < .3 && random() < .75;
  if (high > .46) plots(random() < .4 ? 1 : 2, width > 60 && random() < .7 ? 2 : 1, (place, x, d, w) => tower(site, high, place, x, d, w));
  else if (industry && dense > .15) plots(1, random() < .5 ? 2 : 1, (place, x, d, w) => {
    put(place, x, d * .8, w * .74, 8 + 7 * random(), 0, HALL);
    for (let n = 0; n < 4; n++) light(place + (n % 2 - .5) * d * .9, x + ((n >> 1) - .5) * w * .86, 12, FLOOD, 1.1, .1 + random() * .5);
  });
  else if (dense > .50) plots(4, 2, (place, x, d, w, v) => {
    if (random() < .10) return;
    const height = 11 + 20 * dense * (.3 + random()) + (random() < .07 ? 24 : 0);
    put(place, x + (v ? 1 : -1) * w * .10, d - 1.4 - 3 * random(), w * (.62 + .16 * random()), height, 0, random() < .3 ? OFFICE : FLATS);
  });
  else if (dense > .24) plots(5, 3, (place, x, d, w, v) => {
    if (random() < .22 || (v === 1 && random() < .6)) return;
    put(place, x, d * (.62 + .3 * random()), w * (.52 + .3 * random()), 6.5 + 11 * random() * (.5 + here.city), 0, random() < .75 ? HOUSE : FLATS);
  });
  else plots(5, 3, (place, x) => {
    if (random() > .18 + 2.4 * here.city) return;
    put(place + (random() - .5) * 6, x + (random() - .5) * 8, 11 + 3 * random(), 9 + 3 * random(), 5.5 + 2.5 * random(), 0, HOUSE);
  });
}

function streetLamps({ at, random, light }, i, j, here, { dry, mainStreet, mainAvenue, street, avenue }) {
  const dim = .35 + .65 * here.city;
  /** One lamp, or two facing each other on a main street in the city. */
  const lamps = (place, x, main, n, offset, turn) => {
    const both = main && here.city > .2, hand = n % 2 ? offset : -offset;
    if (!both && here.city < .22 && n % 2) return;
    const put = (by, rank) => light(place + (turn ? 0 : by), x + (turn ? by : 0), 9, main ? MAIN : STREET, dim * (main ? 1.5 : .8), rank);
    put(hand, main ? random() * .4 : .3 + random() * .7);
    if (both) put(-hand, random() * .5);
  };
  if (street && (dry || (mainStreet && here.bay < .3))) for (let n = 0; n < 3; n++) {
    const x = j * AVENUE + 17 + n * 34;
    if (Math.abs(x) < 46 || (!mainStreet && at(i * BLOCK, x).water > .4)) continue;
    lamps(i * BLOCK, x, mainStreet, n, mainStreet ? 13 : 6.5, false);
  }
  if (avenue && j !== 0 && here.bay < .3 && (dry || mainAvenue)) for (let n = 0; n < 4; n++) {
    const place = i * BLOCK + 17 + n * 34;
    if (at(place, j * AVENUE).water > .4) continue;
    lamps(place, j * AVENUE, mainAvenue, n, mainAvenue ? 13 : 6.5, true);
  }
}

/** A tower on its podium, some with a narrower top, a mast and a red light. */
function tower({ random, put, light }, high, place, x, depth, width) {
  const tall = clamp((high - .36) / .6), r = random(), height = 30 + 34 * r + 265 * tall * tall * (r > .62 ? .30 + .70 * random() : .05 + .2 * random());
  const podium = 8 + 9 * random();
  put(place, x, depth - 5, width - 5, podium, 0, OFFICE);
  if (random() < .16) return;
  const share = .56 + .26 * random(), d = Math.min(depth * share, 44), w = Math.min(width * share, 40), kind = random() < .62 ? TOWER : OFFICE;
  if (height > 120 && random() < .6) {
    const cut = height * (.62 + .22 * random());
    put(place, x, d, w, cut - podium, podium, kind); put(place, x, d * .72, w * .72, height - cut, cut, kind);
    if (random() < .5) put(place, x, 2.2, 2.2, height * .16, height, STEEL);
    light(place, x, height * 1.17, BEACON, 1, 0);
  } else {
    put(place, x, d, w, height - podium, podium, kind); put(place + d * .1, x, d * .4, w * .4, 5, height, HALL);
    if (height > 90) light(place, x, height + 7, BEACON, .9, 0);
  }
}

/** Over water the motorway runs on a bridge, with a pair of towers every five bars. */
function bridge({ journey, start, put, light }) {
  for (let beat = 0; beat < BLOCKS * 4; beat++) {
    const along = beat * CELL, height = deck(journey, start + along), turn = Math.round((start + along) / CELL) % 20;
    if (height > 6) {
      put(along + 17, 0, 34.6, 46, 2.6, deck(journey, start + along + 17) - 2.8, DECK);
      if (beat % 2 === 0 && height > 14) for (const x of [-17, 17]) put(along, x, 5, 5, height - 2, 0, STEEL);
    }
    if (height <= 20) continue;
    if (turn === 0) {
      for (const x of [-26, 26]) { put(along, x, 8, 6, 150, 0, STEEL); light(along, x, 152, BEACON, 1, 0); }
      for (const foot of [height + 26, 96, 142]) put(along, 0, 5, 48, 6, foot, STEEL);
    }
    // Lamps along the cables that hang between them.
    for (const part of [0, .25, .5, .75]) {
      const u = (turn + part) / 10 - 1, sag = height + 5 + (141 - height) * u * u;
      for (const x of [-26, 26]) light((beat + part) * CELL, x, sag, CABLE, .55, .05 + .5 * part);
    }
  }
}

function motorwayLamps({ journey, start, light }) {
  for (let beat = 0; beat < BLOCKS * 4; beat++) {
    const along = beat * CELL, height = deck(journey, start + along);
    light(along, aside(start + along, journey.end) + (beat % 2 ? 1.5 : -1.5), height + 13, MAIN, 1.5, (beat % 4) * .2);
    if (journey.townAt(start + along) <= .2) continue;
    for (const x of [22, -22]) light(along + 17, aside(start + along + 17, journey.end) + x, height + 12, MAIN, 1.1, .3 + (beat % 3) * .2);
  }
}

/** The runway the plane leaves from and the one it lands on: their lights, the
 * taxiway beside each, and a terminal with its control tower. */
function runways({ journey, start, put, light }) {
  RUNWAYS.forEach(([first, last], n) => {
    const from = first + n * journey.end, to = last + n * journey.end, hand = n ? 1 : -1;
    const every = (gap, a, b, build) => { for (let place = Math.ceil(Math.max(a, start) / gap) * gap; place < Math.min(b, start + STRETCH); place += gap) build(place - start, place); };
    const once = (place, build) => { if (place >= start && place < start + STRETCH) build(place - start); };
    // Along the edges, amber near the end; then the middle and both thresholds.
    every(50, from, to, (along, place) => { for (const x of [-31, 31]) light(along, x, .6, to - place < 600 ? AMBER : EDGE, 1, 0); });
    every(25, from, to, along => light(along, 0, .1, EDGE, .30, .2));
    for (let x = -30; x <= 30; x += 3) { once(from, along => light(along, x, .4, GREEN, 1, 0)); once(to, along => light(along, x, .4, RED, 1, 0)); }
    if (n) {
      // What guides the plane in: rows of lights before the runway, and four at its side.
      every(30, from - 840, from - 10, (along, place) => {
        const wide = Math.round((from - place) / 30) % 5 === 0;
        for (const x of wide ? [-12, -9, -6, -3, 0, 3, 6, 9, 12] : [-2.4, -.8, .8, 2.4]) light(along, x, 1.5, EDGE, 1.2, 0);
      });
      once(from + 300, along => { for (let j = 0; j < 4; j++) light(along, -50 - j * 8, 1, j < 2 ? RED : EDGE, 1.8, 0); });
    }
    every(40, from + 60, to - 60, along => { for (const x of [-11, 11]) light(along, hand * 150 + x, .4, BLUE, .8, 0); });
    every(BLOCK, from + 420, from + 1500, along => {
      put(along, hand * 330, 126, 34, 15, 0, HALL); put(along, hand * 352, 60, 20, 26, 0, OFFICE);
      for (let j = 0; j < 4; j++) light(along - 51 + j * 34, hand * 268, 22, FLOOD, 1.5, 0);
    });
    once(from + 980, along => { put(along, hand * 400, 9, 9, 52, 0, STEEL); put(along, hand * 400, 15, 15, 9, 52, OFFICE); light(along, hand * 400, 66, BEACON, 1, 0); });
  });
}
