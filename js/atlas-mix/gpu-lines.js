// Lines by the hundred thousand, for pictures that show a whole mix at once. Their
// geometry is built once. Every point knows the moment it was written and the
// shader hides whatever still lies ahead, so any moment can be drawn directly.
import * as THREE from 'three';

const FLOATS = 4;                         // x, y, z, moment written
const BYTES = 8;                          // shares of low, mid and high, opacity; width, pen down, u, v
const WIDEST = 12;                        // the line width a width byte of 255 stands for
const PAST = 128, PAST_RATE = 40;         // how much of the bass's recent level the shaders see
const CORNERS = new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]);

const byte = value => value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);

/** Collects the points of polylines, growing as needed. */
export function createInk(capacity = 1 << 14) {
  let floats = new Float32Array(capacity * FLOATS), bytes = new Uint8Array(capacity * BYTES), count = 0;
  return {
    get count() { return count; },
    /** What x, y, z, u and v mean is up to the picture's `place`. `shares` says how
     * much of the low, mid and high colours the point takes; what is left up to
     * one is the label colour. `pen` false ends the line at this point. */
    add(x, y, z, moment, shares, alpha, width, pen = true, u = 0, v = 0) {
      if (count === capacity) {
        const f = floats, b = bytes;
        capacity *= 2;
        floats = new Float32Array(capacity * FLOATS); floats.set(f);
        bytes = new Uint8Array(capacity * BYTES); bytes.set(b);
      }
      const f = count * FLOATS, b = count * BYTES;
      floats[f] = x; floats[f + 1] = y; floats[f + 2] = z; floats[f + 3] = moment;
      bytes[b] = byte(shares[0]); bytes[b + 1] = byte(shares[1]); bytes[b + 2] = byte(shares[2]); bytes[b + 3] = byte(alpha);
      bytes[b + 4] = byte(width / WIDEST); bytes[b + 5] = pen ? 255 : 0; bytes[b + 6] = byte(u); bytes[b + 7] = byte(v);
      return count++;
    },
    finish: () => ({ floats: floats.slice(0, count * FLOATS), bytes: bytes.slice(0, count * BYTES), count }),
    /** The memory itself, with room for all of `capacity`. */
    whole: () => ({ floats, bytes, count: capacity }),
    clear() { count = 0; },
  };
}

/** `count` lines of `points` points each that are there from the start, for a `place`
 * that puts them somewhere: x runs from 0 to 1 along a line, z is its number. */
export function threads(count, points) {
  const ink = createInk(count * points);
  for (let line = 0; line < count; line++) for (let i = 0; i < points; i++) ink.add(i / (points - 1), 0, line, -1, [0, 0, 0], 1, 0, i < points - 1);
  return ink.finish();
}

const COMMON = `
  uniform vec2 uRes;
  uniform float uScale, uNow, uPulse, uPast[${PAST}];
  uniform vec3 uLow, uMid, uHigh, uText;
  const float TAU = 6.2831853;
  float sat(float v) { return clamp(v, 0., 1.); }
  // Light the bass sent out, as it arrives so many seconds later.
  float pulse(float delay) {
    float at = delay * ${PAST_RATE}.;
    if (uPulse <= 0. || at >= ${PAST - 2}.) return 0.;
    int i = int(at);
    float level = mix(uPast[i], uPast[i + 1], fract(at));
    return level * level * uPulse * (1. - smoothstep(${PAST * .7}, ${PAST - 2}., at));
  }
  // Shares of the palette to a colour. DEEP above 1 adds saturation.
  vec4 tint(vec4 c) {
    vec3 ink = c.r * uLow + c.g * uMid + c.b * uHigh;
    float grey = (ink.r + ink.g + ink.b) / 3.;
    return vec4(max(vec3(0.), grey + (ink - grey) * DEEP) + max(0., 1. - c.r - c.g - c.b) * uText, c.a);
  }
  vec4 onScreen(vec2 p) { return vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.); }
`;

