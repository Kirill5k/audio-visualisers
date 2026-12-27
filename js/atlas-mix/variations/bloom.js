// Bloom Atlas — the mix as a flower. Every track opens one petal, a little further
// round and a little longer than the last, with low notes along its middle and high
// ones at its edges.
import { mixOf } from '../mix-grid.js';
import { smooth } from '../mix-model.js';
import { petalsOf } from '../relief-model.js';
import { reliefPicture } from '../relief-picture.js';

const GOLDEN = 2.399963, WIDE = .4;       // from petal to petal, and the width of one of length 1
const PLACE = `
  // The sound at share s along petal i, how fast it changes there, and where that is.
  float ageOf(int i, float s, out float d) {
    if (i == uPart) { vec2 q = warp(s); d = q.y; return q.x; }
    vec2 span = spanOf(i);
    d = span.y - span.x; return uNow - mix(span.x, span.y, s);
  }
  float along(int i, float s) { return i == uPart ? mix(uFirst, uPen, s) : s; }
  float sizeOf(int i) { return extraOf(i).x; }
  // The inner petals stand steeply, the outer ones are longer and lie flat. a runs
  // from edge to edge, h stands off the petal, and lift bends it further along.
  vec3 petal(int i, float v, float a, float h, float lift) {
    float n = float(i) / float(max(uTracks - 1, 1)), turn = float(i) * ${GOLDEN} + uSpin, size = sizeOf(i);
    float e0 = mix(1.52, .62, pow(n, .75)) - uOpen * .25, e1 = mix(1.95, -.10, pow(n, .62)) - uOpen * .55, de = e1 - e0;
    if (abs(de) < .02) de = .02;
    float e = e0 + de * (v + lift), tip = sat(((i == uPart ? uPen : 1.) - v) / .12);
    float w = ${WIDE} * uBroad * size * pow(sin(PI * pow(clamp(v * .94 + .03, 0., 1.), .62)), .75) * sqrt(1. - (1. - tip) * (1. - tip));
    vec2 c = vec2(sin(e) - sin(e0), cos(e0) - cos(e)) / de * size + vec2(-sin(e), cos(e)) * (a * a * w * mix(.55, .30, n) + h) + vec2(.05 + .10 * n, 0.);
    return vec3(cos(turn), 0., sin(turn)) * c.x + vec3(0., c.y, 0.) + vec3(-sin(turn), 0., cos(turn)) * a * w * mix(1., .93, a * a);
  }
  float high(float a, float age, float lod) {
    float v = field(pow(abs(a), .9) * .96, age, settle(age, lod));
    return mix(pow(v, 2.1) * 1.4, pow(sat(v * 1.8 - .18), 1.5), smoothstep(160., 900., age));
  }
`;

export default reliefPicture({
  id: 'bloom', name: 'Bloom Atlas', word: 'PETAL',
  create(relief) {
    const values = { uPen: 0, uFirst: 0, uPart: 0, uOpen: 0, uSpin: 0, uBroad: 1 }, declare = 'uniform float uPen, uFirst, uOpen, uSpin, uBroad; uniform int uPart;', settling = relief.settling(.10);
    const petals = relief.sheet({
      nx: 72, ny: 220, declare, place: PLACE, values: { ...values, uWarp: settling.texture },
      shape: `vec3 shape(vec2 uv, int i) {
        float d, a = uv.x * 2. - 1., age = ageOf(i, uv.y, d), v = along(i, uv.y), size = sizeOf(i), h = high(a, age, log2(max(d / 220. * 1.5, 1.)));
        vAge = age; vAmp = h; vGap = d / ((i == uPart ? uPen - uFirst : 1.) * 430. * size * .7); vX = vec4(a, v, 0., 0.);
        float fresh = i == uPart ? exp(-age / 40.) : 0.;
        h *= .05 * uHeight;
        return petal(i, v, a, h * size * (1. + fresh), fresh * h);
      }`,
      shade: `vec3 shade() {
        vec3 t = tintAt(vAge);
        float a = sat(vAmp), veins = line(sign(vX.x) * pow(abs(vX.x), .85) * 11., 1.25) * uLines, edge = 1. - smoothstep(1.2 * uScale, 2.2 * uScale, (1. - abs(vX.x)) / max(fwidth(vX.x), 1e-5));
        float old = ageOfTrack(vI), wave = mix(pulse(((vI == uPart ? uPen : 1.) - vX.y) * 1.3), .55 * pulse(.35 + old * .07 + (1. - vX.y) * .5), sat(old));
        vec3 bright = ramp(t, a), c = bright * (.045 + .26 * lit(vP) * (a + .16));
        c += bright * veins * (.13 + .87 * smoothstep(.03, .5, a)) * (1. + 1.7 * wave) + bright * ruled(vAge, 7., 1.) * uLines * .34 * a;
        c += mix(t, uText, .35) * edge * .62 + t * wave * .10;
        return c * mix(.55, 1., smoothstep(0., .3, vX.y));
      }`,
    });

    return {
      prepare(spectra, { duration }) {
        const { sizes, broad } = petalsOf(spectra.parts, duration);
        return { broad, extra: (part, i) => [sizes[i], 0, 0, 0] };
      },
      camera({ index, share, count, end, rest }) {
        // The first petal is seen from close by, until it has grown.
        const n = rest ? 1 : (index + share) / count, near = rest || index ? 1 : smooth(share * 1.1);
        return {
          at: [0, mixOf(.42, .34, n) * mixOf(.3, 1, near), 0], distance: mixOf(1.05, 3.85, n ** .76) * mixOf(1.55, 1.72, smooth(n * 1.5 - .5)) * mixOf(.55, 1, near) * (1 + .05 * end),
          yaw: 0, pitch: mixOf(.42, .98, n ** .7) + .06 * end, fov: 28, y: 498,
        };
      },
      draw({ time, now, index, part, share, count, end, built, drift }) {
        const { pen, first } = settling.into(part, now, { fade: .25 });
        // The flower turns as it grows, so that the open petal faces the camera.
        petals.show({
          uPart: index, uPen: Math.max(.03, pen), uFirst: first, uBroad: built.broad, uOpen: .1 * (index + share) / count + .22 * end,
          uSpin: 1.9 - (index + smooth(share)) * GOLDEN + .35 * drift * Math.sin(time / 60) + 1.2 * end,
        }, index + 1);
      },
      rest(line) {
        const petals = 13, steps = 40;
        for (let i = 0; i < petals; i++) {
          const n = i / (petals - 1), size = mixOf(.62, 1.62, n), turn = i * GOLDEN, slope = mixOf(1.1, .3, n);
          const point = (v, side) => {
            const out = .05 + .1 * n + size * v * Math.cos(slope), across = side * WIDE * size * Math.sin(Math.PI * v ** .62) ** .75;
            return [Math.cos(turn) * out - Math.sin(turn) * across, size * v * Math.sin(slope), Math.sin(turn) * out + Math.cos(turn) * across];
          };
          line(Array.from({ length: steps * 2 + 1 }, (_, j) => j <= steps ? point(j / steps, 1) : point(2 - j / steps, -1)), mixOf(.35, .9, n));
        }
      },
    };
  },
});
