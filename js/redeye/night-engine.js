// Draws the city at night and shows it at the back of `scene`. Stretches of land
// are built as the plane comes near and kept for a while; everything else follows
// from the time alone, so any moment can be drawn directly and looks the same in
// the preview, after a seek and in an export.
import * as THREE from 'three';
import { clamp } from '../atlas-suite/suite-dsp.js';
import { mixOf, randomFrom } from '../atlas-mix/mix-grid.js';
import { smooth } from '../atlas-mix/mix-model.js';
import { ACROSS, ALONG, AVENUE, BLOCK, BLOCKS, BOX, LAMP, SIDE, STEEL, STRETCH, WIDE, buildStretch } from './city.js';
import { CELL } from './journey.js';
import * as SHADERS from './night-shaders.js';
import { BENDS, FIELD_OF_VIEW, bend } from './route.js';

const { DOMES, HALVES, PULSES, PULSE_RATE, ROW } = SHADERS;
const AHEAD = 27, KEPT = 110;             // stretches drawn, and kept in memory
const WIDEST = 2560;                      // pixels across, beyond which antialiasing does the rest
export const SHOW_TIME = 17;              // seconds the light show after a drop lasts
const SHOWS = 24, PER_TOWER = 2;          // towers that send up beams after a drop
const TURNS = [2300, 900, 2700];          // metres per radian of the bends in distant streets
const TAU = Math.PI * 2;

const ADD = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true, depthWrite: false };
const number = (value = 0) => ({ value });
const material = (vertexShader, fragmentShader, uniforms, options = {}) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms, ...options });
function floats(data, width, height) {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}
const corners = (list, index) => new THREE.InstancedBufferGeometry().setAttribute('corner', new THREE.Float32BufferAttribute(list, 2)).setIndex(index);

