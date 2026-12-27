// Fingerprints: evenly spaced ridges that flow around a print's cores and deltas,
// in the order they are drawn. Pure: no DOM, so Node can test it.
import { randomFrom } from './mix-grid.js';
import { smooth } from './mix-model.js';

export const GAP = 12.2, STEP = 3;        // distance between ridges, and between the points of one
export const HALF = Object.freeze({ width: 318, height: 430 });
export const LIFT = 6;                    // steps the pen takes from one ridge to the next
const KINDS = ['loop', 'loop', 'loop', 'whorl', 'whorl', 'twin', 'arch'];   // loops are the most common

/** 0 in the middle of a print, 1 at its edge. y points up. */
export const edgeAt = (x, y) => Math.abs(x / HALF.width) ** 2.35 + Math.abs(y / (y > 0 ? HALF.height * .97 : HALF.height)) ** 2.35;

/** Neighbours are never of the same kind. */
function kindOf(index) {
  const random = randomFrom(21);
  let kind = null;
  for (let i = 0; i <= index; i++) { const others = KINDS.filter(other => other !== kind); kind = others[Math.floor(random() * others.length)]; }
  return kind;
}

/** Ridge direction everywhere in a print: ridges turn half round each core one
 * way and half round each delta the other. */
function fieldOf(index) {
  const random = randomFrom(index * 37 + 5), between = (a, b) => a + (b - a) * random(), side = random() > .5 ? 1 : -1, kind = kindOf(index), tall = between(.55, .95);
  let cores = [], deltas = [];
  if (kind === 'loop') { cores = [[side * between(-30, 30), between(20, 110)]]; deltas = [[side * between(150, 235), between(-230, -140)]]; }
  if (kind === 'whorl') { const height = between(26, 74), x = between(-24, 24), y = between(10, 80); cores = [[x, y + height], [x + side * between(-14, 14), y - height]]; deltas = [[between(-250, -185), between(-260, -170)], [between(185, 250), between(-260, -170)]]; }
  if (kind === 'twin') { const x = between(26, 52); cores = [[side * x, between(66, 116)], [-side * x, between(-46, 0)]]; deltas = [[between(-255, -190), between(-270, -180)], [between(190, 255), between(-270, -180)]]; }
  if (kind === 'arch') { cores = [[between(-14, 14), between(0, 70)]]; deltas = [[between(-10, 10), between(-120, -60)]]; }
  const angle = (x, y) => {
    let sum = 0;
    for (const core of cores) sum += Math.atan2(y - core[1], x - core[0]) / 2;
    for (const delta of deltas) sum -= Math.atan2(y - delta[1], x - delta[0]) / 2;
    return sum - tall * Math.tanh(x / 210) * smooth((y + 260) / 420);
  };
  return { cores, angle };
}

const known = new Map();
/** The ridges of a print, `[[x, y], …]` each, from its core outwards. */
export function ridgesOf(index) {
  if (!known.has(index)) known.set(index, trace(fieldOf(index)));
  return known.get(index);
}

