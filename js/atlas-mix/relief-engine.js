// The 3D pictures of Atlas Mix: sheets, lines and stars whose shaders read the mix
// from textures. The last minutes are there in full detail, everything before them
// as one spectrum per bar. Nothing is kept from frame to frame except uploads, so
// any moment can be drawn directly and always looks the same.
import * as THREE from 'three';
import { H, W } from '../atlas-suite/suite-draw.js';
import { bassAt } from './mix-model.js';
import { PER_BAR, PER_PHRASE, ROWS, WARP, settleInto } from './relief-model.js';

const RECENT = 1024, LEVELS = 6;          // spectra kept at each level of detail, and how many levels
const PAST = 128, PAST_RATE = 20;         // how much of the bass's recent level the shaders see
const LONGEST = 8192;                     // bars a texture has room for
const WIDEST = 2560;                      // pixels across, beyond which antialiasing does the rest
const HALVES = 5;                         // blurred copies behind the bloom

const COMMON = `
  uniform mat4 uView;
  uniform vec3 uEye;
  uniform vec2 uRes;
  uniform float uScale, uNow, uNear, uEnd, uBars, uTop, uGlow, uSpeed, uReach, uHeight, uLines, uPast[${PAST}];
  uniform int uTracks;
  uniform vec3 uLow, uMid, uHigh, uText, uGuide;
  uniform sampler2DArray uRecent;
  uniform sampler2D uPerBar, uPerPhrase, uTint, uPlaying, uTrack, uWarp;
  const float TAU = 6.2831853, PI = 3.14159265;
  float sat(float v) { return clamp(v, 0., 1.); }
  float random(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }

  // A row of spectra at frequency f (0 low, 1 high), smooth across its bands.
  float tap(float f, float age, float k) {
    float x = sat(f) * ${ROWS - 1}., i = min(floor(x), ${ROWS - 2}.), t = x - i, q = 1. - t;
    float w1 = (4. - 6. * t * t + 3. * t * t * t) / 6., a = q * q * q / 6. + w1, w3 = t * t * t / 6., b = 1. - a;
    float u0 = (i - 1. + w1 / a + .5) / ${ROWS}., u1 = (i + 1. + w3 / b + .5) / ${ROWS}.;
    if (k < ${LEVELS - 1}.5) {
      float y = (uNear - age) / exp2(k) / ${RECENT}.;
      return a * texture(uRecent, vec3(u0, y, k)).r + b * texture(uRecent, vec3(u1, y, k)).r;
    }
    float y = (uNow - age) / ${PER_BAR}. / uBars;
    if (k < 7.5) {
      float d = k < 6.5 ? 0. : .5 / uBars;
      return .5 * (a * (texture(uPerBar, vec2(u0, y - d)).r + texture(uPerBar, vec2(u0, y + d)).r) + b * (texture(uPerBar, vec2(u1, y - d)).r + texture(uPerBar, vec2(u1, y + d)).r));
    }
    vec2 both = a * texture(uPerPhrase, vec2(u0, y)).rg + b * texture(uPerPhrase, vec2(u1, y)).rg;
    return k < 9.5 ? both.r : both.g;
  }
  // The spectrum some time ago. lod 0 is a sixteenth of a beat, 6 a bar, 10 half a minute.
  float field(float f, float age, float lod) {
    lod = clamp(max(lod, log2(max(age, 1.) / 900.)), 0., 10.);
    float k = floor(lod), m = lod - k;
    return m < .01 ? tap(f, age, k) : mix(tap(f, age, k), tap(f, age, k + 1.), m);
  }
  // A row of spectra on a smooth curve through steps of 2^k spectra. Straight lines
  // between them would make a pen twitch and leave a ragged landscape.
  float glide(float f, float age, float k) {
    if (k > ${LEVELS - 1}.5) return tap(f, age, k);
    float s = exp2(k), x = (uNear - age) / s - .5, i = floor(x), t = x - i, q = 1. - t;
    float w1 = (4. - 6. * t * t + 3. * t * t * t) / 6., a = q * q * q / 6. + w1, w3 = t * t * t / 6., b = 1. - a;
    return a * tap(f, uNear - (i - .5 + w1 / a) * s, k) + b * tap(f, uNear - (i + 1.5 + w3 / b) * s, k);
  }
  // The spectrum as everything that moves with the sound shows it, without its tremble.
  // Quarter beats keep the kicks sharp; the restless treble is followed in half beats.
  float calm(float f, float age, float lod) {
    lod = clamp(max(lod, 2. + smoothstep(.25, .6, f)), 0., 10.);
    float k = floor(lod), m = lod - k;
    return m < .01 ? glide(f, age, k) : mix(glide(f, age, k), glide(f, age, k + 1.), m);
  }
  // Detail of a surface that settles: single beats at the pen, whole bars later on.
  float settle(float age, float lod) { return max(lod, 6. * smoothstep(160., 900., age)); }
  // Age of the sound at share s of what has been drawn, and how fast it changes there.
  vec2 warp(float s) {
    float x = sat(s) * ${WARP - 1}.;
    int i = int(min(floor(x), ${WARP - 2}.));
    return mix(texelFetch(uWarp, ivec2(i, 0), 0).rg, texelFetch(uWarp, ivec2(i + 1, 0), 0).rg, x - float(i));
  }

  // A track: where it starts and ends, its colour, and whatever its picture adds.
  vec2 spanOf(int i) { return texelFetch(uTrack, ivec2(i, 0), 0).rg; }
  vec4 extraOf(int i) { return texelFetch(uTrack, ivec2(i, 2), 0); }
  vec3 blend(vec3 m) { return m.r * uLow + m.g * uMid + m.b * uHigh; }
  vec3 vivid(vec3 m) { vec3 c = blend(m); return max(mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.35), 0.); }
  // How many tracks ago track i played. A track that has just ended ages gradually.
  float ageOfTrack(int i) { return max(uTop - float(i), 0.); }
  vec3 toneOf(int i) { return blend(texelFetch(uTrack, ivec2(i, 1), 0).rgb); }
  vec3 tintAt(float age) { return vivid(texture(uTint, vec2((uNow - age) / uEnd, .5)).rgb); }

  // Light the bass sent out, as it arrives so many seconds later at normal speed.
  float pulse(float delay) {
    float ago = delay / uSpeed, left = 1. - delay / (3.1 * uReach), at = ago * ${PAST_RATE}.;
    if (uGlow <= 0. || delay < 0. || left <= 0. || at >= ${PAST - 2}.) return 0.;
    int i = int(at);
    float level = mix(uPast[i], uPast[i + 1], at - float(i));
    return level * level * uGlow * left * (1. - smoothstep(${PAST * .8}, ${PAST - 2}., at));
  }
`;

