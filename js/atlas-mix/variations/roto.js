// Roto Atlas — a turning disc of circles, one for every beat. None is quite in the
// middle, so together they look like a funnel that turns with the music.
import { threads } from '../gpu-lines.js';
import { countLabel, gridOf } from '../mix-grid.js';
import { ROTO_DEFAULTS, swellAt } from '../mix-model.js';
import { CIRCLES, MIDDLE, discAt, radiusAt } from '../roto-model.js';

const POINTS = 145;                       // on a circle; the last lies on the first
const SPEED = 760, REACH = 1500;          // of the light a kick sends out: pixels a second, and pixels

export default {
  id: 'roto', name: 'Roto Atlas', names: 'stack', patch: .9, shade: { top: 110, bottom: 210, strength: .92 },
  create({ settings, lines }) {
    const disc = { rings: new Float32Array(CIRCLES * 4), looks: new Float32Array(CIRCLES * 4) }, picture = lines.load(threads(CIRCLES, POINTS));
    const strokes = lines.strokes({
      declare: `uniform vec4 uRings[${CIRCLES}], uLooks[${CIRCLES}]; uniform float uThick, uSpeed, uReach;`,
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        vec4 ring = uRings[int(p.z + .5)], look = uLooks[int(p.z + .5)];
        float wave = pulse(ring.z / uSpeed) * (1. - smoothstep(.6, 1., ring.z / uReach)), a = p.x * TAU;
        c.rgb = mix(look.x * uLow + look.y * uMid + look.z * uHigh, vec3(1.), sat(.5 * wave));
        c.a = min(1., ring.w * (1. + wave));
        w = uThick * (look.w * (1. + 1.1 * wave) + 1.6 * wave);
        return ring.xy + ring.z * vec2(cos(a), sin(a));
      }`,
      values: { uRings: disc.rings, uLooks: disc.looks, uThick: 1, uSpeed: 1, uReach: 1 },
    });

    function update({ A, time, mix, glow }) {
      if (!A) { strokes.hide(); return { idle: true }; }
      const { rotoDepth, rotoLines, rotoTurn } = { ...ROTO_DEFAULTS, ...settings }, grid = gridOf(A, mix);
      const { index, beat } = discAt(grid, time, { depth: rotoDepth / 100, turn: rotoTurn, swell: swellAt(A, time) }, disc);
      strokes.show(picture);
      strokes.set({ uThick: rotoLines / 100, uSpeed: SPEED * glow.speed, uReach: REACH * glow.reach });
      return { grid, index, beat };
    }

    function paint(p, s, { palette }) {
      if (s.idle) for (let i = 1; i < CIRCLES; i += 2) p.ring(MIDDLE[0] + 1.6 * i, MIDDLE[1], radiusAt(i), 1, palette.rgb.guides, .3);
    }

    return {
      update, paint, dispose() {},
      meta: s => `${countLabel('TRACK', s.grid.parts, s.index)}  ·  ONE CIRCLE = 1 BEAT`,
      info: s => s.idle ? { idle: true } : { part: s.index + 1, parts: s.grid.parts.length, circle: Math.floor(s.beat) + 1 },
    };
  },
};
