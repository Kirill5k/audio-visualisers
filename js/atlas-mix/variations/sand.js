// Sand Atlas — sand on a metal plate that rings with the music. The grains gather
// where the plate stands still and draw a figure for every sixteen bars. The bass
// throws them up, and without it the figure comes loose. Every track leaves its
// figure on a small plate.
import * as THREE from 'three';
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { finale, gridOf, mixOf, oncePerMix, randomFrom, spanLabel } from '../mix-grid.js';
import { SAND_DEFAULTS, bassAt, blend, smooth, startedAt } from '../mix-model.js';
import { SECTION, grainsOn, platesOf, restAt, sectionsOf } from '../sand-model.js';
import { soundOf } from '../sound-model.js';

const TAU = Math.PI * 2;
const GRAINS = 52000, STEPS = 12;         // grains on the plate, and how often each moves towards its line
const CX = 960, TOP = 96, SIZE = 764, CLEAR = 45;   // of the plate, and what stays free above the text
const SETTLE = 5, TURN = 2;               // most seconds from one figure to the next, and from one colour to the next
const BASS = .34;                         // average level of the bass that holds a figure together

const RING = `
  // How far the plate moves and the slope there; k is n, m, sign and strength. See ringAt.
  vec3 ring(vec2 p, vec4 k) {
    vec2 a = 3.14159265 * k.xy * p.x, b = 3.14159265 * k.xy * p.y, ca = cos(a), cb = cos(b), sa = sin(a), sb = sin(b);
    return k.w * vec3(ca.x * cb.y + k.z * ca.y * cb.x, -3.14159265 * (k.x * sa.x * cb.y + k.z * k.y * sa.y * cb.x), -3.14159265 * (k.y * ca.x * sb.y + k.z * k.x * ca.y * sb.x));
  }
`;
const PLATE = `
  in vec4 chance;
  out vec4 vColor;
  uniform vec4 uFrom[3], uTo[3];
  uniform vec3 uPlate, uTint, uText;
  uniform float uShare, uLoose, uKick, uThrow, uShine, uGrain, uScale, uNow;
  ${RING}
  void main() {
    // Not all grains set off for the next figure at once.
    float share = smoothstep(0., 1., clamp(uShare * 1.6 - .6 * chance.z, 0., 1.)), slope = 1.;
    vec2 p = position.xy;
    for (int i = 0; i < ${STEPS}; i++) {
      vec3 f = vec3(0.);
      for (int k = 0; k < 3; k++) { if (share < 1.) f += (1. - share) * ring(p, uFrom[k]); if (share > 0.) f += share * ring(p, uTo[k]); }
      p = clamp(p - f.yz * (.8 * f.x / (dot(f.yz, f.yz) + 6.)), 0., 1.);
      slope = length(f.yz);
    }
    // Grains are thrown furthest where the plate moves most.
    float away = .062 / (slope + 5.) * (1. + 2.1 * uThrow * uKick * (.35 + .65 * chance.w)) + .024 * uLoose * (.3 + .7 * chance.z);
    vec2 q = clamp(p + chance.xy * away + uLoose * .006 * vec2(sin(uNow * .7 + chance.z * 40.), cos(uNow * .6 + chance.w * 40.)), -.004, 1.004);
    float large = chance.w * chance.w;
    vColor = vec4(mix(uTint, uText, .12 + .4 * chance.z * uKick * uShine), (.3 + .7 * large) * (.5 + .4 * uKick * uShine) * (1. - .1 * uLoose));
    vec2 at = uPlate.xy + (q - .5) * uPlate.z;
    gl_Position = vec4(at.x / 960. - 1., 1. - at.y / 540., 0., 1.);
    gl_PointSize = max(1.5, (1.7 + 1.3 * large) * uGrain * uScale);
  }
`;
const SMALL = `
  in vec4 look;
  out vec4 vColor;
  uniform float uNow, uGrain, uScale, uFit, uEnd;
  uniform vec3 uLow, uMid, uHigh, uText;
  void main() {
    float since = uNow - position.z;            // since the track ended
    vColor = vec4(mix(look.x * uLow + look.y * uMid + look.z * uHigh, uText, .15 + .3 * uEnd), look.w * smoothstep(0., 2.5, since));
    gl_Position = since < 0. ? vec4(2.) : vec4(position.x / 960. - 1., 1. - mix(${TOP}., position.y, uFit) / 540., 0., 1.);
    gl_PointSize = max(1.2, 1.35 * uGrain * uScale);
  }
`;
const GRAIN = `
  in vec4 vColor;
  out vec4 color;
  void main() { color = vec4(vColor.rgb * vColor.a * smoothstep(1., .35, length(gl_PointCoord * 2. - 1.)), 0.); }
`;

