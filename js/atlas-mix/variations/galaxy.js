// Galaxy Atlas — every note is a star. It is born at the end of the spiral arm and
// drifts into place, low notes near the middle of the arm and high ones around it.
import { STAR_DEFAULTS, PER_BAR, starsOf } from '../relief-model.js';
import { mixOf, oncePerMix } from '../mix-grid.js';
import { reliefPicture } from '../relief-picture.js';

const TURNS = 3.1, CORE = .1;             // of the arm, and its radius where it begins
const USUAL = 180000;                     // stars in a mix that looks right without correction
const wound = share => share ** .72, reach = share => CORE + (1 - CORE) * wound(share);
const PLACE = `
  // A point on the arm at share u of the mix, moved outwards and up.
  vec3 arm(float u, float out_, float y) {
    float w = pow(u, .72), a = w * ${TURNS} * TAU + uSpin, r = ${CORE} + ${1 - CORE} * w + out_;
    return vec3(cos(a) * r, y, -sin(a) * r);
  }
`;

export default reliefPicture({
  id: 'galaxy', name: 'Galaxy Atlas', word: 'SECTOR', bloom: .75,
  create(relief, { settings }) {
    const declare = 'uniform float uSpin;', place = PLACE, values = { uSpin: 0 };
    const stars = relief.stars({
      declare: `${declare} uniform float uGain, uSize;`, place, values: { ...values, uGain: 1, uSize: 1 }, order: 2,
      spot: `vec3 spot(vec4 star, inout float size, inout vec3 c) {
        float age = uNow - star.x, f = star.y, v = star.z, n = star.w, u = star.x / uEnd;
        if (age < 0.) { c = vec3(0.); return vec3(0.); }
        float r1 = random(n), r2 = random(n + 7.3), r3 = random(n + 19.1), settled = 1. - exp(-age / 95.);
        float out_ = (r1 + r2 + random(n + 3.7) - 1.5) * 1.1 * (.018 + .085 * f * f + .02 * f), up = (r3 + random(n + 31.) + random(n + 53.) - 1.5) * (.012 + .085 * f * (1. - .5 * u));
        vec3 p = arm(u, out_ * settled, mix(.02 + f * .34, up, settled));
        p.xz += (vec2(r2, r3) - .5) * .02 * settled;
        vec3 note = f < .38 ? mix(uLow, uMid, f / .38 * .4) : f < .7 ? mix(uMid, uHigh, (f - .38) / .32 * .7) : mix(uHigh, uText, .35);
        float born = exp(-age / 22.), wave = pulse(.10 + (uNow / uEnd - u) * 9.);
        size = (1. + 1.5 * v * v * r2 * r2 + born * 3.6 * v) * uSize;
        c = mix(mix(tintAt(age), note, .45), uText, born * .5) * ((.045 + .26 * v * v * v) * (1. + 3.5 * wave) * (.25 + 1.6 * r2 * r2 * r2) * uGain + born * .8 * v);
        return p;
      }`,
    });
    const trail = relief.wire({
      pieces: 900, wide: 110, soft: true, declare, place, values: { ...values }, order: 1,
      curve: `vec3 curve(float s, int i, inout float alpha, inout vec3 c) {
        float u = s * uNow / uEnd;
        c = tintAt(uNow * (1. - s)); alpha = .5 + .5 * texture(uPerPhrase, vec2(.12, s * uNow / ${PER_BAR}. / uBars)).g;
        return arm(u, 0., 0.);
      }`,
    });
    // The spectrum of the moment, as a column of light where the stars come from.
    const curve = `vec3 curve(float s, int i, inout float alpha, inout vec3 c) {
      float v = field(s, 0., 1.);
      c = mix(tintAt(0.), uText, v); alpha = pow(v, 3.) * 1.6;
      return arm(uNow / uEnd, 0., .02 + s * .34);
    }`;
    const light = { declare, place, curve, look: 'add', depth: false };
    const halo = relief.wire({ pieces: 80, wide: 18, soft: true, ...light, values: { ...values }, order: 3 }), column = relief.wire({ pieces: 80, wide: 1.8, ...light, values: { ...values }, order: 4 });

    return {
      prepare(spectra, { A, mix }) {
        const cloud = oncePerMix(A, mix, 'galaxy', () => starsOf(spectra));
        stars.load(cloud.stars);
        return cloud;
      },
      camera({ now, spectra, end, rest }) {
        const radius = reach(rest ? 1 : now / spectra.end);
        return { at: [0, mixOf(.02, 0, end), 0], distance: mixOf(.72 + 2.38 * radius, 3.5, end), yaw: 0, pitch: mixOf(.5, .72, end), fov: 34, y: mixOf(490, 495, end) };
      },
      draw({ time, now, spectra, built: { starts, count }, end, level, glow, drift }) {
        const share = now / spectra.end, uSpin = -wound(share) * TURNS * Math.PI * 2 - 1.05 + .1 * drift * Math.sin(time / 53) + .9 * end, read = key => (settings[key] ?? STAR_DEFAULTS[key]) / 100;
        // A short arm holds few stars, which shine brighter. So do those of a short mix.
        const uGain = mixOf(3.4, 1.1, share ** .45) * Math.max(.75, Math.min(2.5, Math.sqrt(USUAL / Math.max(1, count)))) * read('starLight');
        trail.show(.05, { uSpin });
        stars.show(starts[Math.min(starts.length - 1, Math.ceil(now / PER_BAR) + 1)], { uSpin, uGain, uSize: read('starSize') });
        halo.show((.12 + .3 * level) * Math.min(1, glow) * (1 - end), { uSpin }); column.show(1 - end, { uSpin });
      },
      rest(line) {
        const arm = Array.from({ length: 361 }, (_, i) => { const u = i / 360, angle = wound(u) * TURNS * Math.PI * 2 - 1.05; return [Math.cos(angle) * reach(u), 0, -Math.sin(angle) * reach(u)]; });
        for (const wide of [-.05, 0, .05]) line(arm.map(([x, y, z], i) => { const grow = 1 + wide * (i / 360) / Math.hypot(x, z); return [x * grow, y, z * grow]; }), wide ? .4 : 1);
      },
    };
  },
});