const strokeVertex = ({ declare, place, locate }) => `
  in vec4 p0, c0, e0, p1, c1, e1;
  out vec4 vColor;
  out vec2 vPoint;
  out float vLength, vHalf;
  ${COMMON}
  ${declare}
  ${locate || 'vec4 locate(vec4 p, int index) { return p; }'}
  ${place}
  void main() {
    gl_Position = vec4(2., 2., 2., 1.);
    if (e0.y < .5 || p0.w > uNow) return;
    // The newest segment reaches only as far as the pen has come.
    float t = p1.w > uNow ? (uNow - p0.w) / max(p1.w - p0.w, 1e-6) : 1.;
    vec4 q0 = locate(p0, gl_InstanceID), q1 = locate(p1, gl_InstanceID + 1);
    vec4 ca = tint(c0), cb = tint(mix(c0, c1, t));
    float wa = e0.x * ${WIDEST}., wb = mix(e0.x, e1.x, t) * ${WIDEST}.;
    vec2 a = place(q0, e0, ca, wa) * uScale, b = place(mix(q0, q1, t), mix(e0, e1, t), cb, wb) * uScale;
    vec2 d = b - a;
    float size = length(d);
    vec2 along = size > 1e-4 ? d / size : vec2(1., 0.), across = vec2(-along.y, along.x);
    // Lines thinner than a device pixel keep one pixel of width and fade instead.
    float width = mix(wa, wb, position.x) * uScale;
    vec4 c = mix(ca, cb, position.x);
    c.a *= min(1., width) * (1. - smoothstep(LONGEST, LONGEST * 1.7, size / uScale));
    if (c.a < .003) return;
    float halfWidth = max(width, 1.) * .5, pad = halfWidth + 1.;
    vec2 p = mix(a, b, position.x) + along * (position.x * 2. - 1.) * pad + across * position.y * pad;
    vColor = vec4(c.rgb * c.a, c.a);
    vPoint = vec2(mix(-pad, size + pad, position.x), position.y * pad);
    vLength = size;
    vHalf = halfWidth;
    gl_Position = onScreen(p);
  }
`;
const strokeFragment = `
  in vec4 vColor;
  in vec2 vPoint;
  in float vLength, vHalf;
  out vec4 color;
  void main() {
    float beyond = max(max(-vPoint.x, vPoint.x - vLength), 0.);
    float cover = clamp(vHalf + .5 - length(vec2(beyond, vPoint.y)), 0., 1.);
    if (cover <= 0.) discard;
    color = vColor * cover;
  }
`;

const lightVertex = ({ declare, place }) => `
  in vec4 p0, c0, e0;
  out vec4 vColor;
  out vec2 vPoint;
  out float vCore, vHalo;
  ${COMMON}
  ${declare}
  ${place}
  void main() {
    gl_Position = vec4(2., 2., 2., 1.);
    if (p0.w > uNow) return;
    vec4 c = tint(c0);
    float core = e0.x * ${WIDEST}., halo = 0.;
    vec2 at = place(p0, e0, c, core, halo) * uScale;
    if (c.a < .003) return;
    core *= uScale;
    halo *= uScale;
    vec2 corner = vec2(position.x * 2. - 1., position.y) * (max(core, halo) + 1.);
    vColor = c;
    vPoint = corner;
    vCore = core;
    vHalo = halo;
    gl_Position = onScreen(at + corner);
  }
`;
const lightFragment = `
  in vec4 vColor;
  in vec2 vPoint;
  in float vCore, vHalo;
  out vec4 color;
  uniform float uPulse;
  void main() {
    float away = length(vPoint);
    float core = clamp(vCore + .5 - away, 0., 1.);
    float halo = vHalo > 0. ? pow(max(0., 1. - away / vHalo), 3.) * .5 * uPulse : 0.;
    if (core + halo <= 0.) discard;
    color = vec4((vColor.rgb * halo + mix(vColor.rgb, vec3(1.), .55) * core) * vColor.a, 0.);
  }
`;

/** Draws lines and points of light into `scene`. Lines keep the brighter colour
 * where they cross, so a crowded place never burns out. */