const SHADING = `
  // A line where x is whole, w pixels wide. Too dense to resolve, it turns into its average.
  float line(float x, float w) {
    float d = max(fwidth(x), 1e-7), a = abs(fract(x + .5) - .5) / d;
    w *= uScale;
    return mix(1. - smoothstep(w * .5 - .5, w * .5 + .5, a), min(1., w * d), smoothstep(.22, .5, d));
  }
  // Lines across time about p pixels apart, at every second, fourth, eighth … spectrum.
  // vGap is how many spectra lie flat on one pixel, so a line never breaks on a slope.
  float ruled(float age, float p, float w) {
    float d = max(fwidth(age), 1e-6), k = log2(max(vGap, 1e-4) * p), k0 = max(floor(k), 0.), m = k < 0. ? 0. : fract(k), s = exp2(k0 + 1.);
    float x = (uNear - age) / s, i = floor(x + .5), a = abs(x - i) * s / d;
    w *= uScale;
    return mix((1. - smoothstep(w * .5 - .5, w * .5 + .5, a)) * (mod(i, 2.) > .5 ? 1. - m : 1.), min(1., w * d / s) * (1. - m * .5), smoothstep(.25, .6, d / s));
  }
  // Spectra between moment g and the nearest start of a track after the first.
  float toStart(float g) {
    int size = textureSize(uPlaying, 0).x, i = int(texelFetch(uPlaying, ivec2(clamp(int(g / uEnd * float(size)), 0, size - 1), 0), 0).r + .5);
    float near = 1e9;
    for (int j = max(i, 1); j < min(i + 3, uTracks); j++) near = min(near, abs(g - spanOf(j).x));
    return near;
  }
  vec3 ramp(vec3 tint, float a) { return mix(tint * mix(.10, 1., smoothstep(0., .62, a)), mix(tint, uText, .55) * 1.2, smoothstep(.62, 1.05, a)); }
  // Daylight from the upper left, on whichever side of a sheet is seen.
  float lit(vec3 p) {
    vec3 n = normalize(cross(dFdx(p), dFdy(p)));
    if (dot(n, uEye - p) < 0.) n = -n;
    return .35 + .65 * sat(dot(n, normalize(vec3(-.55, .75, .35))));
  }
`;

