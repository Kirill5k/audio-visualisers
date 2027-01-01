// Silk Atlas — one band of fine threads across the frame. The sound enters at the
// left and runs along it: kicks lift the edge of the bass, and every thread lights up on
// a note of its own. Each track folds the band another way and adds a few threads.
// If asked to, every thread also draws the waveform of its part of the sound.
import { threads } from '../gpu-lines.js';
import { HEARD, createEar, quiet } from '../gpu-sound.js';
import { WAS, createTape, untaped } from '../gpu-tape.js';
import { WAVEFORM, createWaves } from '../gpu-waveform.js';
import { countLabel, gridOf, sharesAt } from '../mix-grid.js';
import { SILK_DEFAULTS, blend } from '../mix-model.js';
import { THREADS, bandAt, bandAtRest } from '../silk-model.js';

const POINTS = 260, FINER = 700;          // on a thread, and on one that draws a waveform
const MIDDLE = 478;                       // the height the band lies at

export default {
  id: 'silk', name: 'Silk Atlas', names: 'stack', patch: .9, shade: { top: 100, bottom: 200, strength: .9 },
  create({ settings, lines }) {
    const ear = createEar(), tape = createTape(), waves = createWaves();
    let picture = null, finer = null;
    const strokes = lines.strokes({
      declare: `${HEARD} ${WAS} ${WAVEFORM}
        uniform vec4 uFirst, uBetween, uLast;
        uniform vec3 uInk;
        uniform float uOpen, uThreads, uCrossing, uReach, uThick, uFaint, uWave;
        float curve(vec4 k, float s, float ago) { return k.x * (sin(s * k.y + k.z - ago * .11) + .45 * sin(s * k.y * 1.9 + k.w + ago * .083)); }
        // The height of a thread: from one curve to another, by way of a third.
        float heightAt(float s, float v, float ago, vec2 push) {
          float u = 1. - v, bent = u * u * curve(uFirst, s, ago) + 2.6 * u * v * curve(uBetween, s, ago) + v * v * curve(uLast, s, ago);
          return uOpen * (bent * (.55 + .45 * smoothstep(0., .25, s)) + (v - .5) * 90.) - push.x * push.x * 92. * exp(-v * 2.4) * (1. - .35 * s) - push.y * 34. * v * v;
        }`,
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        // The last thread to arrive fades in.
        float s = p.x, v = p.z / (uThreads - 1.), there = sat(uThreads - p.z), ago = s * uCrossing;
        if (there <= 0.) { c.a = 0.; return vec2(-99.); }
        vec2 push = was(ago).xy, lift = push * (uWave > 0. ? .25 : 1.);   // a waveform moves enough by itself
        float y = heightAt(s, v, ago, lift), gap = abs(heightAt(s, v + 1. / (uThreads - 1.), ago, lift) - y), own = heard(v, ago);
        own *= own;
        if (uWave > 0.) y -= uWave * mix(120., 46., sqrt(v)) * (1. - .35 * s) * waveAt(v, s);
        vec3 band = v < .5 ? mix(uLow, uMid, v * 2.) : mix(uMid, uHigh, v * 2. - 1.);
        c.rgb = mix(mix(band, uInk, .45), vec3(1.), sat(.6 * own * uPulse * (1. - s)));
        c.a = min(1., .3 + (.1 + .24 * uPulse) * push.x + own * (.35 + .75 * uPulse * exp(-1.5 * s / uReach)));
        // Threads that lie almost on one another would draw a pattern of their own.
        c.a *= uFaint * there * (.35 + .65 * sat((gap - .4) / 2.));
        w = uThick * (1.25 + 1.5 * own);
        return vec2(-30. + 1980. * s, ${MIDDLE}. + y);
      }`,
      values: { ...quiet(), ...untaped(), ...waves.still, uFirst: [0, 0, 0, 0], uBetween: [0, 0, 0, 0], uLast: [0, 0, 0, 0], uInk: [1, 1, 1], uOpen: 1, uThreads: 2, uCrossing: 3, uReach: 1, uThick: 1, uFaint: 1, uWave: 0 },
    });
    /** A thread needs more points to draw a waveform than to hang still. */
    function weave(fine) {
      if (picture && finer === fine) return;
      picture?.dispose(); picture = lines.load(threads(THREADS, fine ? FINER : POINTS)); finer = fine;
      strokes.show(picture);
    }

    function update({ A, time, mix, palette, glow }) {
      const { silkFolds, silkLines, silkCrossing, silkWaves, silkWaveHeight } = { ...SILK_DEFAULTS, ...settings }, c = palette.rgb;
      const grid = A && gridOf(A, mix), band = A ? bandAt(grid, time) : bandAtRest(), [uFirst, uLast, uBetween] = band.curves;
      const waving = Boolean(A && silkWaves);
      weave(waving);
      strokes.set({
        ...(A ? { ...ear.listen(A, mix, time), ...tape.play(A, time) } : { ...quiet(), ...untaped() }),
        uFirst, uBetween, uLast, uInk: A ? blend(sharesAt(grid, band.turn), [c.low, c.mid, c.high]) : c.guides,
        uOpen: band.open * silkFolds / 100, uThreads: band.threads, uCrossing: silkCrossing, uReach: glow.reach, uThick: silkLines / 100, uFaint: A ? 1 : .6,
        ...(waving && waves.play(A, time, silkCrossing)), uWave: waving ? silkWaveHeight / 100 : 0,
      });
      return A ? { grid, index: band.turn.index, threads: Math.round(band.threads), waving } : { idle: true };
    }

    return {
      update, paint() {}, dispose() { ear.dispose(); tape.dispose(); waves.dispose(); },
      meta: s => `${countLabel('TRACK', s.grid.parts, s.index)}  ·  ${s.threads} OF ${THREADS} THREADS`,
      info: s => s.idle ? { idle: true } : { part: s.index + 1, parts: s.grid.parts.length, threads: s.threads, waveforms: s.waving },
    };
  },
};
