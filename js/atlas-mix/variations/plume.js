// Plume Atlas — a feather for every track, in a fan that opens as the mix goes on.
// Every bar is a pair of barbs, with the bass at the quill and the hats at the tips,
// so a feather shows how its track sounds.
import * as THREE from 'three';
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { createInk } from '../gpu-lines.js';
import { paintPen } from '../mix-frame.js';
import { BAR, countLabel, finale, gridOf, mixOf, oncePerMix, spanLabel } from '../mix-grid.js';
import { PLUME_DEFAULTS, bassAt } from '../mix-model.js';
import { QUILL, barsPerBarb, fanAt, leanAt } from '../plume-model.js';
import { NOTES, soundOf } from '../sound-model.js';

const CX = 960, CY = 918, TOP = 106;      // the foot of the fan, and where its highest feather ends
const BARBS = 11, SHAFT = 90;             // pieces of a barb and of a quill

function makeFeathers(A, mix) {
  const grid = gridOf(A, mix), sound = soundOf(A, mix), bars = barsPerBarb(grid), ink = createInk(1 << 17), longest = Math.max(...grid.parts.map(part => part.end - part.start)), pace = grid.duration / grid.total;
  const feathers = grid.parts.map(part => {
    const from = grid.beatAt(part.start), to = grid.beatAt(part.end), pairs = Math.max(1, Math.round((to - from) / BAR / bars)), step = (to - from) / pairs, tint = part.shares, quill = tint.map(share => share * .5);
    for (let i = 0; i <= SHAFT; i++) ink.add(i / SHAFT, 0, part.index, mixOf(part.start, part.end, Math.max(0, (i / SHAFT - QUILL) / (1 - QUILL))), quill, .85, 2.6 - 1.7 * i / SHAFT, i < SHAFT, 0, 1);
    for (let pair = 0; pair < pairs; pair++) {
      const a = from + pair * step, loud = grid.loudness(a, a + step), x = mixOf(QUILL, 1, (pair + .5) / pairs), time = grid.timeOf(a);
      for (const side of [-1, 1]) for (let k = 0; k <= BARBS; k++) {
        const t = k / BARBS, heard = sound.average(Math.round(clamp(t * .96 + .02) * (NOTES - 1)), a, a + step), band = t < .36 ? 0 : t < .74 ? 1 : 2;
        ink.add(x, side * t, part.index, time + t * step * .5 * pace, tint.map((share, j) => .62 * share + (j === band ? .38 : 0)), .1 + .95 * heard ** 1.25, 1 + 1.5 * heard, k < BARBS, .62 + .38 * loud, heard);
      }
    }
    return { ...part, share: mixOf(.8, 1, (part.end - part.start) / longest) };
  });
  return { grid, bars, feathers, ink: ink.finish() };
}

export default {
  id: 'plume', name: 'Plume Atlas', names: 'stack', patch: .9,
  create({ settings, lines }) {
    const strokes = lines.strokes({
      // For every feather its turn, length and width.
      declare: 'uniform sampler2D uFan; uniform vec2 uFoot; uniform float uFit, uWide, uThick, uSpeed, uReach, uEnd, uLive;',
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        vec4 fan = texelFetch(uFan, ivec2(int(p.z + .5), 0), 0);
        float t = abs(p.y), fresh = exp(-(uNow - p.w) / 14.);
        float vane = smoothstep(.08, .5, p.x) * sqrt(max(0., 1. - pow(max(0., (p.x - .62) / .385), 2.))) * fan.z * uWide * e.z;
        float along = p.x * fan.y + vane * .95 * pow(t, 1.35), far = along + 20. * t, wave = pulse(far / uSpeed) * exp(-far / uReach);
        float side = sign(p.y) * vane * (1.08 * t - .08 * t * t) * (1. + .1 * wave) + fresh * t * t * 5. * sin(uNow * 2.1 + p.x * 40. + p.y * 3.) * uLive;
        float lean = fan.x * (1. + .1 * pow(along / 800., 2.)) + .012 * sin(uNow * .5 + p.z * 1.7) * along / 800.;
        c.rgb = mix(c.rgb, vec3(1.), sat(.55 * fresh + .32 * wave));
        c.a = min(1., c.a * (.72 + .5 * fresh + .75 * wave + .2 * uEnd));
        w *= uThick * (1. + .35 * fresh + .35 * wave);
        return uFoot + uFit * (mat2(cos(lean), sin(lean), -sin(lean), cos(lean)) * vec2(side, -along));
      }`,
      values: { uFan: null, uFoot: [CX, CY], uFit: 1, uWide: 1, uThick: 1, uSpeed: 1, uReach: 1, uEnd: 0, uLive: 0 },
    });
    let set = null, picture = null, fan = null;

    function clear() { picture?.dispose(); fan?.dispose(); set = picture = fan = null; }

    function update({ A, time, duration, mix, glow, textTop }) {
      if (!A) { strokes.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'plume', () => makeFeathers(A, mix));
      if (next !== set) {
        clear(); set = next; picture = lines.load(set.ink); strokes.show(picture);
        fan = new THREE.DataTexture(new Float32Array(set.feathers.length * 4), set.feathers.length, 1, THREE.RGBAFormat, THREE.FloatType);
      }
      const index = set.grid.partAt(time), feather = set.feathers[index], level = bassAt(A, time), places = fanAt(set.feathers, index, time, fan.image.data), { plumeWidth, plumeLines } = { ...PLUME_DEFAULTS, ...settings };
      fan.needsUpdate = true;
      // The foot stands behind the text, and moves up with it.
      const foot = clamp(textTop + 13, 600, CY), fit = (foot - TOP) / (CY - TOP);
      strokes.set({ uFan: fan, uFoot: [CX, foot], uFit: fit, uWide: plumeWidth / 100, uThick: plumeLines / 100, uSpeed: 820 * glow.speed, uReach: 760 * glow.reach, uEnd: finale(duration, time), uLive: level });
      const along = mixOf(QUILL, 1, clamp((time - feather.start) / (feather.end - feather.start))) * places[index * 4 + 1], lean = leanAt(places[index * 4], along, time, index);
      return { index, fit, x: CX + Math.sin(lean) * along * fit, y: foot - Math.cos(lean) * along * fit, level };
    }

    function paint(p, s, { palette, glow }) {
      if (s.idle) { for (let i = -6; i <= 6; i++) { const turn = i * .19; p.line(CX + 90 * Math.sin(turn), CY - 90 * Math.cos(turn), CX + 800 * Math.sin(turn), CY - 800 * Math.cos(turn), 1, palette.rgb.guides, .25); } return; }
      paintPen(p, s.x, s.y, glow, palette.rgb.low, s.level, { size: glow.dot * .9 });
    }

    return {
      update, paint, dispose: clear,
      meta: s => `${countLabel('FEATHER', set.feathers, s.index)}  ·  ONE BARB = ${spanLabel(set.grid, set.bars)}`,
      info: s => s.idle ? { idle: true } : { feather: s.index, feathers: set.feathers.length, barsPerBarb: set.bars, points: set.ink.count, fit: s.fit },
    };
  },
};
