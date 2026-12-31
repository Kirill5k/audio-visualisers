// The star chart of Zodiac: a constellation for every track, made from its notes, and
// where the chart is seen from. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { finale, mixOf, randomFrom } from './mix-grid.js';
import { smooth } from './mix-model.js';
import { NOTES } from './sound-model.js';

const TAU = Math.PI * 2, GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const MIDDLE = [960, 482];         // of the view
const APART = 176, STRETCH = [1.66, .86]; // how far constellations stand from each other
const LEAN = 1.3;                         // radians between the two steepest ones
const PHRASE = 48, FEWEST = 6, MOST = 13; // beats to a bright star, and how many a constellation has
const CROWD = 2200, RIVER = 5200;         // faint stars all over the sky, and in its milky way
const MOVE = 24;                          // most seconds the view takes to the next constellation
const NEAREST = 2.5, FURTHEST = 1.02;     // how much the chart is magnified at first, and from the twelfth track on
const SIDE = 40;                          // kept free around the whole chart

/** Lays out the chart. `dust` are the faint stars, two for each beat: the notes that
 * stood out most. `majors` are the loudest notes of longer stretches, and `links`
 * join them. `sky` is there from the start. */
export function skyOf(grid, sound) {
  const random = randomFrom(31), bell = () => Math.sqrt(-2 * Math.log(Math.max(1e-6, random()))) * Math.cos(TAU * random());
  const places = [], dust = [], majors = [], links = [], boxes = [], box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const part of grid.parts) {
    const far = APART * Math.sqrt(part.index + .3), turn = part.index * GOLDEN + .5, cx = far * Math.cos(turn) * STRETCH[0], cy = far * Math.sin(turn) * STRETCH[1];
    const from = grid.beatAt(part.start), to = grid.beatAt(part.end), lean = (random() - .5) * LEAN, axis = [Math.cos(lean), Math.sin(lean) * .82], long = 168 + 30 * random(), high = 116;
    places.push([cx, cy]);
    const put = (t, v) => { const a = (t - .5) * 2 * long, b = (v - .5) * 2 * high; return [cx + axis[0] * a - axis[1] * b, cy + axis[1] * a + axis[0] * b]; };
    const colour = (pitch, white) => (pitch < .33 ? [1, 0, 0] : pitch < .68 ? [0, 1, 0] : [0, 0, 1]).map((share, k) => (.5 * share + .5 * part.shares[k]) * (1 - white));
    const usual = Array.from({ length: NOTES }, (_, note) => sound.average(note, from, to));
    /** The note that stands out most between two beats. */
    function loudest(a, b, first, last, chance) {
      let best = -9, found = first;
      for (let note = first; note < last; note++) { const value = sound.average(note, a, b) - usual[note] + chance * random(); if (value > best) { best = value; found = note; } }
      return { note: found, best };
    }

    const count = clamp(Math.round((to - from) / PHRASE), FEWEST, MOST), stars = [];
    const raw = Array.from({ length: count }, (_, k) => { const a = mixOf(from, to, k / count), b = mixOf(from, to, (k + 1) / count); return { beat: a, note: loudest(a, b, 2, NOTES - 2, .02).note, loud: grid.loudness(a, b) }; });
    const lowest = Math.min(...raw.map(({ note }) => note)), highest = Math.max(lowest + 1, ...raw.map(({ note }) => note));
    raw.forEach(({ beat, note, loud }, k) => {
      const [x, y] = put((k + .5) / count + .05 * bell(), .04 + .92 * mixOf((note - lowest) / (highest - lowest), random(), .35)), time = grid.timeOf(beat), pitch = note / (NOTES - 1);
      // Each is joined to the nearest star before it, now and then to two.
      const near = stars.map((star, j) => ({ star, away: Math.hypot(star.x - x, star.y - y) + 14 * (k - j) })).sort((p, q) => p.away - q.away);
      for (const { star } of near.slice(0, k > 3 && k % 5 === 4 ? 2 : 1)) {
        const trim = Math.min(.3, 7 / Math.max(1, Math.hypot(x - star.x, y - star.y)));
        links.push({ from: [mixOf(star.x, x, trim), mixOf(star.y, y, trim)], to: [mixOf(x, star.x, trim), mixOf(y, star.y, trim)], time, shares: part.shares });
      }
      stars.push({ x, y, beat, back: near[0]?.star });
      majors.push({ x, y, time, shares: colour(pitch, .12), size: 2.1 + 3.2 * loud ** 2, pitch, loud: .5 + .5 * loud });
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    });
    boxes.push([...box]);
    let k = 0;
    for (let half = 0, halves = Math.floor(to - from) * 2; half < halves; half++) {
      const beat = from + half / 2, { note, best } = loudest(beat, beat + .5, 0, NOTES, 0), pitch = note / (NOTES - 1);
      while (k < stars.length - 1 && stars[k + 1].beat <= beat) k++;
      // They gather along the line to the newest bright star; some stray.
      const star = stars[k], back = star.back || star, t = random() ** 1.4, dx = star.x - back.x, dy = star.y - back.y, length = Math.hypot(dx, dy) || 1, size = random() ** 6;
      const off = (random() < .16 ? 3.2 : 1) * (9 + 24 * Math.abs(pitch - .5)) * bell();
      dust.push({ x: mixOf(star.x, back.x, t) - dy / length * off + 5 * bell(), y: mixOf(star.y, back.y, t) + dx / length * off + 5 * bell(), time: grid.timeOf(beat), shares: colour(pitch, .1 + .3 * random()), alpha: .1 + .55 * size + .22 * clamp(best) ** 2, size: .3 + 1.5 * size, pitch });
    }
  }
  const reach = Math.max(1500, 1.35 * APART * Math.sqrt(grid.parts.length)), sky = [];
  for (let i = 0; i < CROWD + RIVER; i++) {
    const bright = random() ** 8;
    if (i < CROWD) { const turn = random() * TAU, far = reach * Math.sqrt(random()); sky.push({ x: far * Math.cos(turn) * 1.5, y: far * Math.sin(turn), alpha: .12 + .5 * bright, size: .6 + 1.1 * bright, pitch: random() }); continue; }
    // A river of stars from the lower left to the upper right, with darker places in it.
    const along = (random() - .5) * 3 * reach, wide = 150 + 50 * Math.sin(along / 330), across = bell() * wide + 60 * Math.sin(along / 510 + 1), thick = .5 + .5 * Math.sin(along / 210 + across / 130) * Math.sin(along / 90 - across / 70 + 2);
    sky.push({ x: along * .9 + across * .42, y: 90 - along * .42 + across * .9, alpha: (.08 + .5 * thick) * (.4 + .6 * random()) + .4 * bright, size: .6 + 1.1 * bright, pitch: random() });
  }
  return { places, boxes, dust, majors, links, sky };
}

