// Pool Atlas — the net of light on the floor of a pool. Slow waves bend the light
// into bright lines. Every kick shakes the water, which pulls the net into another
// pattern for a moment, and sends a ripple through it from the middle.
import * as THREE from 'three';
import { WAS, createTape, untaped } from '../gpu-tape.js';
import { countLabel, gridOf, sharesAt } from '../mix-grid.js';
import { POOL_DEFAULTS, blend } from '../mix-model.js';
import { WAVES, stillWater, waterAt } from '../pool-model.js';

const ACROSS = 640, DOWN = 360, BEYOND = 1.15;   // rays of light, and how far past the frame they start
const TOP = 25, CLEAR = 20, HALF = 430, WIDE = 1080;   // of the light; CLEAR is what stays free above the text
const SPEED = 620, FADE = 760;            // of a ripple: pixels a second, and pixels in which it loses most of its height
const FINE = 1.22, RIPPLE = 22;           // how close the waves are, and how high a ripple is
const SHOCK = 2400, WEAKEN = 1700, WARP = 85;   // the same for the shake, and how many pixels it moves the waves

const vertexShader = `
  ${WAS}
  uniform vec4 uWaves[${WAVES.length * 2}];   // direction and closeness of the crests, moment, height
  uniform vec2 uBend, uTwist, uMiddle;
  uniform float uDepth, uCells, uRipples, uWarp;
  uniform int uCount;
  out vec2 vFrom, vTo;
  out float vRipple;
  float far(vec2 q) { return length((q - uMiddle) * vec2(1., 1.25)); }
  float ripple(float away) { float push = was(away / ${SPEED}.).x; return push * push; }
  float height(vec2 q) {
    float away = far(q), sum = 0.;
    // Slow swell from six directions, bent a little so that nothing repeats.
    vec2 w = (q - uMiddle) * ${FINE} / uCells;
    w += 40. * vec2(sin(w.y * .0061 + uBend.x), sin(w.x * .0053 + uBend.y));
    // A kick pushes them out of place, some one way and some the other.
    w += uWarp * was(away / ${SHOCK}.).z * exp(-away / ${WEAKEN}.) * vec2(sin(w.y * .0105 + uTwist.x), sin(w.x * .0092 + uTwist.y));
    for (int i = 0; i < uCount; i++) sum += uWaves[i].w * sin(dot(w, uWaves[i].xy) + uWaves[i].z);
    return sum * uCells + uRipples * ripple(away) * exp(-away / ${FADE}.);
  }
  void main() {
    // The slope of the water decides where a ray of light comes down.
    vec2 q = vec2(960., 540.) + position.xy * vec2(960., -540.), x = vec2(4., 0.), y = x.yx;
    vec2 slope = vec2(height(q + x) - height(q - x), height(q + y) - height(q - y)) / 8.;
    vFrom = q; vTo = q + slope * uDepth; vRipple = ripple(far(q));
    gl_Position = vec4(vTo.x / 960. - 1., 1. - vTo.y / 540., 0., 1.);
  }
`;
const fragmentShader = `
  in vec2 vFrom, vTo;
  in float vRipple;
  out vec4 color;
  uniform vec2 uMiddle;
  uniform vec3 uTint, uLow;
  uniform float uHalf, uLevel, uPulse;
  void main() {
    // Where a patch of water throws its light on a smaller patch of floor, it is brighter.
    vec2 a = dFdx(vFrom), b = dFdy(vFrom), c = dFdx(vTo), d = dFdy(vTo);
    float focus = abs(a.x * b.y - a.y * b.x) / max(1e-4, abs(c.x * d.y - c.y * d.x));
    float light = max(0., min(focus, 7.) - .55) * .3;
    vec2 away = (vTo - uMiddle) / vec2(${WIDE}., uHalf);
    light *= 1. - smoothstep(.35, 1., dot(away, away));
    color = vec4(mix(uTint, uLow, .5 * vRipple) * light * uLevel * (.62 + 1.7 * vRipple * uPulse), 0.);
  }
`;

export default {
  id: 'pool', name: 'Pool Atlas', names: 'stack', patch: .9,
  create({ settings, scene }) {
    const tape = createTape(), vector = () => new THREE.Vector3(), uniforms = {};
    for (const [name, value] of Object.entries({
      ...untaped(), uWaves: Array.from({ length: WAVES.length * 2 }, () => new THREE.Vector4()), uBend: new THREE.Vector2(), uTwist: new THREE.Vector2(), uMiddle: new THREE.Vector2(960, TOP + HALF),
      uDepth: 0, uCells: 1, uRipples: 0, uWarp: 0, uCount: WAVES.length, uTint: vector(), uLow: vector(), uHalf: HALF, uLevel: 1, uPulse: 0,
    })) uniforms[name] = { value };
    const geometry = new THREE.PlaneGeometry(2 * BEYOND, 2 * BEYOND, ACROSS, DOWN), material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false; mesh.renderOrder = 12;
    scene.add(mesh);
    const set = values => { for (const [name, value] of Object.entries(values)) uniforms[name].value = value; };

    function update({ A, time, mix, palette, glow, textTop }) {
      const { poolCells, poolDepth, poolRipples, poolShake } = { ...POOL_DEFAULTS, ...settings }, c = palette.rgb, cells = poolCells / 100;
      const grid = A && gridOf(A, mix), water = A ? waterAt(grid, time) : stillWater(), half = Math.min(HALF, (textTop - CLEAR - TOP) / 2);
      water.waves.forEach((wave, i) => uniforms.uWaves.value[i].fromArray(wave));
      uniforms.uBend.value.fromArray(water.bend); uniforms.uTwist.value.fromArray(water.twist); uniforms.uMiddle.value.set(960, TOP + half);
      uniforms.uLow.value.fromArray(c.low); uniforms.uTint.value.fromArray(A ? blend(sharesAt(grid, water.turn), [c.low, c.mid, c.high]) : c.guides);
      // Larger cells need deeper water to stay as sharp, which must not make the ripples stronger too.
      set({ ...(A ? tape.play(A, time) : untaped()), uCount: water.waves.length, uDepth: water.depth * cells * poolDepth / 100, uCells: cells, uRipples: RIPPLE * poolRipples / 100 / cells, uWarp: WARP * poolShake / 100, uHalf: half, uLevel: A ? 1 : .45, uPulse: glow.level });
      return A ? { grid, index: water.turn.index, depth: water.depth, waves: water.waves.length } : { idle: true };
    }

    return {
      update, paint() {},
      meta: s => `${countLabel('TRACK', s.grid.parts, s.index)}  ·  RIPPLES FROM THE BASS`,
      info: s => s.idle ? { idle: true } : { part: s.index + 1, parts: s.grid.parts.length, depth: s.depth, waves: s.waves },
      dispose() { scene.remove(mesh); geometry.dispose(); material.dispose(); tape.dispose(); },
    };
  },
};
