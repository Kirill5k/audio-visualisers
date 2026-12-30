// Polaris Atlas — the mix as a long exposure of a night sky that turns. Every star
// is a note; its trail is how loud that note was, all through the mix. Whatever a
// star plays runs back along its trail, and the bass drifts by as northern lights.
// The ridge of the hills is the timeline, with a dot where each track starts. It can
// be made straight, which leaves the energy of the mix out of the picture.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { HEARD, createEar, quiet } from '../gpu-sound.js';
import { paintPen } from '../mix-frame.js';
import { fewestBars, gridOf, mixOf, oncePerMix, randomFrom, stretchesOf } from '../mix-grid.js';
import { POLARIS_DEFAULTS, bassAt, blend, smooth } from '../mix-model.js';
import { createNorthernLights } from '../northern-lights.js';
import { BASE, HILL, hillsOf, laidAt, meteorsOf, placeOnRidge, plainOf, stopsOf } from '../sky-model.js';
import { NOTES, soundOf } from '../sound-model.js';

const TAU = Math.PI * 2;
const POLE = [1130, 452], REACH = 1420, STARS = 430;             // the reach is as far as the farthest corner
const PART_BARS = [1, 2, 4, 8, 16, 32], MOST_PARTS = 256, BLINK = 5;   // seconds the shutter is closed between tracks

/** Bass turns close to the pole, hats at the rim. */
const pitchAt = radius => clamp((radius / REACH) ** .72 * 1.06 - .02);
/** A note's colour as shares of the low, mid and high colours; `white` is the
 * share of starlight in it. */
function colourAt(pitch, white) {
  const t = smooth(pitch < .3 ? (pitch - .16) / .22 : (pitch - .46) / .24);
  return (pitch < .3 ? [1 - t, t, 0] : [0, 1 - t, t]).map(share => share * (1 - white));
}

function makeSky(A, mix) {
  const grid = gridOf(A, mix), sound = soundOf(A, mix), stretches = stretchesOf(grid, fewestBars(grid, PART_BARS, MOST_PARTS));
  // Where a trail changes. The shutter closes for a moment between two tracks.
  const knots = [], blink = Math.min(BLINK, A.duration / 800);
  stretches.forEach((stretch, k) => {
    if (k && stretch.first) knots.push({ time: stretch.start - blink, k: k - 1, open: 1 }, { time: stretch.start, k, open: .06 }, { time: stretch.start + blink, k, open: 1 });
    else knots.push({ time: stretch.start, k, open: 1 });
  });
  knots.push({ time: A.duration, k: stretches.length - 1, open: 1 });
  knots.sort((a, b) => a.time - b.time);

  const random = randomFrom(11), trails = createInk(STARS * knots.length), heads = createInk(STARS);
  for (let star = 0; star < STARS; star++) {
    const radius = 22 + (REACH - 22) * Math.sqrt((star + random() * .9) / STARS), angle = star * 2.399963 + random() * .5, pitch = pitchAt(radius), note = Math.round(pitch * (NOTES - 1)), big = random() ** 2.6, shares = colourAt(pitch, .08 + .4 * random());
    // x: distance from the pole, y: where the star stood at first, z: how far it has come.
    knots.forEach(({ time, k, open }, i) => {
      const loud = sound.average(note, stretches[k].from, stretches[k].to);
      trails.add(radius, angle, laidAt(time, A.duration), time, shares, (.2 + .3 * big + .5 * loud) * open, 1.3 + 2.4 * big + 1.1 * loud, i < knots.length - 1, pitch);
    });
    heads.add(radius, angle, pitch, 0, shares, .5 + .5 * big, 0, true, .35 + .65 * big);
  }
  const [hilly, plain] = [hillsOf(grid), plainOf()].map(land => ({ ...land, stops: stopsOf(grid, land) }));
  return { grid, knots: knots.length, hilly, plain, meteors: meteorsOf(grid, POLE), trails: trails.finish(), heads: heads.finish() };
}

