// The water of Pool: six slow waves that cross each other, from other directions in
// every track. Pure: no DOM, so Node can test it.
import { finale, randomFrom, turnTo } from './mix-grid.js';

const TAU = Math.PI * 2;
const CHANGE = 14;                        // most seconds from one track's waves to the next
const DEPTH = 150;
/** Each wave: which of a track's two directions it keeps to and how far it turns away
 * from it, how close its crests are, how fast it runs, how high it is, where it starts. */
export const WAVES = [
  [0, 0, .0119, .62, 1, 0], [0, 1.05, .0137, .7, .95, 2], [1, 2.09, .0128, -.66, .95, 4],
  [1, .52, .0179, .86, .8, 1], [0, 2.7, .0207, -.95, .7, 5], [1, 1.6, .0262, 1.1, .55, 3],
];
const BEND = [.13, -.11];                 // how fast the waves bend
const TWIST = [.83, -.61];                // how fast the directions change into which a kick pushes them

/** The waves of a track, each as x and y of its direction, moment and height. */
function wavesOf(index, time, share) {
  const random = randomFrom(71 + index * 17), ways = [random() * 1.6, random() * 1.6];
  return WAVES.map(([way, off, close, speed, high, start]) => [Math.cos(ways[way] + off) * close, Math.sin(ways[way] + off) * close, (time * speed + start) % TAU, share * .2 * high / close]);
}

/** The water at a moment. While one track's waves give way to the next one's both are
 * there. Halfway each has seven tenths of its height, not half, so that together the
 * two are as lively as either. */
export function waterAt(grid, time) {
  const turn = turnTo(grid, time, CHANGE), waves = wavesOf(turn.index, time, Math.sin(turn.share * TAU / 4));
  if (turn.share < 1) waves.push(...wavesOf(turn.before, time, Math.cos(turn.share * TAU / 4)));
  // Loud passages bend the light more, and at the end the water calms down.
  return { turn, waves, bend: BEND.map(speed => time * speed % TAU), twist: TWIST.map(speed => time * speed % TAU), depth: DEPTH * (.7 + .5 * grid.energy(time)) * (1 - .5 * finale(grid.duration, time)) };
}
/** What there is to see before there is any sound. */
export const stillWater = () => ({ waves: wavesOf(0, 0, 1), bend: [0, 0], twist: [0, 0], depth: DEPTH * .8 });