const sheetVertex = ({ declare, place, shape }) => `
  ${COMMON} ${declare} ${place}
  out vec2 vUV;
  out vec3 vP;
  out float vAge, vAmp, vGap;
  out vec4 vX;
  flat out int vI;
  uniform int uFrom;
  ${shape}
  void main() {
    vUV = position.xy; vI = gl_InstanceID + uFrom; vAge = 0.; vAmp = 0.; vGap = 1.; vX = vec4(0.);
    vP = shape(position.xy, vI);
    gl_Position = uView * vec4(vP, 1.);
  }
`;
const sheetFragment = ({ declare, place, shade }) => `
  ${COMMON} ${declare} ${place}
  in vec2 vUV;
  in vec3 vP;
  in float vAge, vAmp, vGap;
  in vec4 vX;
  flat in int vI;
  out vec4 color;
  ${SHADING}
  ${shade}
  void main() { color = vec4(shade(), 1.); }
`;

const wireVertex = ({ declare, place, curve }) => `
  ${COMMON} ${declare} ${place}
  uniform float uWide;
  uniform int uPieces;
  out float vSide, vA;
  out vec3 vC;
  ${curve}
  void main() {
    int n = gl_InstanceID % uPieces, i = gl_InstanceID / uPieces;
    float alphaA = 1., alphaB = 1.;
    vec3 colorA = uText, colorB = uText;
    vec4 A = uView * vec4(curve(float(n) / float(uPieces), i, alphaA, colorA), 1.), B = uView * vec4(curve(float(n + 1) / float(uPieces), i, alphaB, colorB), 1.);
    if (A.w <= 0. || B.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vec2 d = B.xy / B.w * uRes - A.xy / A.w * uRes;
    float size = length(d), w = uWide * uScale + 1.5;
    d = size > 1e-4 ? d / size : vec2(1., 0.);
    bool end = position.x > .5;
    vec4 P = end ? B : A;
    vSide = position.y * w * .5; vA = end ? alphaB : alphaA; vC = end ? colorB : colorA;
    P.xy += (vec2(-d.y, d.x) * position.y + d * (position.x * 2. - 1.) * .35) * w / uRes * P.w;
    P.z -= .0006 * P.w;
    gl_Position = P;
  }
`;
const wireFragment = `
  uniform float uScale, uWide, uAlpha;
  in float vSide, vA;
  in vec3 vC;
  out vec4 color;
  void main() {
    float h = uWide * uScale * .5;
    #ifdef SOFT
      color = vec4(vC * exp(-4.5 * vSide * vSide / (h * h)) * uAlpha * vA, 0.);
    #else
      float a = (1. - smoothstep(h - .5, h + .5, abs(vSide))) * uAlpha * vA;
      color = vec4(vC * a, a);
    #endif
  }
`;