export default {
  id: 'polaris', name: 'Polaris Atlas', names: 'stack', patch: .85, floor: BASE - 15, shade: { top: 110, bottom: 0, strength: .85 },
  create({ settings, scene, lines }) {
    const ear = createEar(), lights = createNorthernLights(scene);
    // The band colours are pale; a night sky takes deeper ones.
    const defines = { DEEP: '1.35' }, turning = 'uniform float uLaid, uTurned, uReach, uSpeed;', values = { uLaid: 0, uTurned: 0, uReach: 1, uSpeed: 1 }, pole = `vec2(${POLE.map(value => value.toFixed(1))})`;
    const trails = lines.strokes({
      defines, declare: `${HEARD} ${turning}`, values: { ...values, ...quiet() },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float a = p.y - p.z - uTurned, back = p.x * (uLaid - p.z), light = uPulse > 0. ? heard(e.z, back / (150. * uSpeed)) * exp(-back / (430. * uReach)) : 0.;
        light *= light * min(uPulse, 1.6);
        c.a = min(1., c.a * (.62 + .5 * exp(-back / 260.)) + .95 * light);
        c.rgb = mix(c.rgb, vec3(1.), sat(.35 * light));
        w *= 1. + .85 * light;
        return ${pole} + p.x * vec2(cos(a), sin(a));
      }`,
    });
    const heads = lines.lights({
      defines, declare: `${turning} uniform float uNotes[${NOTES}];`, values: { ...values, uNotes: ear.now },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float core, inout float halo) {
        float at = clamp(p.z, 0., 1.) * ${NOTES - 1}., loud = mix(uNotes[int(at)], uNotes[min(${NOTES - 1}, int(at) + 1)], fract(at)), a = p.y - uLaid - uTurned;
        float flare = loud * loud * min(uPulse, 1.5), young = exp(-uLaid / .12);
        // While there are no trails yet, the stars themselves are the picture.
        float size = (e.z * (8. + 34. * flare) + 4.5) * (1. + .55 * young);
        core = .17 * size;
        halo = uPulse > 0. ? size * uReach : 0.;
        c.a = min(1., c.a * (.55 + .95 * flare + .4 * young));
        return ${pole} + p.x * vec2(cos(a), sin(a));
      }`,
    });
    let sky = null, pictures = [];

    function clear() { for (const picture of pictures) picture.dispose(); pictures = []; sky = null; }

    function update({ A, time, duration, mix, palette, glow }) {
      if (!A) { trails.hide(); heads.hide(); lights.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'polaris', () => makeSky(A, mix));
      if (next !== sky) { clear(); sky = next; pictures = [lines.load(sky.trails), lines.load(sky.heads)]; trails.show(pictures[0]); heads.show(pictures[1]); }
      const heard = ear.listen(A, mix, time), { northernLights, lightsLevel, skyTurn } = { ...POLARIS_DEFAULTS, ...settings };
      const moved = { uLaid: laidAt(time, duration), uTurned: time / (skyTurn * 60) * TAU % TAU, uReach: glow.reach, uSpeed: glow.speed };
      trails.set({ ...moved, ...heard }); heads.set(moved);
      lights.show(heard, time, northernLights ? lightsLevel / 100 : 0, palette.rgb);
      return { part: sky.grid.partAt(time), level: bassAt(A, time) };
    }

    function paintMeteors(p, time, c, glow) {
      const steps = 14, xs = new Float32Array(steps + 1), ys = new Float32Array(steps + 1), fades = new Float32Array(steps + 1), widths = new Float32Array(steps + 1);
      for (const { start, x, y, dx, dy, big, lasts } of sky.meteors) {
        if (start > time) break;
        const age = (time - start) / lasts, head = 1 - (1 - clamp(age)) ** 1.7, tail = clamp((age - .35) / 1.5) ** 1.2, left = 1 - clamp((age - .8) / 2.4);
        if (left <= 0 || tail >= head) continue;
        for (let i = 0; i <= steps; i++) { const share = i / steps, at = mixOf(tail, head, share); xs[i] = x + dx * at; ys[i] = y + dy * at; fades[i] = share ** 1.6; widths[i] = .25 + .75 * share; }
        p.polyline(xs, ys, 0, steps + 1, big ? 3.6 : 2.4, c.text, .95 * left, fades, widths);
        if (age < 1) paintPen(p, x + dx * head, y + dy * head, glow, c.text, big ? 1 : .5, { size: glow.dot * (big ? .5 : .36), alpha: 1 - age ** 4 });
      }
    }

    function paint(p, s, { time, duration, palette, glow }) {
      const c = palette.rgb;
      if (s.idle) {
        for (let radius = 60; radius < REACH; radius += 90) p.ring(...POLE, radius, 1, c.guides, .16);
        p.rect(0, BASE - 20, 1920, 1080 - BASE + 20, [0, 0, 0]); p.line(0, BASE - 20, 1920, BASE - 20, 1, c.guides, .4);
        return;
      }
      if (glow.level > 0) { p.glow(true); p.bloom(...POLE, 24 + 26 * s.level, c.text, .5 * Math.min(1, glow.level)); p.glow(false); }
      p.disk(...POLE, 2.8 + 1.4 * s.level, [1, 1, 1], .95);
      paintMeteors(p, time, c, glow);
      const straight = Boolean(settings.straightTimeline), land = straight ? sky.plain : sky.hilly, { xs, ys } = land, { x, y } = placeOnRidge(land, time, duration);
      p.area(xs, ys, 0, HILL, 1080, [0, 0, 0]);
      p.polyline(xs, ys, 0, HILL, 1.6, c.guides, .6);
      p.clip(0, 0, x, 1080); p.polyline(xs, ys, 0, HILL, 2.2, c.low); p.unclip();
      // Tracks already reached wear their own colour, as the stops in Redeye do.
      for (const stop of land.stops) {
        const reached = stop.start <= time;
        p.disk(stop.x, stop.y, reached ? 4.6 : 3.4, reached ? blend(stop.shares, [c.low, c.mid, c.high]) : c.guides, reached ? 1 : .9);
      }
      paintPen(p, x, straight ? y : y - 3, glow, c.low, s.level);
    }

    return {
      update, paint, dispose() { clear(); ear.dispose(); lights.dispose(); },
      meta: () => `${STARS} STARS  ·  ONE NOTE EACH`,
      info: s => s.idle ? { idle: true } : { stars: STARS, knots: sky.knots, points: sky.trails.count, stops: sky.hilly.stops.length, meteors: sky.meteors.length },
    };
  },
};