export function createNight({ renderer, scene }) {
  const world = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FIELD_OF_VIEW, 16 / 9, 1, 90000);
  world.matrixAutoUpdate = false;
  const pulses = new Float32Array(PULSES * 4), shapes = createShapes(), stretches = new Map();
  const shared = {
    uEye: { value: new THREE.Vector3() }, uRes: { value: new THREE.Vector2() }, uRay: { value: new THREE.Matrix4() },
    uFlip: number(1), uPixel: number(1), uLens: number(1), uCamera: number(), uSide: number(), uEnd: number(), uNow: number(), uTime: number(), uCell: number(), uCellPart: number(), uCells: number(1),
    uGlow: number(1), uReach: number(1), uSpeed: number(1), uHaze: number(21000), uDusk: number(), uDawn: number(),
    uBends: { value: new Float32Array(BENDS.length) }, uTurns: { value: new Float32Array(TURNS.length) },
    uMap: number(null), uCities: number(null), uPulse: { value: floats(pulses, PULSES, 1) }, uMirror: number(null),
    uDome: { value: Array.from({ length: DOMES }, () => new THREE.Vector4()) }, uDomeTone: { value: Array.from({ length: DOMES }, () => new THREE.Vector3()) },
  };
  let journey = null, targets = null, drawn = [], flight = null;

  // ── What is always there ──────────────────────────────────────────────────

  const fixed = (geometry, look, order) => {
    const mesh = new THREE.Mesh(geometry, look);
    mesh.frustumCulled = false; mesh.renderOrder = order;
    return mesh;
  };
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  blank.needsUpdate = true;
  const sky = fixed(shapes.screen, material(SHADERS.SCREEN_VERTEX, SHADERS.SKY_FRAGMENT, { ...shared, uHeader: number() }, { depthWrite: false }), 1);
  // Beyond the last stretch lies plain country as far as the horizon.
  const beyond = fixed(shapes.beyond, material(SHADERS.GROUND_VERTEX, SHADERS.GROUND_FRAGMENT, { ...shared, uStart: number(), uMask: number(blank), uAirport: number(), uBar: number() }, { side: THREE.DoubleSide }), 0);
  const masts = new THREE.InstancedBufferAttribute(new Float32Array(SHOWS * PER_TOWER * 4), 4).setUsage(THREE.DynamicDrawUsage);
  shapes.beam.setAttribute('mast', masts);
  const show = fixed(shapes.beam, material(SHADERS.SHOW_VERTEX, SHADERS.SHOW_FRAGMENT, { ...shared, uShow: number() }, { ...ADD, side: THREE.DoubleSide }), 6);
  world.add(sky, beyond, show);

  // ── Stretches of land ─────────────────────────────────────────────────────

  function stretchAt(index) {
    let it = stretches.get(index);
    if (it) { stretches.delete(index); stretches.set(index, it); return it; }
    const land = buildStretch(journey, index), mask = new THREE.DataTexture(land.mask, ACROSS, ALONG, THREE.RGBAFormat);
    mask.minFilter = mask.magFilter = THREE.LinearFilter; mask.needsUpdate = true;
    const own = { uStart: number(), uMask: number(mask), uAirport: number(land.airport ? 1 : 0), uBar: number(index * BLOCKS) }, objects = [], made = [];
    const add = (Kind, geometry, order, vertex, fragment, options) => {
      const object = new Kind(geometry, material(vertex, fragment, { ...shared, ...own }, options));
      object.frustumCulled = false; object.matrixAutoUpdate = false; object.renderOrder = order;
      objects.push(object);
      return object;
    };
    const ground = add(THREE.Mesh, shapes.ground, 2, SHADERS.GROUND_VERTEX, SHADERS.GROUND_FRAGMENT, { side: THREE.DoubleSide });
    if (land.boxes) {
      const geometry = new THREE.InstancedBufferGeometry(), data = new THREE.InstancedInterleavedBuffer(land.box, BOX);
      geometry.setAttribute('corner', shapes.box.getAttribute('corner')).setAttribute('normal', shapes.box.getAttribute('normal')).setIndex(shapes.box.index);
      geometry.setAttribute('spot', new THREE.InterleavedBufferAttribute(data, 4, 0)).setAttribute('body', new THREE.InterleavedBufferAttribute(data, 4, 4));
      geometry.instanceCount = land.boxes; made.push(geometry);
      add(THREE.Mesh, geometry, 0, SHADERS.BOX_VERTEX, SHADERS.BOX_FRAGMENT, { side: THREE.DoubleSide });
    }
    if (land.lamps) {
      const geometry = new THREE.BufferGeometry(), data = new THREE.InterleavedBuffer(land.lamp, LAMP);
      geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0)).setAttribute('lamp', new THREE.InterleavedBufferAttribute(data, 4, 3)); made.push(geometry);
      add(THREE.Points, geometry, 5, SHADERS.LAMP_VERTEX, SHADERS.LAMP_FRAGMENT, ADD);
    }
    add(THREE.Points, shapes.cars, 5, SHADERS.CAR_VERTEX, SHADERS.LAMP_FRAGMENT, ADD);
    const beams = add(THREE.Mesh, shapes.headlights, 4, SHADERS.BEAM_VERTEX, SHADERS.BEAM_FRAGMENT, { ...ADD, side: THREE.DoubleSide });
    it = {
      start: land.start, wettest: land.wettest, boxes: land.boxes, lamps: land.lamps, own, objects, ground, beams, towers: tallest(land.box),
      dispose() { for (const object of objects) object.material.dispose(); for (const geometry of made) geometry.dispose(); mask.dispose(); },
    };
    stretches.set(index, it);
    if (stretches.size > KEPT) { const [oldest, old] = stretches.entries().next().value; stretches.delete(oldest); old.dispose(); }
    return it;
  }

  /** The tallest towers of a stretch: place, side, height, seed. */
  function tallest(box) {
    const found = [];
    for (let i = 0; i < box.length; i += BOX) {
      const top = box[i + 4] + box[i + 5];
      if (box[i + 5] > 6 && top > 120 && box[i + 7] < STEEL) found.push([box[i], box[i + 1], top, box[i + 6]]);
    }
    return found.sort((a, b) => b[2] - a[2]).slice(0, 9);
  }

  function leave() {
    for (const { objects } of drawn) world.remove(...objects);
    drawn = [];
    for (const it of stretches.values()) it.dispose();
    stretches.clear();
    shared.uMap.value?.dispose(); shared.uCities.value?.dispose();
    shared.uMap.value = shared.uCities.value = null; journey = null;
  }
  function travel(next) {
    leave();
    journey = next;
    const { land, cells, cities } = journey, map = new Float32Array(ROW * Math.ceil(cells / ROW) * 4);
    for (let i = 0; i < cells; i++) { map[i * 4] = land.loud[i]; map[i * 4 + 1] = land.water[i]; map[i * 4 + 2] = land.town[i]; map[i * 4 + 3] = land.city[i]; }
    shared.uMap.value = floats(map, ROW, map.length / ROW / 4); shared.uCells.value = cells; shared.uEnd.value = journey.end;
    shared.uCities.value = floats(new Float32Array(cities.length * 4), cities.length, 1);
  }

  // ── One moment ────────────────────────────────────────────────────────────

  /** The levels of the last eight seconds. Each band is measured against its own
   * range there, so a kick stands out of a loud mix too. */
  function listen(level, time) {
    for (let band = 0; band < 3; band++) {
      const list = [];
      for (let i = 0; i < PULSES; i++) {
        const at = time - i / PULSE_RATE, value = at < 0 ? 0 : .5 * level(band, at) + .25 * (level(band, at - .02) + level(band, at + .02));
        pulses[i * 4 + band] = value;
        if (i % 2 === 0) list.push(value);
      }
      list.sort((a, b) => a - b);
      const low = list[12] * .96, high = list[122], loud = smooth(high / .5);
      // Light rises at once and dies away. The rooms follow the melody slowly.
      const fall = Math.exp(-1 / PULSE_RATE / (band ? .10 : .20)), ease = 1 - Math.exp(-1 / PULSE_RATE / .55);
      let before = 0;
      for (let i = PULSES - 1; i >= 0; i--) {
        const value = loud * clamp((pulses[i * 4 + band] - low) / Math.max(.12, high - low)) ** (band ? 1 : 1.25);
        before = i === PULSES - 1 ? value : band === 1 ? before + (value - before) * ease : Math.max(value, before * fall);
        pulses[i * 4 + band] = before;
      }
    }
    shared.uPulse.value.needsUpdate = true;
  }

  const toneAt = value => value < .5 ? [0, 1, 2].map(i => mixOf([1, .47, .14][i], [1, .66, .33][i], value * 2)) : [0, 1, 2].map(i => mixOf([1, .66, .33][i], [.74, .88, 1][i], value * 2 - 1));
  /** What each city looks like in the colours chosen, and the light that hangs over
   * the ones ahead. */
  function light(rgb) {
    const { cities, end } = journey, list = shared.uCities.value.image.data;
    let dome = 0;
    for (const { index, shares, from, to, loud } of cities) {
      const color = [0, 1, 2].map(i => shares[0] * rgb.low[i] + shares[1] * rgb.mid[i] + shares[2] * rgb.high[i]), most = Math.max(.01, ...color);
      const tone = clamp(.46 * shares[0] + .04 * shares[1] + .90 * shares[2]), vivid = color.map(value => (value / most) ** 1.6);
      list.set([...vivid, tone], index * 4);
      const begins = from - flight.camera, ends = to - flight.camera, near = Math.max(begins + 2600, 2600);
      if (ends < 2500 || near > 62000 || dome === DOMES) continue;
      const middle = clamp((begins + ends) / 2, 6000, 60000), inside = begins < 0;
      const strength = .030 * (.35 + .9 * loud) * Math.exp(-near / 26000) * (inside ? smooth(ends / 9000) : 1);
      shared.uDome.value[dome].set(Math.atan2(bend(flight.camera + middle, end) - flight.x, middle), inside ? .95 : clamp(4200 / near, .10, .8), strength, inside ? 15 : mixOf(15, 34, clamp(near / 40000)));
      shared.uDomeTone.value[dome++].fromArray(toneAt(tone).map((value, i) => value * mixOf(1, color[i] * 1.3, .3)));
    }
    for (; dome < DOMES; dome++) shared.uDome.value[dome].set(0, 1, 0, 1);
    shared.uCities.value.needsUpdate = true;
  }

  /** For eight bars after a drop the tallest towers put on a show. */
  function lightShow(strength) {
    show.visible = strength > .004;
    if (!show.visible) return;
    const near = drawn.flatMap(({ start, towers }) => start - flight.camera < 9000 ? towers.map(([place, ...rest]) => [place + start - flight.camera, ...rest]) : []).sort((a, b) => b[2] - a[2]).slice(0, SHOWS);
    near.forEach(([place, side, height, seed], i) => { for (let j = 0; j < PER_TOWER; j++) masts.setXYZW(i * PER_TOWER + j, place, side, height, (seed * 7.7 + j * .37) % 1); });
    masts.needsUpdate = true; shapes.beam.instanceCount = near.length * PER_TOWER;
    show.material.uniforms.uShow.value = strength;
  }

  // ── Passes over the whole picture ─────────────────────────────────────────

  const passes = new THREE.Scene(), pass = fixed(shapes.screen, null, 0), flat = { depthTest: false, depthWrite: false, blending: THREE.NoBlending };
  passes.add(pass);
  const cloudDrift = new THREE.Vector2(), step = () => ({ value: new THREE.Vector2() }), haze = createNoise();
  const cloud = material(SHADERS.SCREEN_VERTEX, SHADERS.CLOUD_FRAGMENT, { ...shared, uNoise: number(haze), uDrift: number(cloudDrift), uBase: number(330), uThick: number(150), uClear: number(1) }, flat);
  const soften = material(SHADERS.SCREEN_VERTEX, SHADERS.CLOUD_BLUR, { uImage: number(null), uStep: step() }, flat);
  const over = material(SHADERS.SCREEN_VERTEX, SHADERS.CLOUD_OVER, { uImage: number(null), uCloud: number(null) }, flat);
  const smaller = material(SHADERS.SCREEN_VERTEX, SHADERS.HALF, { uImage: number(null), uStep: step(), uFirst: number() }, flat);
  const lens = material(SHADERS.SCREEN_VERTEX, SHADERS.LENS, { uImage: number(null), uHalves: { value: Array(HALVES).fill(null) }, uBloom: number(), uSeed: number(), uHead: number(1), uFoot: { value: new THREE.Vector2(.785, 0) } }, flat);
  const shown = fixed(shapes.screen, lens, -100);
  scene.add(shown);
  function run(look, to) { pass.material = look; renderer.setRenderTarget(to); renderer.render(passes, camera); }

  function resize(width, height) {
    if (targets?.width === width && targets.height === height) return;
    dropTargets();
    const make = (part, options) => new THREE.WebGLRenderTarget(Math.max(2, Math.floor(width / part)), Math.max(2, Math.floor(height / part)), { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, ...options });
    targets = {
      width, height, land: make(1, { depthBuffer: true, samples: 4 }), mirror: make(2, { depthBuffer: true, samples: 2 }), cloud: make(2), soft: make(2), picture: make(1),
      halves: Array.from({ length: HALVES }, (_, i) => make(2 ** (i + 1))),
    };
  }
  function dropTargets() {
    if (targets) for (const target of [targets.land, targets.mirror, targets.cloud, targets.soft, targets.picture, ...targets.halves]) target.dispose();
    targets = null;
  }

  /** The city upside down, for the water. Only what stands or shines is mirrored. */
  function mirror() {
    const hidden = [beyond, ...drawn.flatMap(({ ground, beams }) => [ground, beams])];
    for (const object of hidden) object.visible = false;
    shared.uFlip.value = -1; shared.uPixel.value /= 2; shared.uLens.value /= 2; shared.uMirror.value = null;
    renderer.setRenderTarget(targets.mirror); renderer.clear(true, true, false); renderer.render(world, camera);
    for (const object of hidden) object.visible = true;
    shared.uFlip.value = 1; shared.uPixel.value *= 2; shared.uLens.value *= 2;
  }

  /** Draws the view from `at` (see flightAt in route.js) at a time of the `route`.
   * `level(band, time)` is the sound, `glow` the light it sends out, `lamps` the
   * glow around every light and `beams` the strength of the light show. `head` and
   * `foot` are described at LENS. */
  function draw({ route, at, time, level, rgb, glow, lamps, beams, head, foot }) {
    const canvas = renderer.domElement, width = Math.min(WIDEST, canvas.width);
    resize(width, Math.max(2, Math.round(width * canvas.height / canvas.width)));
    if (journey !== route) travel(route);
    flight = at;
    const set = (name, value) => { shared[name].value = value; }, share = time / journey.duration, cell = Math.floor(at.camera / CELL);
    set('uCamera', at.camera); set('uSide', at.x); set('uNow', at.now); set('uTime', time); set('uCell', cell); set('uCellPart', at.camera / CELL - cell);
    // Most of what a kick lights up goes with the square of its level.
    set('uGlow', Math.sqrt(glow.level)); set('uReach', glow.reach); set('uSpeed', glow.speed);
    set('uDusk', 1 - smooth(share / .10)); set('uDawn', smooth((share - .90) / .10) ** 1.3);
    set('uPixel', targets.height / 1080); set('uLens', targets.height / 2 / Math.tan(FIELD_OF_VIEW * Math.PI / 360));
    shared.uRes.value.set(targets.width, targets.height);
    BENDS.forEach(([, long, phase], i) => { shared.uBends.value[i] = (at.camera / long) % TAU + phase; });
    TURNS.forEach((long, i) => { shared.uTurns.value[i] = (at.camera / long) % TAU + i * 1.7; });
    listen(level, time); light(rgb);

    camera.near = clamp(at.altitude * .25, .6, 60);
    camera.position.set(0, at.altitude, 0); camera.rotation.set(-at.down, -at.yaw, -at.roll, 'YXZ');
    camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    shared.uEye.value.copy(camera.position);
    shared.uRay.value.extractRotation(camera.matrixWorldInverse).premultiply(camera.projectionMatrix).invert();

    // The land in view.
    for (const { objects } of drawn) world.remove(...objects);
    const first = Math.floor((at.camera - 200) / STRETCH);
    drawn = Array.from({ length: AHEAD + 1 }, (_, i) => stretchAt(first + i));
    let wet = 0;
    for (const it of drawn) {
      const ahead = it.own.uStart.value = it.start - at.camera;
      if (ahead < 16000) wet = Math.max(wet, it.wettest);
      for (const object of it.objects) if (object !== it.beams || ahead < 5200) world.add(object);
    }
    beyond.material.uniforms.uStart.value = (first + AHEAD + 1) * STRETCH - at.camera;
    const drop = journey.drops.findLast(it => it.time <= time), since = drop ? time - drop.time : Infinity;
    lightShow(since < SHOW_TIME ? beams * smooth(since / .12) * (1 - smooth((since - 9) / (SHOW_TIME - 9))) : 0);

    sky.material.uniforms.uHeader.value = head < 1 ? 1 : 0;
    renderer.setClearColor(0x000000, 1);
    if (wet > .35) mirror();
    shared.uMirror.value = targets.mirror.texture;
    renderer.setRenderTarget(targets.land); renderer.clear(true, true, false); renderer.render(world, camera);

    // Low cloud under the plane, or a high layer above it when it flies low.
    const above = at.altitude > 405;
    cloud.uniforms.uBase.value = above ? 330 : 900; cloud.uniforms.uClear.value = above ? smooth((at.altitude - 470) / 170) : smooth((400 - at.altitude) / 150);
    cloudDrift.set(at.x / 9000 % 1, at.camera / 9000 % 1);
    run(cloud, targets.cloud);
    soften.uniforms.uImage.value = targets.cloud.texture; soften.uniforms.uStep.value.set(.64 / targets.cloud.width, .64 / targets.cloud.height);
    run(soften, targets.soft);
    over.uniforms.uImage.value = targets.land.texture; over.uniforms.uCloud.value = targets.soft.texture;
    run(over, targets.picture);
    let from = targets.picture;
    targets.halves.forEach((half, i) => {
      smaller.uniforms.uImage.value = from.texture; smaller.uniforms.uStep.value.set(1 / from.width, 1 / from.height); smaller.uniforms.uFirst.value = i ? 0 : 1;
      run(smaller, half);
      from = half;
    });
    renderer.setRenderTarget(null);
    const u = lens.uniforms;
    u.uImage.value = targets.picture.texture; u.uHalves.value = targets.halves.map(half => half.texture);
    u.uBloom.value = .70 * lamps; u.uSeed.value = Math.round(time * 60) % 61; u.uHead.value = head; u.uFoot.value.set(...foot);
  }

  const point = new THREE.Vector3();
  /** Where a place on the route is seen in the 1920 × 1080 frame, and how far ahead
   * of the camera it is. */
  function project(place, height = 0) {
    point.set(bend(place, journey.end) - flight.x, height, flight.camera - place).applyMatrix4(camera.matrixWorldInverse);
    const ahead = -point.z;
    point.applyMatrix4(camera.projectionMatrix);
    return { x: (point.x + 1) * 960, y: (1 - point.y) * 540, ahead };
  }

  /** How high up the horizon is seen at `x` in the 1920 × 1080 frame. It leans when
   * the plane turns. */
  function horizonAt(x) {
    const [a, b] = [-.3, .3].map(aside => {
      point.set(aside, 0, -1).transformDirection(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      return [(point.x + 1) * 960, (1 - point.y) * 540];
    });
    return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
  }

  return {
    draw, project, horizonAt,
    getInfo: () => ({ width: targets?.width || 0, height: targets?.height || 0, stretches: stretches.size, boxes: drawn.reduce((sum, it) => sum + it.boxes, 0), lamps: drawn.reduce((sum, it) => sum + it.lamps, 0) }),
    dispose() {
      leave(); dropTargets(); scene.remove(shown);
      for (const it of [sky.material, beyond.material, show.material, cloud, soften, over, smaller, lens, haze, blank, shared.uPulse.value, ...Object.values(shapes)]) it.dispose();
    },
  };
}

