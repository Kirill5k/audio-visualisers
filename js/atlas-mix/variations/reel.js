// Reel Atlas — the mix as a landscape that is rolled up instead of thrown away. The
// last four bars run off the front, and the end of the roll shows every track as a ring.
import { mixOf, spanLabel } from '../mix-grid.js';
import { smooth } from '../mix-model.js';
import { REEL, rollAt } from '../relief-model.js';
import { around, reliefPicture } from '../relief-picture.js';

const TALL = .62, WOUND = .2;             // how high a peak stands on the strip and on the roll
// One row of points for every spectrum on the strip and once around the fullest roll.
const ALONG = Math.ceil((REEL.long + Math.PI * 2 * REEL.full) / REEL.speed) + 2;
const PLACE = `
  const float LONG = ${REEL.long}, SPEED = ${REEL.speed.toFixed(8)}, CORE = ${REEL.core};
  float high(float f, float age) { return pow(calm(f, age, 0.), 2.2) * 1.5 * (1. - smoothstep(.93, 1., abs(f * 2. - 1.)) * .8); }
`;

export default reliefPicture({
  id: 'reel', name: 'Reel Atlas', word: 'RING',
  create(relief) {
    const values = { uRadius: REEL.core, uTurn: 0, uShift: 0 }, declare = 'uniform float uRadius, uTurn, uShift;', place = PLACE;
    const strip = relief.sheet({
      nx: 180, ny: ALONG, declare, place, values,
      // Every row stays with one spectrum and travels along with it. If the sound slid
      // through points that stand still, its peaks would flicker on their way. The
      // relief is pressed flat where the strip runs under the roll.
      shape: `vec3 shape(vec2 uv, int i) {
        float total = LONG + TAU * uRadius, old = clamp(floor(uv.y * ${ALONG}. + .5) - 1. + uShift, 0., total / SPEED);
        float far = old * SPEED, age = min(old, uNow), h = high(uv.x, age), x = 1. - uv.x * 2.;
        vAge = age; vAmp = h; vGap = 1. / (SPEED * 205.);
        vX = vec4(uv.x, far, old > uNow ? 0. : 1., 0.);
        if (far < LONG) { float z = LONG - far; return vec3(x, h * ${TALL} * uHeight * smoothstep(-.12, .9, z) * smoothstep(0., .1, z) + .002, z); }
        float a = (far - LONG) / uRadius, r = uRadius + h * ${WOUND} * uHeight * smoothstep(.02, .1, uRadius) * smoothstep(0., .3, far - LONG);
        return vec3(x, uRadius - cos(a) * r, -sin(a) * r);
      }`,
      shade: `vec3 shade() {
        if (vX.z < .5) discard;
        float a = sat(vAmp), wound = smoothstep(LONG - .4, LONG + .6, vX.y), wave = pulse(vX.y / 3.4);
        float lines = max(ruled(vAge, 6., 1.5), line(vX.x * 100., 1.1) * .6 * sat(a * 2.)) * uLines;
        vec3 t = tintAt(vAge), c = ramp(t, a) * (.03 + .18 * lit(vP) * (a + .08));
        a = max(a, .24 * wound);
        c += ramp(t, a) * lines * (.14 + .86 * smoothstep(.02, .4, a)) * (1. - .35 * wound) * (1. + 1.8 * wave);
        return c + uText * .8 * (1. - smoothstep(1.1 * uScale - .5, 1.1 * uScale + .5, toStart(uNow - vAge) / max(fwidth(vAge), 1e-6)));
      }`,
    });
    // Both ends of the roll. Its rings are as wide as their track is long, by area.
    const ends = relief.sheet({
      nx: 200, ny: 90, declare, place, values, order: 1,
      shape: `vec3 shape(vec2 uv, int i) {
        float r = uv.y * uRadius * 1.002, a = uv.x * TAU;
        vX = vec4(r, a, 0., 0.);
        return vec3((i == 0 ? 1. : -1.) * 1.003, uRadius + sin(a) * r, cos(a) * r);
      }`,
      shade: `vec3 shade() {
        float r = vX.x, a = vX.y + uTurn, wound = max(uNow - LONG / SPEED, 0.);
        if (r < CORE * .9) return uGuide * (line(r / CORE * 3., 1.2) * .4 + .03);
        float g = (r * r - CORE * CORE) / max(uRadius * uRadius - CORE * CORE, 1e-5) * wound, age = uNow - max(g, 0.), d = max(fwidth(g), 1.);
        float level = pow(sat(field(abs(fract(a / TAU) * 2. - 1.), age, max(7., log2(d * 2.))) * 1.7 - .12), 1.6);
        vec3 t = tintAt(age), c = ramp(t, level * .8) * (.03 + .22 * level + line(r * 64., 1.1) * uLines * (.10 + .55 * level));
        c = mix(c, uText * .8, .8 * (1. - smoothstep(.4 * uScale, 1.1 * uScale, toStart(g) / d)));
        c += t * pulse((uRadius - r) * 1.1) * .5 * (level + .1);
        return c * (.9 + .25 * pow(sin(a * 2.), 2.));
      }`,
    });
    const rim = relief.wire({
      pieces: 200, wide: 1.6, declare, place, values, order: 2,
      curve: `vec3 curve(float s, int i, inout float alpha, inout vec3 c) { alpha = .6; return vec3(1.004, uRadius + sin(s * TAU) * uRadius, cos(s * TAU) * uRadius); }`,
    });
    const curve = `vec3 curve(float s, int i, inout float alpha, inout vec3 c) {
      float h = high(s, 0.);
      c = mix(tintAt(0.), uText, sat(h * 1.4)); alpha = .35 + .65 * sat(h * 2.);
      return vec3(1. - 2. * s, h * ${TALL} * uHeight + .006, LONG);
    }`;
    const halo = relief.wire({ pieces: 200, wide: 30, soft: true, place, curve, order: 3 }), pen = relief.wire({ pieces: 200, wide: 3, place, curve, order: 4 });

    return {
      camera({ time, now, spectra, end, drift }) {
        const back = smooth((spectra ? rollAt(now, spectra.end).share : .5) * 1.6 - .6);
        return {
          at: [mixOf(-.12, .2, end), mixOf(1, 1.42, end), mixOf(.98, 0, end)], distance: mixOf(10.7 + 2.3 * back, 11, end),
          yaw: mixOf(.74 + .07 * drift * Math.sin(time / 53), 1.33, end), pitch: mixOf(.27, .1, end), fov: 24, x: mixOf(985, 960, end), y: mixOf(462 - 14 * back, 486, end),
        };
      },
      draw({ now, spectra, level, glow }) {
        const { radius, turn } = rollAt(now, spectra.end), at = { uRadius: radius, uTurn: turn, uShift: now - Math.floor(now) };
        strip.show(at); ends.show(at, 2); rim.show(1, at);
        halo.show((.1 + .3 * level) * Math.min(1, glow)); pen.show();
      },
      rest(line) {
        const radius = .95, { long } = REEL;
        for (const x of [1, -1]) line(around(a => [x, radius + Math.sin(a) * radius, Math.cos(a) * radius]), x > 0 ? 1 : .5);
        line(around(a => [1, radius + Math.sin(a) * .14, Math.cos(a) * .14]));
        line([[1, 0, 0], [1, 0, long], [-1, 0, long], [-1, 0, 0]]);
      },
      note: ({ spectra }) => `THE STRIP HOLDS ${spanLabel(spectra.grid, 4)}`,
    };
  },
});