function trace({ cores, angle }) {
  // Points already drawn, in cells one gap wide.
  const across = Math.ceil(2 * HALF.width / GAP) + 4, down = Math.ceil(2 * HALF.height / GAP) + 4, cells = Array.from({ length: across * down }, () => []);
  const cellAt = (x, y) => (Math.floor((y + HALF.height) / GAP) + 2) * across + Math.floor((x + HALF.width) / GAP) + 2;
  function isFree(x, y, distance) {
    const cell = cellAt(x, y), nearest = distance * distance;
    for (let row = -1; row <= 1; row++) for (let column = -1; column <= 1; column++) {
      const points = cells[cell + row * across + column];
      if (points) for (let i = 0; i < points.length; i += 2) if ((points[i] - x) ** 2 + (points[i + 1] - y) ** 2 < nearest) return false;
    }
    return true;
  }
  /** Follows the field one way until it meets the edge, another ridge or itself. */
  function follow(x, y, way) {
    const out = [];
    let heading = angle(x, y) + (way < 0 ? Math.PI : 0);
    for (let i = 0; i < 900; i++) {
      // Directions have no sense of forwards: take the one closest to the heading.
      const near = angle(x, y), a = near + Math.PI * Math.round((heading - near) / Math.PI);
      const middle = angle(x + Math.cos(a) * STEP / 2, y + Math.sin(a) * STEP / 2), b = middle + Math.PI * Math.round((a - middle) / Math.PI);
      if (i && Math.abs(b - heading) > .9) break;
      x += Math.cos(b) * STEP; y += Math.sin(b) * STEP; heading = b;
      if (edgeAt(x, y) >= 1 || !isFree(x, y, GAP * .62)) break;
      if (i > 24 && Math.hypot(x - out[0][0], y - out[0][1]) < STEP * 1.2) { out.push(out[0]); break; }
      out.push([x, y]);
    }
    return out;
  }
  const ridges = [], waiting = [];
  function add(x, y) {
    if (edgeAt(x, y) >= 1 || !isFree(x, y, GAP * .96)) return;
    const ahead = follow(x, y, 1), closed = ahead.length > 24 && ahead.at(-1) === ahead[0], ridge = closed ? ahead : [...follow(x, y, -1).reverse(), [x, y], ...ahead];
    if (ridge.length < 7) return;
    for (const [px, py] of ridge) cells[cellAt(px, py)].push(px, py);
    ridges.push(ridge); waiting.push(ridge);
  }
  add(cores[0][0] + 3, cores[0][1] + 4);
  while (waiting.length) {
    const ridge = waiting.shift();
    for (let i = 0; i < ridge.length; i += 2) {
      const [x, y] = ridge[i], a = angle(x, y);
      for (const side of [1, -1]) add(x - Math.sin(a) * GAP * side, y + Math.cos(a) * GAP * side);
    }
  }
  // From the core outwards, each ridge begun at the end nearer to the last one's.
  const middle = [0, 1].map(k => cores.reduce((sum, core) => sum + core[k], 0) / cores.length);
  const distance = ridge => { let least = Infinity; for (let i = 0; i < ridge.length; i += 3) least = Math.min(least, Math.hypot(ridge[i][0] - middle[0], (ridge[i][1] - middle[1]) * .8)); return least; };
  const order = ridges.map(ridge => [distance(ridge), ridge]).sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
  let last = middle;
  for (const ridge of order) {
    if (Math.hypot(ridge[0][0] - last[0], ridge[0][1] - last[1]) > Math.hypot(ridge.at(-1)[0] - last[0], ridge.at(-1)[1] - last[1])) ridge.reverse();
    last = ridge.at(-1);
  }
  return order;
}

/** Rows and columns that show `count` prints as large as they fit into a box,
 * each with a line of text below it. */
export function cardOf(count, box, line) {
  let best = null;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns), width = box.w / columns, height = box.h / rows;
    const scale = Math.min(width * .88 / (2 * HALF.width), (height - line * 1.9) / (2 * HALF.height));
    if (scale > 0 && (!best || scale > best.scale)) best = { columns, rows, scale };
  }
  if (!best) return null;
  // Cells keep the prints' proportions and stand in the middle of the box.
  const scale = Math.min(best.scale, .34), width = Math.min(box.w / best.columns, 2 * HALF.width * scale * 1.5), height = Math.min(box.h / best.rows, 2 * HALF.height * scale + line * 2.9);
  const left = box.x + (box.w - width * best.columns) / 2, top = box.y + (box.h - height * best.rows) / 2;
  return {
    ...best, scale, width,
    at: i => [left + width * (i % best.columns + .5), top + height * Math.floor(i / best.columns) + HALF.height * scale + line * .4],
  };
}
