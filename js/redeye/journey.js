// The mix as a night flight: how far the plane has come at any time, which cities
// it passes and how big they are, where open water lies, and when the music drops.
// Distances are metres along the route. A beat is 34 m, so a bar is one city block
// and the plane covers about 70 m a second. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { blur, mixOf, oncePerMix } from '../atlas-mix/mix-grid.js';
import { colourMixes, smooth, startedAt } from '../atlas-mix/mix-model.js';

export const CELL = 34;                   // metres between two measurements of the land: a beat
const BANDS = 3, WEIGHTS = [1, .5, .35];  // what each band adds to the loudness
const SPEEDS = 4, BINS = 10;              // entries a second in the tables of speed and of levels
const USUAL_BEAT = .48;                   // seconds, at 125 BPM
const FULL_FLIGHT = 360;                  // seconds; in a shorter track everything happens sooner
const SHORTEST_INTRO = 45;                // seconds before the first track that make a city of their own
const CITY = 330;                         // seconds a city lasts in a mix whose tracks aren't known
const GAP = 2800;                         // metres over which a city begins and ends
const DEPARTURE = 1500, ARRIVAL = 3650;   // metres before the first city begins, and after the last one ends
export const TAKE_OFF = 9, LANDING = 11;  // seconds on the runway

/** Position of the plane by time. The speed follows the tempo, smoothed over a few
 * seconds where it changes; the plane starts from rest and comes to rest again. */
function travelOf(pages, duration, scale) {
  // One factor for the whole mix keeps the speed sensible at any tempo.
  const middle = pages.map(page => page.beat).sort((a, b) => a - b)[pages.length >> 1];
  const metres = CELL * 2 ** Math.round(Math.log2(middle / USUAL_BEAT));
  const count = Math.max(2, Math.ceil(duration * SPEEDS)), step = duration / count;
  const speeds = blur(Array.from({ length: count }, (_, i) => metres / pages[startedAt(pages, (i + .5) * step)].beat), 5 * SPEEDS);
  const places = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) {
    const time = (i + .5) * step, rolling = smooth(time / (TAKE_OFF * scale)) * smooth((duration - time) / (LANDING * scale));
    places[i + 1] = places[i] + speeds[i] * step * Math.max(1e-4, rolling);
  }
  function metresAt(time) {
    const at = clamp(time / step, 0, count), i = Math.min(count - 1, Math.floor(at));
    return places[i] + (places[i + 1] - places[i]) * (at - i);
  }
  function timeAt(place) {
    if (!(place > 0)) return 0;
    if (place >= places[count]) return duration;
    let low = 0, high = count - 1;
    while (low < high) { const half = (low + high + 1) >> 1; if (places[half] <= place) low = half; else high = half - 1; }
    return (low + (place - places[low]) / (places[low + 1] - places[low])) * step;
  }
  return { end: places[count], metresAt, timeAt };
}

/** Average levels over any stretch of time, from running sums. */
function levelsOf(A) {
  const count = Math.max(1, Math.ceil(A.duration * BINS)), sums = new Float64Array((count + 1) * BANDS), hits = new Uint32Array(count), samples = A.levels.length / BANDS;
  for (let i = 0; i < samples; i++) {
    const bin = Math.min(count - 1, Math.floor(i / A.levelRate * BINS));
    hits[bin]++;
    for (let band = 0; band < BANDS; band++) sums[(bin + 1) * BANDS + band] += A.levels[i * BANDS + band] / 255;
  }
  for (let bin = 0; bin < count; bin++) for (let band = 0; band < BANDS; band++) {
    sums[(bin + 1) * BANDS + band] = sums[bin * BANDS + band] + sums[(bin + 1) * BANDS + band] / Math.max(1, hits[bin]);
  }
  const until = (band, time) => {
    const at = clamp(time * BINS, 0, count), i = Math.min(count - 1, Math.floor(at));
    return sums[i * BANDS + band] + (sums[(i + 1) * BANDS + band] - sums[i * BANDS + band]) * (at - i);
  };
  /** Average level of a band, 0–1. A stretch that reaches beyond the mix is cut short. */
  const average = (band, from, to) => {
    from = clamp(from, 0, count / BINS); to = clamp(to, 0, count / BINS);
    return to - from > 1e-6 ? (until(band, to) - until(band, from)) / ((to - from) * BINS) : 0;
  };
  return { average, loudness: (from, to) => WEIGHTS.reduce((sum, weight, band) => sum + weight * average(band, from, to), 0) };
}