/** The view that shows everything up to track `index` in a frame that ends at `room`. */
function wholeAt(boxes, index, room) {
  const [left, top, right, bottom] = boxes[index], [cx, cy] = MIDDLE, high = 2 * Math.min(cy - 84, room - cy);
  const zoom = Math.min(NEAREST, (2 * (cx - 114) - SIDE) / Math.max(1, right - left), (high - SIDE) / Math.max(1, bottom - top));
  return { x: (left + right) / 2, y: (top + bottom) / 2, zoom };
}
/** The view while track `index` plays: near its constellation, with the ones before it
 * drawn in from the side. */
function nearAt(places, index) {
  const count = index + 1, share = clamp(2.2 / count, .6, 1), middle = [0, 1].map(k => places.slice(0, count).reduce((sum, place) => sum + place[k], 0) / count);
  return { x: mixOf(middle[0], places[index][0], share), y: mixOf(middle[1], places[index][1], share), zoom: mixOf(NEAREST, FURTHEST, smooth(index / 11)) };
}
const between = (a, b, t) => ({ x: mixOf(a.x, b.x, t), y: mixOf(a.y, b.y, t), zoom: a.zoom * (b.zoom / a.zoom) ** t });

/** Where the chart is seen from: the point in the middle, `zoom` and `tilt`. It moves
 * on as a track begins, always drifts a little, and ends on the whole chart. */
export function viewAt({ places, boxes }, part, time, duration, room, whole = false) {
  const at = index => whole ? wholeAt(boxes, index, room) : nearAt(places, index), { index } = part;
  const now = index ? between(at(index - 1), at(index), smooth((time - part.start) / Math.min(MOVE, (part.end - part.start) * .8))) : at(0);
  const { x, y, zoom } = between(now, wholeAt(boxes, places.length - 1, room), finale(duration, time));
  return { x: x + 16 * Math.sin(time / 37) / zoom, y: y + 9 * Math.sin(time / 29) / zoom, zoom, tilt: .05 * Math.sin(time / 71) };
}