function makeSand(A, mix) {
  const grid = gridOf(A, mix), sections = sectionsOf(grid, soundOf(A, mix)), plates = platesOf(grid.parts.length), random = randomFrom(9), total = plates.reduce((sum, plate) => sum + grainsOn(plate), 0);
  const spots = new Float32Array(total * 3), looks = new Float32Array(total * 4);
  let at = 0;
  plates.forEach((plate, i) => {
    // A track is remembered by the figure of its loudest stretch.
    const part = grid.parts[i], { ways } = sections.filter(section => section.part === i).reduce((a, b) => b.loud > a.loud ? b : a);
    for (let grain = grainsOn(plate); grain > 0; grain--, at++) {
      const [x, y] = restAt(random(), random(), ways).map(value => value + (random() - .5) * .012);
      spots.set([plate.x + x * plate.size, plate.y + y * plate.size, part.end], at * 3);
      looks.set([...part.shares, .5 + .5 * random()], at * 4);
    }
  });
  return { grid, sections, plates, spots, looks };
}

export default {
  id: 'sand', name: 'Sand Atlas', names: 'stack', patch: 0,
  create({ settings, scene, board }) {
    const vector = () => ({ value: new THREE.Vector3() }), number = (value = 0) => ({ value }), ways = () => ({ value: Array.from({ length: 3 }, () => new THREE.Vector4()) });
    const shared = { uNow: number(), uScale: number(1), uGrain: number(1), uText: vector() };
    const large = { ...shared, uFrom: ways(), uTo: ways(), uPlate: vector(), uTint: vector(), uShare: number(), uLoose: number(), uKick: number(), uThrow: number(1), uShine: number(1) };
    const small = { ...shared, uLow: vector(), uMid: vector(), uHigh: vector(), uFit: number(1), uEnd: number() };
    function pointsOf(vertexShader, uniforms) {
      const points = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms, vertexShader, fragmentShader: GRAIN, transparent: true, depthTest: false, depthWrite: false,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      }));
      points.frustumCulled = false; points.renderOrder = 20; points.visible = false;
      scene.add(points);
      return points;
    }
    function fill(points, name, positions, values) {
      points.geometry.dispose();
      points.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)).setAttribute(name, new THREE.BufferAttribute(values, 4));
    }
    const grains = pointsOf(PLATE, large), kept = pointsOf(SMALL, small);
    let set = null;

    /** Where every grain falls before the plate rings, and how it scatters. */
    function scatter() {
      const starts = new Float32Array(GRAINS * 3), chance = new Float32Array(GRAINS * 4), random = randomFrom(77);
      for (let i = 0; i < GRAINS; i++) {
        starts.set([random(), random(), 0], i * 3);
        const angle = random() * TAU, far = Math.sqrt(-2 * Math.log(Math.max(1e-6, random())));
        chance.set([Math.cos(angle) * far, Math.sin(angle) * far, random(), random()], i * 4);
      }
      fill(grains, 'chance', starts, chance);
    }
    scatter();

    function update({ A, time, duration, mix, scale, palette, glow, textTop }) {
      const { sandGrains, sandThrow, sandPlates } = { ...SAND_DEFAULTS, ...settings }, fit = clamp((textTop - CLEAR - TOP) / SIZE, .5, 1), size = SIZE * fit, cy = TOP + size / 2;
      grains.visible = Boolean(A); kept.visible = Boolean(A) && sandPlates;
      if (!A) return { idle: true, size, cy };
      const next = oncePerMix(A, mix, 'sand', () => makeSand(A, mix));
      if (next !== set) { set = next; fill(kept, 'look', set.spots, set.looks); }
      const { grid, sections } = set, index = startedAt(sections, time), section = sections[index], before = sections[Math.max(0, index - 1)], part = grid.parts[section.part], since = time - section.start, short = (section.end - section.start) * .8;
      const c = palette.rgb, bands = [c.low, c.mid, c.high], level = bassAt(A, time), beat = grid.beatAt(time), lately = grid.balance(beat - 6, beat + 2), end = finale(duration, time);
      const loose = (1 - smooth(lately.sums[0] / Math.max(1, lately.samples) / BASS)) * (1 - end), turned = index ? smooth(since / Math.min(TURN, short)) : 1;
      large.uFrom.value.forEach((way, k) => way.fromArray(before.ways[k])); large.uTo.value.forEach((way, k) => way.fromArray(section.ways[k]));
      const [old, own] = [grid.parts[before.part], part].map(({ shares }) => blend(shares, bands));
      large.uTint.value.fromArray(own.map((value, k) => mixOf(old[k], value, turned))); large.uPlate.value.set(CX, cy, size);
      large.uShare.value = index ? clamp(since / Math.min(SETTLE, short)) : 1; large.uLoose.value = loose; large.uKick.value = level * level; large.uThrow.value = sandThrow / 100; large.uShine.value = Math.min(1.5, glow.level);
      small.uLow.value.fromArray(c.low); small.uMid.value.fromArray(c.mid); small.uHigh.value.fromArray(c.high); small.uFit.value = fit; small.uEnd.value = end;
      shared.uNow.value = time; shared.uScale.value = scale; shared.uGrain.value = sandGrains / 100; shared.uText.value.fromArray(c.text);
      return { index, part: section.part, section, size, cy, fit, loose, plates: sandPlates ? set.plates : [] };
    }

    /** Heights in the frame when large text leaves the picture less room. */
    const placed = (y, fit) => mixOf(TOP, y, fit);

    function paint(p, s, { palette, settings }) {
      const c = palette.rgb, half = s.size / 2 + 12, guide = clamp((settings.gridOpacity ?? .24) / .24, 0, 2);
      p.frame(CX - half, s.cy - half, half * 2, half * 2, 1.2, c.guides, (s.idle ? .3 : .4) * guide);
      if (s.idle) { for (const share of [.25, .5, .75]) p.ring(CX, s.cy, share * s.size / 2, 1, c.guides, .2 * guide); return; }
      s.plates.forEach(({ x, y, size }, i) => p.frame(x - 4, placed(y - 4, s.fit), size + 8, (size + 8) * s.fit, 1, i === s.part ? c.low : c.guides, i === s.part ? .9 : (i < s.part ? .3 : .16) * guide));
    }

    /** Track numbers under the small plates. */
    function write(s, { palette }) {
      if (s.idle) return;
      s.plates.forEach(({ x, y, size }, i) => {
        const { number } = set.grid.parts[i], playing = i === s.part, label = Math.min(14, size * .32);
        if (number) board.text(String(number).padStart(2, '0'), x - 4, placed(y + size, s.fit) + 8 + label, { size: label, color: playing ? palette.low : palette.text, alpha: playing ? 1 : i < s.part ? .75 : .35 });
      });
    }

    return {
      update, paint, write,
      meta: s => `${s.section.ways.map(([n, m]) => `${n}:${m}`).join('  ')}  ·  ONE FIGURE = ${spanLabel(set.grid, SECTION)}`,
      info: s => s.idle ? { idle: true } : { figure: s.index + 1, figures: set.sections.length, plates: s.plates.length, grains: GRAINS + set.looks.length / 4, fit: s.fit },
      dispose() { for (const points of [grains, kept]) { scene.remove(points); points.geometry.dispose(); points.material.dispose(); } },
    };
  },
};