/** One city per track. A mix whose tracks aren't known is cut at its quietest
 * moments, into stretches about as long as a track. */
function citiesOf(mix, duration, { average, loudness }) {
  let cities;
  if (mix.titled) {
    cities = mix.chapters.map(({ index, number, start, end }) => ({ chapter: index, number, start, end }));
    if (cities.length > 1 && !cities[0].number && cities[0].end < SHORTEST_INTRO) cities.splice(0, 2, { ...cities[1], start: 0 });
  } else {
    const count = Math.max(1, Math.round(duration / CITY)), length = duration / count, cuts = [0];
    for (let i = 1; i < count; i++) {
      let best = i * length, least = Infinity;
      for (let time = (i - .3) * length; time <= (i + .3) * length; time += 1) {
        const cost = loudness(time - 10, time + 10) * (1 + .3 * Math.abs(time / length - i));
        if (cost < least) { least = cost; best = time; }
      }
      cuts.push(best);
    }
    cities = cuts.map((start, i) => ({ chapter: 0, number: 0, start, end: cuts[i + 1] ?? duration }));
  }
  const shares = colourMixes(cities.map(({ start, end }) => ({ sums: [0, 1, 2].map(band => average(band, start, end)), samples: 1 })));
  return cities.map((city, index) => {
    // Colours further apart than in the flat pictures, as the land is dark.
    const strong = shares[index].map(share => share ** 2.6), sum = strong.reduce((a, b) => a + b);
    return { index, ...city, shares: strong.map(share => share / sum) };
  });
}

const quantile = (list, share) => Float32Array.from(list).sort()[Math.floor(share * (list.length - 1))] ?? 0;

/** Everything the land and the camera need to know about a mix. */
export const journeyOf = (A, mix) => oncePerMix(A, mix, 'journey', () => plan(A, mix));