export function createLineEngine(scene) {
  const vector = () => ({ value: new THREE.Vector3(1, 1, 1) });
  const shared = {
    uRes: { value: new THREE.Vector2(1920, 1080) }, uScale: { value: 1 }, uNow: { value: 0 }, uPulse: { value: 0 },
    uPast: { value: new Float32Array(PAST) }, uLow: vector(), uMid: vector(), uHigh: vector(), uText: vector(),
  };
  const drawings = new Set(), loaded = new Set();

  /** `values` become uniforms, declared in the shader by `declare`. `place` turns a
   * point into design units and may change its colour and width; `locate` may
   * fetch the point from somewhere else first. */
  function drawing(kind, { place, declare = '', locate = '', values = {}, defines = {} }) {
    const light = kind === 'light', uniforms = { ...shared };
    for (const [name, value] of Object.entries(values)) uniforms[name] = { value };
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, defines: { DEEP: '1.', LONGEST: '1e6', ...defines },
      vertexShader: (light ? lightVertex : strokeVertex)({ declare, place, locate }), fragmentShader: light ? lightFragment : strokeFragment,
      transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: light ? THREE.AddEquation : THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = light ? 21 : 20;
    scene.add(mesh);
    const it = {
      /** Shows `count` points of a loaded picture, from `from` on. */
      show(picture, from = 0, count = picture.count - from) {
        const instances = light ? count : count - 1;
        mesh.visible = instances > 0;
        if (!mesh.visible) return;
        const geometry = mesh.geometry = picture.from(from);
        // Drawings may share a geometry and still show different counts of it.
        mesh.onBeforeRender = () => { geometry.instanceCount = instances; };
      },
      hide() { mesh.visible = false; },
      set(next) { for (const [name, value] of Object.entries(next)) uniforms[name].value = value; },
      dispose() { drawings.delete(it); scene.remove(mesh); material.dispose(); },
    };
    drawings.add(it);
    return it;
  }

  /** Hands finished ink to the graphics card. Replaces nothing: dispose of the
   * picture that was there before. */
  function load(ink) {
    const points = new THREE.InstancedInterleavedBuffer(ink.floats, FLOATS), looks = new THREE.InstancedInterleavedBuffer(ink.bytes, BYTES);
    const starts = new Map();
    const picture = {
      count: ink.count, buffers: [points, looks],
      from(from) {
        if (starts.has(from)) return starts.get(from);
        const geometry = new THREE.InstancedBufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(CORNERS, 3));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        for (const k of [0, 1]) {
          geometry.setAttribute(`p${k}`, new THREE.InterleavedBufferAttribute(points, 4, (from + k) * FLOATS));
          geometry.setAttribute(`c${k}`, new THREE.InterleavedBufferAttribute(looks, 4, (from + k) * BYTES, true));
          geometry.setAttribute(`e${k}`, new THREE.InterleavedBufferAttribute(looks, 4, (from + k) * BYTES + 4, true));
        }
        starts.set(from, geometry);
        return geometry;
      },
      // They all read the same buffers, so they go together.
      dispose() { loaded.delete(picture); for (const geometry of starts.values()) geometry.dispose(); starts.clear(); },
    };
    loaded.add(picture);
    return picture;
  }

  return {
    strokes: options => drawing('stroke', options),
    lights: options => drawing('light', options),
    load,
    /** A picture of up to `capacity` points that is written anew for every frame:
     * `clear` it, `add` points as to any ink, and `send` it off. */
    sketch(capacity) {
      const ink = createInk(capacity), picture = load(ink.whole());
      for (const buffer of picture.buffers) buffer.setUsage(THREE.DynamicDrawUsage);
      return Object.assign(picture, {
        add: ink.add, clear: ink.clear,
        send() {
          picture.count = ink.count;
          for (const buffer of picture.buffers) { buffer.clearUpdateRanges(); buffer.addUpdateRange(0, ink.count * buffer.stride); buffer.needsUpdate = true; }
        },
      });
    },
    /** `level(seconds)` is the bass's level that long ago. */
    begin({ width, height, scale, time, palette, pulse, level }) {
      shared.uRes.value.set(width, height); shared.uScale.value = scale; shared.uNow.value = time; shared.uPulse.value = pulse;
      for (const [name, key] of [['uLow', 'low'], ['uMid', 'mid'], ['uHigh', 'high'], ['uText', 'text']]) shared[name].value.fromArray(palette.rgb[key]);
      if (pulse > 0) for (let i = 0; i < PAST; i++) shared.uPast.value[i] = level(i / PAST_RATE);
    },
    dispose() { for (const it of [...drawings]) it.dispose(); for (const picture of [...loaded]) picture.dispose(); },
  };
}