const starVertex = ({ declare, place, spot }) => `
  ${COMMON} ${declare} ${place}
  in vec4 star;
  out vec3 vC;
  ${spot}
  void main() {
    float size = 1.;
    vec3 c = uText, p = spot(star, size, c);
    gl_Position = dot(c, c) < 1e-6 ? vec4(2., 2., 2., 1.) : uView * vec4(p, 1.);
    // A star smaller than a pixel keeps its size and fades instead.
    float s = size * uScale, r = max(s, 1.6);
    vC = c * min(1., s * s / (r * r));
    gl_PointSize = r * 3.;
  }
`;
const starFragment = `
  in vec3 vC;
  out vec4 color;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float d = dot(p, p);
    color = vec4(vC * exp(-d * 4.5) * (1. - smoothstep(.7, 1., d)), 0.);
  }
`;

const FULL = 'out vec2 vAt; void main() { vAt = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
const SMALLER = `
  uniform sampler2D uMap; uniform vec2 uStep; uniform float uCut; in vec2 vAt; out vec4 color;
  void main() {
    vec3 c = texture(uMap, vAt).rgb * 4.;
    for (int i = 0; i < 4; i++) c += texture(uMap, vAt + uStep * (vec2(i & 1, i >> 1) * 2. - 1.)).rgb;
    color = vec4(max(c / 8. - uCut, 0.), 1.);
  }`;
const LARGER = `
  uniform sampler2D uMap; uniform vec2 uStep; uniform float uGain; in vec2 vAt; out vec4 color;
  void main() {
    vec3 c = vec3(0.);
    for (int i = 0; i < 4; i++) {
      vec2 s = vec2(i & 1, i >> 1) * 2. - 1.;
      c += texture(uMap, vAt + uStep * s).rgb * 2. + texture(uMap, vAt + uStep * 2. * (i < 2 ? vec2(s.x, 0.) : vec2(0., s.x))).rgb;
    }
    color = vec4(c / 12. * uGain, 1.);
  }`;
// The picture with its bloom. It fades out before it reaches the text around it, and
// a little noise keeps dark slopes from falling into bands.
const FINISH = `
  uniform sampler2D uMap, uBlur; uniform float uBloom; uniform vec4 uFade; in vec2 vAt; out vec4 color;
  void main() {
    vec3 c = texture(uMap, vAt).rgb + texture(uBlur, vAt).rgb * uBloom;
    c = mix(c, 1. - exp(-c), smoothstep(.6, 1.6, max(c.r, max(c.g, c.b))));
    float y = (1. - vAt.y) * ${H}.;
    c *= mix(.05, 1., smoothstep(uFade.x, uFade.y, y) * smoothstep(uFade.w, uFade.z, y));
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
    color = vec4(c + n / 255., 1.);
  }`;

/** A flat sheet of nx × ny cells, from 0 to 1 in both directions. */
function sheetOf(nx, ny) {
  const points = new Float32Array((nx + 1) * (ny + 1) * 3), index = new Uint32Array(nx * ny * 6);
  for (let y = 0, i = 0; y <= ny; y++) for (let x = 0; x <= nx; x++, i += 3) { points[i] = x / nx; points[i + 1] = y / ny; }
  for (let y = 0, i = 0; y < ny; y++) for (let x = 0; x < nx; x++, i += 6) {
    const a = y * (nx + 1) + x, b = a + nx + 1;
    index.set([a, a + 1, b, b, a + 1, b + 1], i);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}
function ribbon() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}
function textureOf(data, width, height, format, type, { linear = true, depth = 0, wrap = THREE.ClampToEdgeWrapping } = {}) {
  const texture = depth ? new THREE.DataArrayTexture(data, width, height, depth) : new THREE.DataTexture(data, width, height);
  Object.assign(texture, { format, type, minFilter: linear ? THREE.LinearFilter : THREE.NearestFilter, magFilter: linear ? THREE.LinearFilter : THREE.NearestFilter, wrapT: wrap, unpackAlignment: 1, generateMipmaps: false, needsUpdate: true });
  return texture;
}

