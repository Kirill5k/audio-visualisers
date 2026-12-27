// Archipelago Atlas — every track is an island that rises from the sea in the course
// of one turn: its beaches are the high notes, its peak the low ones. The camera
// sails from island to island and in the end shows the whole chart.
import { mixOf } from '../mix-grid.js';
import { chartOf } from '../relief-model.js';
import { around, reliefPicture } from '../relief-picture.js';

const SAIL = 11, START = -1.2;            // seconds from one island to the next; where a turn begins
const PLACE = `
  float ageOf(int i, float s, out float d) {
    if (i == uPart) { vec2 q = warp(s); d = q.y; return q.x; }
    vec2 span = spanOf(i);
    d = span.y - span.x; return uNow - mix(span.x, span.y, s);
  }
  float along(int i, float s) { return i == uPart ? mix(uFirst, uPen, s) : s; }
  // Height of the land at radius r, where 1 is the coast. Below 0 it is under water.
  float land(float r, float age, float lod) {
    float v = field(min(r, 1.) * .95, age, settle(age, lod)), d = 1. - r;
    v = mix(pow(v, 1.9) * 1.5, pow(sat(v * 1.9 - .22), 1.35) * 1.1, smoothstep(160., 1000., age));
    v = mix(field(.05, age, 10.) * .9, v, smoothstep(0., .16, r));
    return d > 0. ? pow(d, .75) * (.10 + 1.05 * v) - .13 : -.13 + d * .55;
  }
  vec3 spot(int i, float x, float r, float y) {
    float a = x * TAU - 1.2;
    vec3 q = extraOf(i).xyz;
    return vec3(q.x + sin(a) * r * q.z, max(y, 0.) * .78 * uHeight * q.z, q.y - cos(a) * r * q.z);
  }
`;

