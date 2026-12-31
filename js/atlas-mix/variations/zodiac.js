// Zodiac Atlas — a star chart of the whole mix. Every track is a constellation of its
// strongest notes, with two faint stars for every beat. Each star has a pitch, and
// flares when that pitch sounds.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { HEARD, createEar, quiet } from '../gpu-sound.js';
import { countLabel, finale, gridOf, oncePerMix } from '../mix-grid.js';
import { ZODIAC_DEFAULTS } from '../mix-model.js';
import { soundOf } from '../sound-model.js';
import { MIDDLE, skyOf, viewAt } from '../zodiac-model.js';

const JOIN = 2.2, CLEAR = 10;             // seconds a line takes to reach its star, and what stays free above the text
const POLE = [0, -2600], NEAR = 1700, FAR = 3600;   // the grid of the chart: circles round a pole far above it

function makeChart(A, mix) {
  const grid = gridOf(A, mix), { dust, majors, links, sky, ...layout } = skyOf(grid, soundOf(A, mix)), small = createInk(dust.length + sky.length), large = createInk(majors.length), joined = createInk(links.length * 2 + 1);
  // z: whether a star was there before the music.
  for (const { x, y, alpha, size, pitch } of sky) small.add(x, y, 1, -1e4, [0, 0, 0], alpha, size, true, pitch);
  for (const { x, y, time, shares, alpha, size, pitch } of dust) small.add(x, y, 0, time, shares, alpha, size, true, pitch);
  for (const { x, y, time, shares, size, pitch, loud } of majors) large.add(x, y, 0, time, shares, 1, size, true, pitch, loud);
  for (const { from, to, time, shares } of links) { joined.add(...from, 0, time, shares, 1, 2, true); joined.add(...to, 0, time + JOIN, shares, 1, 2, false); }
  return { grid, ...layout, stars: small.count + large.count, dust: small.finish(), majors: large.finish(), links: joined.finish() };
}

