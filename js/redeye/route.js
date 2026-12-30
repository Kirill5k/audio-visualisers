// The shape of the route and the flight along it: how it bends, where its motorway
// and its two runways lie, and where the camera is at any time. The shaders repeat
// `bend`, `aside` and `deck`, so what is drawn there and placed here agrees.
// Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { mixOf } from '../atlas-mix/mix-grid.js';
import { smooth } from '../atlas-mix/mix-model.js';
import { ceilingOf, climbAt } from './journey.js';

/** Sine waves the route is made of: metres to the side, metres per radian, phase. */
export const BENDS = Object.freeze([[620, 5200, 0], [330, 2300, 1.3], [900, 14000, 4], [46, 820, 0], [20, 310, 2]]);
/** Where the runways begin and end: the first from the start of the route, the
 * second from its end. */
export const RUNWAYS = Object.freeze([Object.freeze([-420, 1750]), Object.freeze([-950, 2300])]);
export const FIELD_OF_VIEW = 42;          // degrees, from top to bottom
const WHEELS = 3.2;                       // height of the camera on the ground, in metres

export const FLIGHT_DEFAULTS = Object.freeze({ flightHeight: 620, lookDown: 14, lookAside: 0, lampGlow: 100, dropBeams: 100, routeLine: true, nextCity: true });
export const FLIGHT_RANGES = Object.freeze({ flightHeight: [250, 2500], lookDown: [6, 30], lookAside: [-30, 30], lampGlow: [0, 200], dropBeams: [0, 200] });

/** The flight settings with their angles in radians and percentages as factors. */
export function viewOf(settings) {
  const read = key => clamp(Number.isFinite(settings[key]) ? settings[key] : FLIGHT_DEFAULTS[key], ...FLIGHT_RANGES[key]);
  return {
    height: read('flightHeight'), down: read('lookDown') * Math.PI / 180, aside: read('lookAside') * Math.PI / 180,
    lamps: read('lampGlow') / 100, beams: read('dropBeams') / 100, line: settings.routeLine !== false, next: settings.nextCity !== false,
  };
}

/** The height slider moves evenly in proportions rather than metres, so there is
 * room for fine steps close to the ground. */
export const HEIGHT_STEPS = 1000;
const [LOWEST, HIGHEST] = FLIGHT_RANGES.flightHeight;
export const heightAt = step => Math.round(LOWEST * (HIGHEST / LOWEST) ** (step / HEIGHT_STEPS) / 10) * 10;
export const stepOf = height => Math.round(Math.log(height / LOWEST) / Math.log(HIGHEST / LOWEST) * HEIGHT_STEPS);

/** Runways lie straight, so the bends die away towards both ends. */
export const straight = (place, end) => smooth((place - 2400) / 6500) * smooth((end - 3200 - place) / 6500);
/** How far the route has bent to the side, in metres. */
export const bend = (place, end) => straight(place, end) * BENDS.reduce((sum, [wide, long, phase]) => sum + wide * Math.sin(place / long + phase), 0);
/** The motorway stays under the plane, but turns away from the two runways. */
export function aside(place, end) {
  const away = distance => distance <= 0 ? 0 : distance < 2500 ? 900 * (distance / 2500) ** 2 : 900 + (distance - 2500) * .72;
  return away(place - (end - 5200)) - away(4700 - place);
}
/** Height of the motorway: it climbs onto a bridge where a breakdown opens the bay. */
export const deck = (journey, place) => 30 * smooth((journey.waterAt(place) - .12) / .4);

/** Where the plane is at a time, and which way it looks. `now` is how far ahead of
 * it the ground lies that shows the present moment. */
export function flightAt(journey, time, view) {
  const { end } = journey, climb = climbAt(journey, time), place = journey.metresAt(time);
  // Lower over a loud city, higher where the music thins out.
  const height = view.height * ceilingOf(journey) * mixOf(1.85, .86, smooth((journey.skylineAt(place + 700) - .30) / .55));
  const altitude = WHEELS + Math.max(0, height - WHEELS) * climb, down = mixOf(.040, view.down, smooth(climb * 1.6));
  const now = altitude / Math.tan(down + .115), camera = place - now;
  const ahead = Math.max(220, now * 1.9), x = bend(camera, end), yaw = Math.atan2(bend(camera + ahead, end) - x, ahead);
  const turning = (bend(camera + ahead * 1.5, end) - 2 * bend(camera + ahead * .5, end) + bend(camera - ahead * .5, end)) / (ahead * ahead);
  return {
    climb, altitude, down, now, camera, x, yaw: yaw + view.aside,
    roll: clamp(turning * 900, -.05, .05) * climb + .004 * Math.sin(time * .37) * climb,
  };
}