const OVER = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
const ADD = { ...OVER, blendDst: THREE.OneFactor }, LOOKS = { over: OVER, add: ADD, brighter: { ...ADD, blendEquation: THREE.MaxEquation } };

/** Draws 3D pictures and shows them at the back of `scene`. */
export function createRelief({ renderer, scene }) {
  const world = new THREE.Scene(), camera = new THREE.Camera(), drawings = new Set(), warps = new Set(), view = new THREE.Matrix4(), lens = new THREE.PerspectiveCamera();
  const color = () => ({ value: new THREE.Vector3(1, 1, 1) }), number = (value = 0) => ({ value });
  const recent = textureOf(new Uint8Array(ROWS * RECENT * LEVELS), ROWS, RECENT, THREE.RedFormat, THREE.UnsignedByteType, { depth: LEVELS, wrap: THREE.RepeatWrapping });
  const shared = {
    uView: { value: view }, uEye: color(), uRes: { value: new THREE.Vector2(W, H) }, uScale: number(1), uNow: number(), uNear: number(), uEnd: number(1), uBars: number(1), uTop: number(), uTracks: number(1),
    uGlow: number(), uSpeed: number(1), uReach: number(1), uHeight: number(1), uLines: number(1), uPast: { value: new Float32Array(PAST) },
    uLow: color(), uMid: color(), uHigh: color(), uText: color(), uGuide: color(),
    uRecent: { value: recent }, uPerBar: number(null), uPerPhrase: number(null), uTint: number(null), uPlaying: number(null), uTrack: number(null), uWarp: number(null),
  };
  const newest = new Array(LEVELS).fill(-Infinity);
  let spectra = null, still = [], tracks = null, targets = null;

  /** `order` decides what is drawn first, `look` how it joins what is there already:
   * nothing for solid sheets, or `over`, `add` or `brighter`. `values` become uniforms, which the
   * shaders declare in `declare`, or replace shared ones for this drawing alone;
   * `place` is code that both shaders use. */
  function drawing(object, vertexShader, fragmentShader, { values = {}, order = 0, look = null, depth = true, defines = {} }) {
    const uniforms = { ...shared, ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }])) };
    object.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, defines, vertexShader, fragmentShader, side: THREE.DoubleSide,
      transparent: Boolean(look), depthTest: depth, depthWrite: !look, ...(look ? LOOKS[look] : { blending: THREE.NoBlending }),
    });
    object.frustumCulled = false; object.matrixAutoUpdate = false; object.renderOrder = order; object.visible = false;
    world.add(object);
    const it = {
      set(next) { for (const [name, value] of Object.entries(next)) uniforms[name].value = value; },
      hide() { object.visible = false; },
      dispose() { drawings.delete(it); world.remove(object); object.geometry.dispose(); object.material.dispose(); },
    };
    drawings.add(it);
    return it;
  }

  /** A sheet whose points `shape(uv, i)` places and whose surface `shade()` colours. */
  function sheet({ nx, ny, declare = '', place = '', shape, shade, values = {}, ...options }) {
    const mesh = new THREE.Mesh(sheetOf(nx, ny)), it = drawing(mesh, sheetVertex({ declare, place, shape }), sheetFragment({ declare, place, shade }), { ...options, values: { uFrom: 0, ...values } });
    /** Shows the sheets numbered `from` to `to`, the last one not included. */
    return Object.assign(it, { show(values = {}, to = 1, from = 0) { it.set({ ...values, uFrom: from }); mesh.geometry.instanceCount = to - from; mesh.visible = to > from; } });
  }

  /** A line through `curve(s, i, alpha, color)`, `wide` pixels wide. A `soft` one is
   * a glow: it is brightest in the middle, and keeps the brighter light where it
   * crosses itself. */
  function wire({ pieces, wide, soft = false, declare = '', place = '', curve, values = {}, look = soft ? 'brighter' : 'over', ...options }) {
    const mesh = new THREE.Mesh(ribbon()), it = drawing(mesh, wireVertex({ declare, place, curve }), wireFragment, {
      look, depth: !soft, ...options, defines: soft ? { SOFT: 1 } : {}, values: { uWide: wide, uPieces: pieces, uAlpha: 1, ...values },
    });
    return Object.assign(it, { show(alpha = 1, values = {}, count = 1) { it.set({ ...values, uAlpha: alpha }); mesh.geometry.instanceCount = pieces * count; mesh.visible = alpha > 0 && count > 0; } });
  }

  /** Points of light, which `spot(star, size, color)` puts into space. */
  function stars({ declare = '', place = '', spot, values = {}, ...options }) {
    const points = new THREE.Points(new THREE.BufferGeometry()), it = drawing(points, starVertex({ declare, place, spot }), starFragment, { look: 'add', depth: false, ...options, values });
    return Object.assign(it, {
      load(data) {
        const attribute = new THREE.BufferAttribute(data, 4);
        points.geometry.dispose();
        points.geometry = new THREE.BufferGeometry().setAttribute('position', attribute).setAttribute('star', attribute);
      },
      show(count, values = {}) { it.set(values); points.geometry.setDrawRange(0, count); points.visible = count > 0; },
    });
  }

  /** Where fresh sound stands on its way into place; see settleInto. */
  function settling(lead) {
    const data = new Float32Array(WARP * 2), texture = textureOf(data, WARP, 1, THREE.RGFormat, THREE.FloatType, { linear: false });
    warps.add(texture);
    return { texture, into(part, now, options) { const ends = settleInto(data, part, now, lead, options); texture.needsUpdate = true; return ends; } };
  }

  /** What never changes during a mix: a spectrum per bar and phrase, and the tracks.
   * `extra` gives each track four numbers of the picture's own. */
  function load(next, extra = () => [0, 0, 0, 0]) {
    unload();
    spectra = next;
    const { levels, count, end, parts } = spectra, per = Math.ceil(count / PER_BAR / LONGEST), bars = Math.floor(count / PER_BAR / per), phrases = count / PER_PHRASE;
    let perBar = levels[Math.log2(PER_BAR)];
    if (per > 1) perBar = Uint8Array.from({ length: bars * ROWS }, (_, i) => perBar[Math.floor(i / ROWS) * per * ROWS + i % ROWS]);
    // Beside every phrase its surroundings, weighed with a bell curve.
    const each = levels[Math.log2(PER_PHRASE)], perPhrase = new Uint8Array(phrases * ROWS * 2), bell = Array.from({ length: 11 }, (_, i) => Math.exp(-.5 * ((i - 5) / 2.2) ** 2));
    for (let phrase = 0; phrase < phrases; phrase++) for (let band = 0; band < ROWS; band++) {
      let sum = 0, weight = 0;
      for (let j = -5; j <= 5; j++) { const at = phrase + j; if (at < 0 || at >= phrases) continue; sum += each[at * ROWS + band] * bell[j + 5]; weight += bell[j + 5]; }
      perPhrase[(phrase * ROWS + band) * 2] = each[phrase * ROWS + band]; perPhrase[(phrase * ROWS + band) * 2 + 1] = sum / weight;
    }
    const slices = Math.max(1, Math.min(4096, Math.ceil(end / PER_BAR))), tint = new Uint8Array(slices * 4), playing = new Float32Array(slices);
    for (let i = 0, part = 0; i < slices; i++) {
      while (part < parts.length - 1 && parts[part + 1].g0 <= i / slices * end) part++;
      const middle = (i + .5) / slices * end, own = part < parts.length - 1 && parts[part + 1].g0 <= middle ? part + 1 : part;
      tint.set(parts[own].tint.map(share => Math.round(share * 255)), i * 4); playing[i] = part;
    }
    const about = new Float32Array(parts.length * 12);
    parts.forEach((part, i) => { about.set([part.g0, part.g1], i * 4); about.set(part.tint, (parts.length + i) * 4); about.set(extra(part, i), (parts.length * 2 + i) * 4); });
    still = [
      shared.uPerBar.value = textureOf(perBar, ROWS, bars, THREE.RedFormat, THREE.UnsignedByteType), shared.uPerPhrase.value = textureOf(perPhrase, ROWS, phrases, THREE.RGFormat, THREE.UnsignedByteType),
      shared.uTint.value = textureOf(tint, slices, 1, THREE.RGBAFormat, THREE.UnsignedByteType), shared.uPlaying.value = textureOf(playing, slices, 1, THREE.RedFormat, THREE.FloatType, { linear: false }),
      tracks = shared.uTrack.value = textureOf(about, parts.length, 3, THREE.RGBAFormat, THREE.FloatType, { linear: false }),
    ];
    shared.uBars.value = bars * per; shared.uEnd.value = end; shared.uTracks.value = parts.length;
    newest.fill(-Infinity);
  }
  function unload() { for (const texture of still) texture.dispose(); still = []; spectra = tracks = null; }

  /** Brings the detailed spectra up to `now`. Rows are used in turn, so playing on
   * writes only the newest ones. */
  function follow(now) {
    const { levels, count } = spectra, rows = recent.image.data;
    for (let k = 0; k < LEVELS; k++) {
      const to = Math.floor(now / 2 ** k) + 2, from = to < newest[k] || to - newest[k] > RECENT ? to - RECENT + 1 : newest[k] + 1, last = count / 2 ** k;
      newest[k] = to;
      if (from > to) continue;
      for (let i = from; i <= to; i++) {
        const at = (k * RECENT + (i & RECENT - 1)) * ROWS;
        if (i < 0 || i >= last) rows.fill(0, at, at + ROWS); else rows.set(levels[k].subarray(i * ROWS, (i + 1) * ROWS), at);
      }
      recent.addLayerUpdate(k); recent.needsUpdate = true;
    }
  }

  function resize(width, height) {
    if (targets?.width === width && targets.height === height) return;
    dropTargets();
    const make = (w, h, options) => new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, ...options });
    targets = { width, height, picture: make(width, height, { samples: 4, depthBuffer: true, resolveDepthBuffer: false }), halves: Array.from({ length: HALVES }, (_, i) => make(width >> i + 1, height >> i + 1)) };
  }
  function dropTargets() { if (targets) for (const target of [targets.picture, ...targets.halves]) target.dispose(); targets = null; }

  // Passes over the whole picture.
  const screen = new THREE.PlaneGeometry(2, 2), pass = new THREE.Mesh(screen), passes = new THREE.Scene();
  const filter = (fragmentShader, uniforms, look = { blending: THREE.NoBlending }) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FULL, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...look });
  const smaller = filter(SMALLER, { uMap: number(null), uStep: { value: new THREE.Vector2() }, uCut: number() });
  const larger = filter(LARGER, { uMap: number(null), uStep: { value: new THREE.Vector2() }, uGain: number(.8) }, { transparent: true, ...ADD });
  const finish = filter(FINISH, { uMap: number(null), uBlur: number(null), uBloom: number(), uFade: { value: new THREE.Vector4() } });
  const shown = new THREE.Mesh(screen, finish);
  pass.frustumCulled = shown.frustumCulled = shown.visible = false; shown.renderOrder = -100;
  passes.add(pass); scene.add(shown);
  function run(material, from, to, step) {
    pass.material = material; material.uniforms.uMap.value = from.texture; material.uniforms.uStep.value.set(step / from.width, step / from.height);
    renderer.setRenderTarget(to); renderer.render(passes, camera);
  }

  /** The view from `distance` away, turned by `yaw` and raised by `pitch` around
   * `at`, which stands at x, y in the frame. `moved` is the user's own view. */
  function look({ at, distance, yaw, pitch, fov, x = W / 2, y = H / 2, near = .05, far = 200 }, moved) {
    yaw += moved.turn; pitch = Math.max(.02, Math.min(1.5, pitch + moved.tilt)); distance /= moved.zoom;
    lens.fov = fov; lens.aspect = W / H; lens.near = near; lens.far = far * Math.max(1, 1 / moved.zoom); lens.updateProjectionMatrix();
    lens.projectionMatrix.elements[8] = 1 - 2 * x / W; lens.projectionMatrix.elements[9] = 2 * y / H - 1;
    lens.position.set(at[0] + distance * Math.sin(yaw) * Math.cos(pitch), at[1] + distance * Math.sin(pitch), at[2] + distance * Math.cos(yaw) * Math.cos(pitch));
    lens.lookAt(...at); lens.updateMatrixWorld();
    view.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse); shared.uEye.value.copy(lens.position);
  }
  /** Where a point in space is seen in the 1920 × 1080 frame. */
  function project(x, y, z) {
    const m = view.elements, w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * .5 + .5) * W, (.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * .5) * H];
  }

  return {
    sheet, wire, stars, settling, load, unload, look, project,
    get loaded() { return spectra; },
    /** Prepares the shaders for spectrum `now` of the loaded mix. `top` counts the
     * tracks that have started, less the part of the newest that is still arriving. */
    begin({ A, time, palette, glow, settings }, now, top) {
      const canvas = renderer.domElement, width = Math.min(WIDEST, canvas.width);
      resize(width, Math.max(2, Math.round(width * canvas.height / canvas.width)));
      follow(now);
      shared.uRes.value.set(targets.width, targets.height); shared.uScale.value = targets.width / W;
      // Counted from a nearby multiple of every row's length, a moment keeps its precision.
      shared.uNow.value = now; shared.uTop.value = top; shared.uNear.value = now % (RECENT << LEVELS - 1);
      shared.uGlow.value = glow.level; shared.uSpeed.value = glow.speed; shared.uReach.value = glow.reach;
      shared.uHeight.value = (settings.reliefHeight ?? 100) / 100; shared.uLines.value = (settings.reliefLines ?? 100) / 100;
      if (glow.level > 0) for (let i = 0; i < PAST; i++) shared.uPast.value[i] = bassAt(A, time - i / PAST_RATE);
      for (const [name, key] of [['uLow', 'low'], ['uMid', 'mid'], ['uHigh', 'high'], ['uText', 'text'], ['uGuide', 'guides']]) shared[name].value.fromArray(palette.rgb[key]);
    },
    /** Draws what the drawings show. The picture fades out towards the text above
     * and below it, where there is any; `textTop` is where the lower text begins. */
    render({ settings, glow, textTop }, bloom) {
      const { picture, halves } = targets;
      renderer.setRenderTarget(picture); renderer.setClearColor(0x000000, 1); renderer.clear(true, true, false); renderer.render(world, camera);
      smaller.uniforms.uCut.value = .18;
      let from = picture;
      if (glow.level > 0) {
        for (const half of halves) { run(smaller, from, half, 1); smaller.uniforms.uCut.value = 0; from = half; }
        for (let i = HALVES - 1; i > 0; i--) run(larger, halves[i], halves[i - 1], .5);
      }
      renderer.setRenderTarget(null);
      const labels = settings.labels !== false, u = finish.uniforms;
      u.uMap.value = picture.texture; u.uBlur.value = halves[0].texture; u.uBloom.value = bloom * .3 * glow.level;
      if (labels && settings.headers !== false) u.uFade.value.set(66, 150, 0, 0); else u.uFade.value.set(-2, -1, 0, 0);
      if (labels) { u.uFade.value.z = textTop - 78; u.uFade.value.w = textTop + 4; } else { u.uFade.value.z = H + 1; u.uFade.value.w = H + 2; }
      shown.visible = true;
    },
    hide() { shown.visible = false; },
    getInfo: () => ({ width: targets?.width || 0, height: targets?.height || 0, drawings: drawings.size }),
    dispose() {
      unload(); dropTargets(); recent.dispose();
      for (const it of [...drawings]) it.dispose();
      for (const texture of warps) texture.dispose();
      for (const material of [smaller, larger, finish]) material.dispose();
      screen.dispose(); scene.remove(shown);
    },
  };
}