/** Shapes that every stretch uses. */
function createShapes() {
  const screen = new THREE.BufferGeometry().setAttribute('corner', new THREE.Float32BufferAttribute([-1, -1, 3, -1, -1, 3], 2)).setIndex([0, 1, 2]);

  // A box without its underside.
  const cube = new THREE.BoxGeometry(1, 1, 1), kept = [];
  for (let i = 0; i < cube.index.count; i += 3) if (cube.attributes.normal.getY(cube.index.getX(i)) > -.5) kept.push(cube.index.getX(i), cube.index.getX(i + 1), cube.index.getX(i + 2));
  const box = new THREE.BufferGeometry().setAttribute('corner', cube.attributes.position).setAttribute('normal', cube.attributes.normal).setIndex(kept);

  /** A sheet of ground with a point wherever these places and sides meet. */
  const sheet = (places, sides) => {
    const points = places.flatMap(place => sides.flatMap(side => [place, side])), index = [], n = sides.length;
    for (let i = 0; i < places.length - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j, b = a + n; index.push(a, a + 1, b, b, a + 1, b + 1); }
    return new THREE.BufferGeometry().setAttribute('place', new THREE.Float32BufferAttribute(points, 2)).setIndex(index);
  };
  const outside = [7600, 11000, 17000, 26000, 42000], sides = Array.from({ length: SIDE + 1 }, (_, i) => (i * 2 - SIDE) * AVENUE);
  const ground = sheet(Array.from({ length: BLOCKS + 1 }, (_, i) => i * BLOCK), [...outside.map(side => -side).reverse(), ...sides, ...outside]);
  const beyond = sheet([0, 6000, 16000, 34000, 60000], [-70000, -30000, -9000, 9000, 30000, 70000]);

  // Traffic: four lanes each way on the motorway, two on every main street.
  const cars = [], looks = [], random = randomFrom(5);
  const car = (place, lane, across, speed) => { cars.push(place, lane, across, speed); looks.push(random(), random()); };
  for (let i = 0; i < 300; i++) { const lane = Math.floor(random() * 4), hand = i % 2 ? 1 : -1; car(random() * STRETCH, hand * (5 + lane * 4), 0, hand * (33 - lane * 3.2 + random() * 3)); }
  const street = hand => hand * (2.4 + (random() < .5 ? 3.4 : 0));
  for (let j = -SIDE; j <= SIDE; j += 4) if (j) for (let i = 0; i < 40; i++) { const hand = i % 2 ? 1 : -1; car(random() * STRETCH, j * AVENUE + street(hand), 0, hand * (11 + random() * 5)); }
  for (const place of [0, STRETCH / 2]) for (let i = 0; i < 400; i++) { const hand = i % 2 ? 1 : -1; car(random() * 2 * WIDE, place + street(hand), 1, hand * (11 + random() * 5)); }
  const points = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(looks.length / 2 * 3, 3));
  points.setAttribute('car', new THREE.Float32BufferAttribute(cars, 4)).setAttribute('look', new THREE.Float32BufferAttribute(looks, 2));
  const headlights = corners([-.5, -.5, .5, -.5, .5, .5, -.5, .5], [0, 1, 2, 0, 2, 3]);
  headlights.setAttribute('car', new THREE.InstancedBufferAttribute(new Float32Array(cars), 4)).setAttribute('look', new THREE.InstancedBufferAttribute(new Float32Array(looks), 2));
  headlights.instanceCount = looks.length / 2;
  const beam = corners([-1, 0, 1, 0, 1, 1, -1, 1], [0, 1, 2, 0, 2, 3]);
  return { screen, box, ground, beyond, cars: points, headlights, beam };
}

/** Repeating noise that the clouds are made of, in ever finer layers. */
function createNoise(size = 256) {
  const sum = new Float32Array(size * size), random = randomFrom(7);
  for (const [cells, weight] of [[8, .5], [16, .27], [32, .15], [64, .07]]) {
    const grid = Array.from({ length: cells * cells }, random), at = (i, j) => grid[(j % cells) * cells + i % cells];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), a = smooth(u - i), b = smooth(v - j);
      sum[y * size + x] += weight * mixOf(mixOf(at(i, j), at(i + 1, j), a), mixOf(at(i, j + 1), at(i + 1, j + 1), a), b);
    }
  }
  const data = new Uint8Array(size * size * 4);
  sum.forEach((value, i) => { data[i * 4] = value * 255; });
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  Object.assign(texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, needsUpdate: true });
  return texture;
}
