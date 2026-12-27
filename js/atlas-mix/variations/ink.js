// Ink Atlas — marbling on water, drawn as one unbroken line. The pen circles where the
// ink is poured. More comes with every kick and pushes all the turns before it
// outwards, and with the next track the pen moves on to a place of its own.
import * as THREE from 'three';
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { WAVES, carried, lookOf, penAt, planDrops, pouredAt, stirred, zoomAt } from '../ink-model.js';
import { createInk } from '../gpu-lines.js';
import { paintPen } from '../mix-frame.js';
import { BAR, gridOf, mixOf, oncePerMix, spanLabel } from '../mix-grid.js';
import { levelAt, smooth, startedAt } from '../mix-model.js';

const TAU = Math.PI * 2, CX = 960, CY = 544;
// Points per beat, the fewest and most per drop to begin with, how far apart they may
// get, how often the line is poured to find out, and how many drops apart it is looked at.
const PER_BEAT = 8, PER_DROP = [200, 280], APART = 12, PASSES = 3, LOOK = 24;
const WIDE = 1024;                        // points in a row of the textures that hold their positions
// The bass moves the newest part of the line: how far, about which level, and for how
// many beats until it has come to rest, one turn if possible. TRAIL: the most points.
const LIVE = 34, REST = .55, TAIL = [16, 32], TRAIL = 2048;
const ROOM = 46;                          // radius from which on a turn has room for all of that

// What one drop does to a point, the same as `pushed` in ink-model.js. The drop
// being poured is `uPour` of the way there, and was `z` when the point was drawn.
const POUR = `
  uniform vec2 uCentre;
  uniform float uArea, uPour, uAmp[${WAVES}];
  uniform vec4 uWave[${WAVES}];
  vec2 pour(vec3 p) {
    vec2 d = p.xy - uCentre, q = uCentre + d * sqrt(1. + uArea * max(0., uPour - p.z) / 3.14159265 / max(dot(d, d), 1e-8)), v = vec2(0.);
    for (int i = 0; i < ${WAVES}; i++) v += uAmp[i] * cos(dot(uWave[i].xy, q) + uWave[i].z) * vec2(uWave[i].y, -uWave[i].x);
    return q + uPour * v;
  }
`;
const AFLOAT = `
  uniform sampler2D uStart, uAfloat;
  uniform int uMoved;
  vec3 afloat(int index) {
    ivec2 at = ivec2(index % ${WIDE}, index / ${WIDE});
    return index < uMoved ? vec3(texelFetch(uAfloat, at, 0).xy, 0.) : texelFetch(uStart, at, 0).xyz;
  }
`;
const pouring = (drop, share) => ({ uCentre: drop.centre, uArea: drop.area, uPour: share, uWave: drop.wave, uAmp: drop.amp });
// The light the bass sends out from the middle of the pour.
const SHINE = `
  uniform vec2 uLight;
  uniform float uSpeed, uReach;
  void shine(vec2 at, float share, inout vec4 c, inout float w) {
    float far = length(at - uLight), wave = pulse(far / uSpeed) * exp(-far / uReach) * share;
    c.rgb = mix(c.rgb, vec3(1.), sat(.35 * wave));
    c.a = min(1., c.a * (1. + 1.5 * wave));
    w *= 1. + .9 * wave;
  }
`;

/** The points of the line, moved drop by drop on the graphics card. `points` holds
 * four numbers for each: x and y where it was drawn, how much of its drop was
 * poured then, and one that isn't used here. */