export default {
  id: 'zodiac', name: 'Zodiac Atlas', names: 'stack', patch: .85, shade: { top: 100, bottom: 190, strength: .85 },
  create({ settings, lines }) {
    const ear = createEar(), view = { uEye: [0, 0], uZoom: 1, uTilt: 0, uEnd: 0 }, looking = `
      uniform vec2 uEye;
      uniform float uZoom, uTilt, uEnd;
      vec2 seen(vec2 p) { return vec2(${MIDDLE.map(value => value.toFixed(1))}) + mat2(cos(uTilt), sin(uTilt), -sin(uTilt), cos(uTilt)) * p; }
    `;
    // The band colours are pale; stars take deeper ones.
    const stars = place => lines.lights({ defines: { DEEP: '1.8' }, declare: `${HEARD} ${looking} uniform float uSize;`, values: { ...view, uSize: 1, ...quiet() }, place });
    const dust = stars(`vec2 place(vec4 p, vec4 e, inout vec4 c, inout float core, inout float halo) {
      float born = exp(-(uNow - p.w) / 1.6), own = heard(e.z, .02 + .25 * fract(p.x * 3.7));
      own *= own * min(uPulse, 1.4) * (p.z > .5 ? .6 : 1.);
      c.a = min(1., c.a * (.95 + 1.2 * own) + born);
      c.rgb = mix(c.rgb, vec3(1.), .6 * born);
      core = uSize * (core * (p.z > .5 ? 1. : .66 + .22 * uZoom) * (1. + .5 * own) + 1.5 * born);
      halo = p.z > .5 ? 0. : uSize * born * 16. + core * (3.2 + 5. * own);
      // The sky behind the chart is far away and hardly moves.
      return seen(p.z > .5 ? (p.xy - .3 * uEye) * mix(.85, uZoom, .12) : (p.xy - uEye) * uZoom);
    }`);
    const majors = stars(`vec2 place(vec4 p, vec4 e, inout vec4 c, inout float core, inout float halo) {
      float age = uNow - p.w, born = exp(-age / 4.), own = heard(e.z, .02);
      own *= own * min(uPulse, 1.4);
      core *= uSize * (.72 + .34 * uZoom) * smoothstep(0., .5, age) * (1. + .22 * own + .8 * born);
      halo = core * (7. + 6. * own + 6. * born + 2. * uEnd);
      return seen((p.xy - uEye) * uZoom);
    }`);
    const links = lines.strokes({
      declare: `${looking} uniform float uSince, uBold;`, values: { ...view, uSince: 0, uBold: 1 },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float playing = step(uSince, p.w), fresh = exp(-(uNow - p.w) / 6.);
        c.rgb = mix(c.rgb, vec3(1.), .5 * fresh);
        c.a *= min(1., uBold) * (mix(.66, 1., max(playing, uEnd)) + .3 * fresh);
        w *= max(1., uBold) * mix(.8, 1.25, playing);
        return seen((p.xy - uEye) * uZoom);
      }`,
    });
    let chart = null, pictures = [];

    function clear() { for (const picture of pictures) picture.dispose(); pictures = []; chart = null; }

    function update({ A, time, duration, mix, textTop }) {
      if (!A) { for (const drawing of [dust, majors, links]) drawing.hide(); return { idle: true, x: 0, y: 0, zoom: 1, tilt: 0 }; }
      const next = oncePerMix(A, mix, 'zodiac', () => makeChart(A, mix));
      if (next !== chart) {
        clear(); chart = next; pictures = [chart.dust, chart.majors, chart.links].map(ink => lines.load(ink));
        [dust, majors, links].forEach((drawing, i) => drawing.show(pictures[i]));
      }
      const { zodiacStars, zodiacLines, zodiacWhole } = { ...ZODIAC_DEFAULTS, ...settings }, part = chart.grid.parts[chart.grid.partAt(time)];
      const { x, y, zoom, tilt } = viewAt(chart, part, time, duration, textTop - CLEAR, zodiacWhole), from = { uEye: [x, y], uZoom: zoom, uTilt: tilt, uEnd: finale(duration, time) }, bright = { ...from, ...ear.listen(A, mix, time), uSize: zodiacStars / 100 };
      dust.set(bright); majors.set(bright); links.set({ ...from, uSince: part.start - .01, uBold: zodiacLines / 100 });
      return { index: part.index, x, y, zoom, tilt };
    }

    /** The grid of the chart. */
    function paint(p, s, { palette, settings }) {
      const color = palette.rgb.guides, alpha = (s.idle ? .25 : .13) * clamp((settings.gridOpacity ?? .24) / .24, 0, 3), turnX = Math.cos(s.tilt), turnY = Math.sin(s.tilt);
      const at = (radius, angle) => { const dx = (POLE[0] + radius * Math.sin(angle) - s.x) * s.zoom, dy = (POLE[1] + radius * Math.cos(angle) - s.y) * s.zoom; return [MIDDLE[0] + turnX * dx - turnY * dy, MIDDLE[1] + turnY * dx + turnX * dy]; };
      for (let radius = NEAR; radius <= FAR; radius += 190) {
        const points = Array.from({ length: 65 }, (_, i) => at(radius, -.72 + 1.44 * i / 64));
        p.polyline(points.map(([x]) => x), points.map(([, y]) => y), 0, points.length, 1, color, alpha);
      }
      for (let i = -9; i <= 9; i++) p.line(...at(NEAR, i * .075), ...at(FAR, i * .075), 1, color, alpha);
    }

    return {
      update, paint, dispose() { clear(); ear.dispose(); },
      meta: s => `${countLabel('CONSTELLATION', chart.grid.parts, s.index)}  ·  TWO STARS PER BEAT`,
      info: s => s.idle ? { idle: true } : { constellation: s.index, constellations: chart.places.length, stars: chart.stars, lines: chart.links.count / 2, zoom: s.zoom },
    };
  },
};