export default reliefPicture({
  id: 'archipelago', name: 'Archipelago Atlas', word: 'ISLAND',
  create(relief) {
    const values = { uPen: 0, uFirst: 0, uPart: 0 }, declare = 'uniform float uPen, uFirst; uniform int uPart;', place = PLACE, settling = relief.settling(.10);
    const islands = relief.sheet({
      nx: 360, ny: 110, declare: `${declare} uniform float uHaze;`, place, values: { ...values, uWarp: settling.texture, uHaze: .2 }, order: 1,
      shape: `vec3 shape(vec2 uv, int i) {
        float d, age = ageOf(i, uv.x, d), x = along(i, uv.x), r = uv.y * 1.5, e = land(r, age, log2(max(d / 360. * 1.5, 1.)));
        // The end of the turn meets its start under water.
        e = mix(-.13 - .1 * r, e, smoothstep(0., .02, min(x, 1. - x)));
        if (i == uPart) e *= smoothstep(uPen, uPen - .004, x);
        vAge = age; vAmp = e; vGap = d / ((i == uPart ? uPen - uFirst : 1.) * 1500.); vX = vec4(x, r, 0., 0.);
        return spot(i, x, r, e);
      }`,
      shade: `vec3 shade() {
        vec3 t = tintAt(vAge);
        float e = vAmp, old = ageOfTrack(vI), haze = exp(-max(length(uEye - vP) - 6.5, 0.) * uHaze);
        if (e < 0.) {
          float deep = -e, wave = pulse((.5 + old * .12) * sat(old) + deep * 2.6);
          return t * (line(deep * 22., 1.1) * uLines * exp(-deep * 5.5) * (.30 + 1.6 * wave) + wave * .05 * exp(-deep * 8.)) * haze;
        }
        float a = sat(e * 1.25), wave = mix(pulse(((vI == uPart ? uPen : 1.) - vX.x) * 2.6 + vX.y * .3), pulse(.5 + old * .12), sat(old)), coast = 1. - smoothstep(uScale, 2.2 * uScale, e / max(fwidth(e), 1e-5));
        vec3 bright = ramp(t, a), c = bright * (.05 + .30 * lit(vP) * (a + .16));
        c += bright * line(e * 17., 1.25) * uLines * (.35 + .65 * a) * (1. + 1.5 * wave) + bright * ruled(vAge, 9., 1.) * uLines * .42 * smoothstep(.05, .4, a);
        return (c + mix(t, uText, .5) * coast * .55) * haze;
      }`,
    });
    // Hides whatever lies behind the horizon of the sea.
    const sea = relief.sheet({ nx: 1, ny: 1, declare: 'uniform float uSize, uMiddle;', values: { uSize: 70, uMiddle: 0 }, shape: 'vec3 shape(vec2 uv, int i) { return vec3((uv.x - .5) * uSize, -.004, (uv.y - .5) * uSize + uMiddle); }', shade: 'vec3 shade() { return vec3(0.); }' });
    const route = relief.wire({
      pieces: 120, wide: 1.6, declare: `${declare} uniform float uSailed;`, place, values: { ...values, uSailed: 0 }, order: 2,
      curve: `vec3 curve(float s, int i, inout float alpha, inout vec3 c) {
        vec3 p = extraOf(i).xyz, q = extraOf(i + 1).xyz;
        vec2 d = q.xy - p.xy;
        float size = max(length(d), .01), x = mix(p.z * 1.02 / size, 1. - q.z * 1.02 / size, s);
        vec2 b = mix(p.xy, q.xy, x) + vec2(-d.y, d.x) * .10 * sin(PI * x);
        alpha = (i == uPart - 1 && s > uSailed ? 0. : .55) * step(.5, fract(s * size * 4.5));
        return vec3(b.x, .003, b.y);
      }`,
    });
    const curve = `vec3 curve(float s, int i, inout float alpha, inout vec3 c) {
      float e = land(s * 1.05, 0., 1.);
      c = mix(tintAt(0.), uText, sat(e * 1.6)); alpha = e > 0. ? 1. : .35;
      return spot(uPart, uPen, s * 1.05, e + .006);
    }`;
    const halo = relief.wire({ pieces: 120, wide: 30, soft: true, declare, place, curve, values: { ...values }, order: 3 }), pen = relief.wire({ pieces: 120, wide: 2.8, declare, place, curve, values: { ...values }, order: 4 });

    return {
      prepare(spectra, { duration }) {
        const chart = chartOf(spectra.parts, duration);
        return { chart, extra: (part, i) => [...chart.islands[i], 0] };
      },
      camera({ time, index, settled, built, end, drift, rest }) {
        if (rest) return { at: [0, 0, 0], distance: 13, yaw: 0, pitch: .7, fov: 32, y: 500 };
        const { islands, middle, far } = built.chart, to = islands[index], from = islands[index - 1] || to, sailed = settled(SAIL), hop = Math.sin(Math.PI * sailed);
        return {
          at: [mixOf(mixOf(from[0], to[0], sailed), 0, end), .2 * (1 - end), mixOf(mixOf(from[1], to[1], sailed), middle, end)], distance: mixOf(6 * mixOf(from[2], to[2], sailed) + 4.5 * hop, far, end),
          yaw: .32 * drift * Math.sin(time / 71) * (1 - end), pitch: mixOf(.56 + .22 * hop, .86, end), fov: 32, y: mixOf(560, 500, end),
        };
      },
      draw({ now, index, part, settled, writing, built: { chart }, end, level, glow }) {
        const ends = settling.into(part, now), values = { uPart: index, uPen: ends.pen, uFirst: ends.first }, wide = Math.max(70, chart.far * 3);
        sea.show({ uSize: wide, uMiddle: chart.middle });
        islands.show({ ...values, uHaze: mixOf(.2, .012 * 23 / chart.far, end) }, index + 1);
        route.show(1, { ...values, uSailed: settled(SAIL * .8) }, index);
        const seen = (1 - end) * writing;
        halo.show((.1 + .34 * level) * Math.min(1, glow) * seen, values); pen.show(seen, values);
      },
      rest(line) {
        const islands = [[-3.6, .9, 1], [0, -.9, 1.25], [3.7, .7, 1.05]];
        for (const [x, z, size] of islands) for (let ring = 1; ring <= 4; ring++) {
          const radius = size * ring / 3, wave = angle => radius * (1 + .07 * Math.sin(angle * 3 + x) + .04 * Math.sin(angle * 5 + ring));
          line(around(angle => [x + Math.sin(angle) * wave(angle), 0, z + Math.cos(angle) * wave(angle)], START), ring === 3 ? 1 : .45);
        }
      },
    };
  },
});