function createWater(renderer, points) {
  const rows = Math.max(1, Math.ceil(points.length / 4 / WIDE)), data = new Float32Array(WIDE * rows * 4);
  data.set(points);
  const start = new THREE.DataTexture(data, WIDE, rows, THREE.RGBAFormat, THREE.FloatType);
  start.needsUpdate = true;
  const target = () => new THREE.WebGLRenderTarget(WIDE, rows, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  let front = target(), back = target(), moved = 0;
  const uniforms = Object.fromEntries(['uCentre', 'uArea', 'uPour', 'uWave', 'uAmp', 'uStart', 'uAfloat', 'uMoved', 'uShare'].map(name => [name, { value: null }]));
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    vertexShader: 'uniform float uShare; void main() { gl_Position = vec4(position.x, (position.y + 1.) * uShare - 1., 0., 1.); }',
    fragmentShader: `out vec4 moved; ${POUR} ${AFLOAT}
      void main() { moved = vec4(pour(afloat(int(gl_FragCoord.y) * ${WIDE} + int(gl_FragCoord.x))), 0., 1.); }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), scene = new THREE.Scene(), camera = new THREE.Camera();
  quad.frustumCulled = false;
  scene.add(quad);
  const used = upTo => Math.max(1, Math.ceil(upTo / WIDE));
  return {
    /** Pours a whole drop among the first `upTo` points, its own included. */
    pour(drop, upTo) {
      for (const [name, value] of Object.entries({ ...pouring(drop, 1), uStart: start, uAfloat: front.texture, uMoved: moved, uShare: used(upTo) / rows })) uniforms[name].value = value;
      renderer.setRenderTarget(back);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      [front, back] = [back, front];
      moved = upTo;
    },
    /** Still water: every point back where it was drawn. */
    reset() { moved = 0; },
    /** Where the first `upTo` points are now: x, y and two unused numbers each. */
    read(upTo) {
      const out = new Float32Array(WIDE * used(upTo) * 4);
      renderer.readRenderTargetPixels(front, 0, 0, WIDE, used(upTo), out);
      return out;
    },
    values: () => ({ uStart: start, uAfloat: front.texture, uMoved: moved }),
    dispose() { start.dispose(); front.dispose(); back.dispose(); material.dispose(); quad.geometry.dispose(); },
  };
}

/** The line of the whole mix. To find out where it gets stretched, all of it is
 * poured with few points first, and again with more points there. In the end no two
 * neighbours are ever far apart, so the line stays whole and its curves smooth. */
function makeLine(A, mix, renderer) {
  const grid = gridOf(A, mix), plan = planDrops(grid), { drops } = plan;
  // The beats at which each drop has points. The end of one drop is the start of the next.
  let ink, beats = drops.map(({ from, to }, i) => {
    const count = Math.round(clamp((to - from) * PER_BEAT, ...PER_DROP)), skip = i ? 1 : 0;
    return Array.from({ length: count + 1 - skip }, (_, k) => mixOf(from, to, (k + skip) / count));
  });
  for (let pass = 0; ; pass++) {
    const points = createInk(beats.reduce((sum, list) => sum + list.length, 0));
    drops.forEach((drop, i) => {
      const { shares } = grid.parts[drop.part];
      for (const beat of beats[i]) {
        const { x, y, share } = penAt(plan, drop, beat), { white, alpha, width } = lookOf(plan, drop, beat);
        points.add(x, y, share, grid.timeOf(beat), shares.map(part => part * (1 - white)), alpha, width);
      }
      drop.points = points.count;           // how many there are up to the end of this drop
    });
    ink = points.finish();
    if (pass === PASSES) break;

    const apart = new Float32Array(ink.count), water = createWater(renderer, ink.floats);
    drops.forEach((drop, i) => {
      water.pour(drop, drop.points);
      // Look every few drops, and whenever a new place has opened.
      if (!drop.first && i % LOOK !== LOOK - 1 && i < drops.length - 1) return;
      const at = water.read(drop.points);
      for (let k = 1; k < drop.points; k++) { const dx = at[k * 4] - at[k * 4 - 4], dy = at[k * 4 + 1] - at[k * 4 - 3], far = dx * dx + dy * dy; if (far > apart[k]) apart[k] = far; }
    });
    water.dispose();
    let k = 0, before = 0;
    beats = beats.map(list => list.flatMap(beat => {
      const pieces = Math.max(1, Math.ceil(Math.sqrt(apart[k++]) / APART)), from = before;
      before = beat;
      return pieces > 1 ? Array.from({ length: pieces }, (_, piece) => mixOf(from, beat, (piece + 1) / pieces)) : beat;
    }));
    if (beats.reduce((sum, list) => sum + list.length, 0) === ink.count) break;
  }
  // The slowest tempo decides how finely the bass is followed.
  const tail = clamp(plan.bars * BAR, ...TAIL), slowest = Math.max(...mix.pages.map(page => page.beat));
  return { plan, ink, tail, stride: 2 * Math.ceil(tail * slowest * A.levelRate / 2 / (TRAIL - 4)) };
}

export default {
  id: 'ink', name: 'Ink Atlas', names: 'row', patch: .9, shade: { top: 120, bottom: 120, strength: .9 },
  create({ renderer, lines }) {
    // The line as it has come to rest, and its newest part that the bass still moves.
    const settled = lines.strokes({
      defines: { LONGEST: '40.' },
      declare: `${POUR} ${AFLOAT} ${SHINE} uniform vec2 uEye; uniform float uZoom;`,
      locate: 'vec4 locate(vec4 p, int index) { return vec4(afloat(index), p.w); }',
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        vec2 at = vec2(${CX}., ${CY}.) + (pour(p.xyz) - uEye) * uZoom;
        shine(at, 1., c, w);
        return at;
      }`,
      values: { ...pouring({ centre: [0, 0], area: 0, wave: new Float32Array(WAVES * 4), amp: new Float32Array(WAVES) }, 0), uStart: null, uAfloat: null, uMoved: 0, uEye: [0, 0], uZoom: 1, uNow: 0, uLight: [0, 0], uSpeed: 1, uReach: 1 },
    });
    const moving = lines.strokes({
      declare: SHINE,
      place: 'vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) { shine(p.xy, p.z, c, w); return p.xy; }',
      values: { uLight: [0, 0], uSpeed: 1, uReach: 1 },
    });
    const tail = lines.sketch(TRAIL);
    let line = null, picture = null, water = null, poured = 0;

    function clear() { picture?.dispose(); water?.dispose(); line = picture = water = null; }
    function show(next) {
      if (next === line) return;
      clear();
      line = next; picture = lines.load(line.ink); water = createWater(renderer, line.ink.floats); poured = 0;
    }

    function update({ A, time, mix, glow }) {
      if (!A) { settled.hide(); moving.hide(); return { idle: true }; }
      show(oncePerMix(A, mix, 'ink', () => makeLine(A, mix, renderer)));
      const { plan, stride } = line, { grid, drops } = plan, beat = grid.beatAt(time), index = startedAt(drops, time), drop = drops[index], share = pouredAt(grid, drop, beat);
      if (poured > index) { water.reset(); poured = 0; }
      for (; poured < index; poured++) water.pour(drops[poured], drops[poured].points);
      const zoom = zoomAt(Math.sqrt((drop.before + drop.area * share) / Math.PI)), from = index ? drops[index - 1].eye : [0, 0];
      const pan = smooth((time - drop.start) / Math.max(1e-6, drop.end - drop.start)), eye = [0, 1].map(k => mixOf(from[k], drop.eye[k], pan));
      const onScreen = ([x, y]) => [CX + (x - eye[0]) * zoom, CY + (y - eye[1]) * zoom];

      // The newest part, backwards from the pen.
      const level = levelAt(A, 0, time), end = Math.max(0, beat - line.tail);
      let own = index, pen = null;
      const draw = (at, height) => {
        while (own && at < drops[own].from) own--;
        const { x, y, share: since, radius, out, way } = penAt(plan, drops[own], at), look = lookOf(plan, drops[own], at), age = (beat - at) / line.tail, fresh = (1 - age) ** 2;
        const lift = (height - REST) * LIVE / zoom * (1 - age) ** 2 * Math.min(1, radius * zoom / ROOM) * (1 - way);
        const place = onScreen(carried(drops, own, index, x + out[0] * lift, y + out[1] * lift, since, share));
        const shares = grid.parts[drops[own].part].shares.map((part, band) => mixOf(part * (1 - look.white), band ? 0 : 1, fresh));
        tail.add(...place, 1 - fresh, -1, shares, mixOf(look.alpha, 1, fresh), mixOf(look.width, 2.4, fresh));
        pen ??= { place, way };
      };
      tail.clear();
      draw(beat, level);
      for (let i = Math.floor(time * A.levelRate / stride) * stride; i >= 0; i -= stride) {
        const at = grid.beatAt(i / A.levelRate);
        if (at <= end) break;
        let peak = 0;
        for (let k = i; k < i + stride; k++) peak = Math.max(peak, A.levels[k * 3] || 0);
        draw(at, peak / 255);
      }
      draw(end, levelAt(A, 0, grid.timeOf(end)));
      tail.send();

      // On the way to the next track's place, the light comes along.
      const middle = stirred(drop, ...drop.centre, share), light = { uLight: onScreen(pen.way ? [0, 1].map(k => mixOf(middle[k], drop.run.flight.centre[k], pen.way)) : middle), uSpeed: 760 * glow.speed, uReach: 620 * glow.reach };
      moving.set(light);
      moving.show(tail);
      settled.set({ ...pouring(drop, share), ...water.values(), ...light, uEye: eye, uZoom: zoom, uNow: grid.timeOf(end) });
      if (end > 0) settled.show(picture, 0, drops[own].points); else settled.hide();
      return { drop, index, share, zoom, level, x: pen.place[0], y: pen.place[1] };
    }

    function paint(p, s, { palette, glow }) {
      if (s.idle) {
        // Until there is audio: one line of a few turns, closer together further out.
        const xs = [], ys = [];
        for (let i = 0; i <= 900; i++) { const t = i / 900, a = -Math.PI / 2 - t * 5 * TAU, r = Math.sqrt(mixOf(70 ** 2, 370 ** 2, t)); xs.push(CX + r * Math.cos(a)); ys.push(CY + r * Math.sin(a)); }
        p.polyline(xs, ys, 0, xs.length, 1, palette.rgb.guides, .2);
        return;
      }
      paintPen(p, s.x, s.y, glow, palette.rgb.low, s.level);
    }

    return {
      update, paint, dispose() { clear(); tail.dispose(); },
      meta: s => `TURN ${s.index + 1} OF ${line.plan.drops.length}  ·  ONE TURN = ${spanLabel(line.plan.grid, line.plan.bars)}`,
      info: s => s.idle ? { idle: true } : { drop: s.index, drops: line.plan.drops.length, barsPerDrop: line.plan.bars, points: line.ink.count, share: s.share, zoom: s.zoom, x: s.x, y: s.y },
    };
  },
};