function plan(A, mix) {
  const { duration } = A, scale = clamp(duration / FULL_FLIGHT, .05, 1);
  const { end, metresAt, timeAt } = travelOf(mix.pages, duration, scale), levels = levelsOf(A);
  const cities = citiesOf(mix, duration, levels).map(city => ({ ...city, from: metresAt(city.start), to: metresAt(city.end) }));

  // How much of the bass is missing, against what is usual in the track: 0 in the
  // groove, 1 in a breakdown.
  const bassIn = (from, to) => quantile(Array.from({ length: Math.max(1, Math.floor((to - from) / 4)) }, (_, i) => levels.average(0, from + i * 4, from + i * 4 + 4)), .6);
  const usual = bassIn(0, duration);
  for (const city of cities) city.bass = Math.max(bassIn(city.start, city.end), usual * .4);
  function missing(time) {
    const { bass } = cities[startedAt(cities, time)];
    return bass > 1e-3 ? 1 - smooth((levels.average(0, time - 1.9, time + 1.9) / bass - .22) / .5) : 0;
  }

  // The land at every beat of the way.
  const count = Math.max(2, Math.ceil(end / CELL)), loud = new Float32Array(count), water = new Float32Array(count), town = new Float32Array(count), city = new Uint16Array(count);
  for (let i = 0, k = 0; i < count; i++) {
    const place = i * CELL, time = timeAt(place);
    while (k < cities.length - 1 && cities[k + 1].from <= place) k++;
    const { from, to } = cities[k], gap = Math.min(GAP, (to - from) * .3), clear = [k ? 0 : DEPARTURE * scale, k < cities.length - 1 ? 0 : ARRIVAL * scale];
    city[i] = k;
    loud[i] = levels.loudness(time - 5.8, time + 5.8);
    // Fields lie between two cities, and around both airports.
    town[i] = smooth((place - from - clear[0]) / gap) * smooth((to - place - clear[1]) / gap);
    let calm = 0;
    for (let j = -4; j <= 4; j++) calm += missing(clamp(time + j * .96, 0, duration)) / 9;
    const fromPorts = Math.min(place - 6500 * scale, end - 8500 * scale - place) / 2500;
    water[i] = smooth(fromPorts) * smooth((calm - .32) / .36) * smooth((place - from - 1700) / 1360) * smooth((to - place - 1700) / 1360);
  }
  // How loud a track is next to the others decides how big its city gets. A mix
  // that is much the same all through has its small differences widened.
  const grooves = loud.filter((_, i) => town[i] > .5 && water[i] < .1), known = grooves.length > 8 ? grooves : loud;
  const most = Math.max(1e-4, quantile(known, .97)), spread = 1 - quantile(known, .1) / most, widen = clamp(.45 / Math.max(.01, spread), 1, 2.5);
  for (let i = 0; i < count; i++) loud[i] = most > 1e-3 ? clamp(1 - (1 - loud[i] / most) * widen, Math.min(.12, loud[i]), 1) : 0;
  for (const it of cities) {
    const own = loud.subarray(Math.floor(it.from / CELL), Math.max(Math.floor(it.from / CELL) + 1, Math.floor(it.to / CELL)));
    it.loud = own.length ? own.reduce((sum, value) => sum + value, 0) / own.length : 0;
  }
  // The plane climbs when the music thins out and comes down to the skyline when
  // it is loud, averaged over a minute.
  const skyline = blur(loud.map((value, i) => value * (1 - .8 * water[i])), 50);

  const read = (list, place) => {
    const at = clamp(place / CELL, 0, count - 1), i = Math.min(count - 2, Math.floor(at));
    return list[i] + (list[i + 1] - list[i]) * (at - i);
  };
  return {
    duration, scale, end, metresAt, timeAt, cities, cells: count, land: { loud, water, town, city },
    drops: dropsOf(A, missing).map(time => ({ time, place: metresAt(time) })),
    loudAt: place => read(loud, place), waterAt: place => read(water, place), skylineAt: place => read(skyline, place),
    townAt: place => place < 0 || place > end ? 0 : read(town, place),
    cityAt: place => city[clamp(Math.floor(place / CELL), 0, count - 1)],
  };
}

/** The moments the bass comes back after a breakdown, found to the kick. */
function dropsOf(A, missing) {
  const drops = [], { levels, levelRate: rate, duration } = A, samples = levels.length / BANDS, half = Math.round(.4 * rate);
  let since = -1;
  for (let time = 0; time < duration; time += .5) {
    const calm = missing(time);
    if (calm > .75) { if (since < 0) since = time; continue; }
    if (since < 0 || calm > .35) continue;
    if (time - since > 4) {
      let best = time, most = -Infinity;
      for (let i = Math.max(half, Math.round((time - 3.5) * rate)); i < Math.min(samples - half, (time + 1.5) * rate); i++) {
        let rise = 0;
        for (let j = 0; j < half; j++) rise += levels[(i + j) * BANDS] - levels[(i - 1 - j) * BANDS];
        if (rise > most) { most = rise; best = i / rate; }
      }
      drops.push(best);
    }
    since = -1;
  }
  return drops;
}

/** How high the plane flies, 0 on the ground and 1 at its full height. */
export function climbAt({ duration, scale }, time) {
  const ease = value => { const v = clamp(value); return v * v * v * (v * (v * 6 - 15) + 10); };
  return ease((time - 3 * scale) / (95 * scale)) * ease((duration - time - LANDING * .9 * scale) / (125 * scale));
}
/** Shorter tracks leave no time to climb as high. */
export const ceilingOf = ({ duration }) => mixOf(.35, 1, smooth(duration / 300));
