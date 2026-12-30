// A curtain of northern lights. The bass enters at the right edge of the frame and
// drifts to the left, so every kick is a ray that can be followed across the sky.
import * as THREE from 'three';
import { HEARD, quiet } from './gpu-sound.js';

const CROSSING = 25;                      // seconds from the right edge to the left
const FOOT = 748, TALL = 600, FOLD = 250; // height in the frame, length of the longest rays, width of the folds
const PITCH = .06;                        // the notes it listens to: the bass
const ACROSS = 900, UP = [0, .03, .06, .1, .18, .3, .45, .65, 1];

const vertexShader = `
  uniform float uNow;
  ${HEARD}
  out float vUp, vRay, vLoud, vEdge;
  float wander(float x) { return sin(x * 3.1 + uNow * .11 + .6) + .55 * sin(x * 6.7 - uNow * .17 + 1.2) + .3 * sin(x * 13.1 + uNow * .23 + 1.8); }
  void main() {
    // s: 0 where the sound enters, 1 where it leaves again.
    float s = position.x, ago = s * ${CROSSING}., loud = 0.;
    for (int k = 0; k < 4; k++) loud += .25 * heard(${PITCH} + (float(k) - 1.5) * .055, ago);
    // Where the bass never pauses the curtain holds back, so that it doesn't take
    // over the sky and single kicks still show.
    float often = usual(${PITCH}, ago);
    loud = mix(often, loud, .8) * (1. - .42 * often * often);
    float x = mix(2060., -140., s) + ${FOLD}. * wander(s + .35) * smoothstep(0., .22, s) * smoothstep(1., .8, s);
    float y = ${FOOT}. + 74. * sin(s * 5.2 + uNow * .07 + .6) + 30. * sin(s * 11.3 - uNow * .11 + .6);
    float rise = position.y * ${TALL}. * (.24 + .76 * loud);
    vUp = position.y; vLoud = loud; vRay = partAt(ago); vEdge = smoothstep(0., .05, s) * smoothstep(1., .82, s);
    // Rays lean away from the middle of the sky, as they do seen from below.
    vec2 p = vec2(x + rise * .16 * (x - 1130.) / 960., y - rise);
    gl_Position = vec4(p.x / 960. - 1., 1. - p.y / 540., 0., 1.);
  }
`;
const fragmentShader = `
  in float vUp, vRay, vLoud, vEdge;
  out vec4 color;
  uniform vec3 uFoot, uTop;
  uniform float uLight;
  float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float noise(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.), f * f * (3. - 2. * f)); }
  void main() {
    // The fine rays belong to the sound, so they travel with it.
    float ray = 1.9 * pow(.45 * noise(vRay * 1.7) + .35 * noise(vRay * 4.3 + 9.) + .2 * noise(vRay * 11. + 3.), 1.5);
    float body = smoothstep(0., .045, vUp) * exp(-vUp * mix(4.4, 1.7, vLoud * ray)) * smoothstep(1., .6, vUp);
    float foot = .5 * exp(-pow((vUp - .05) / .035, 2.));
    float light = (body + foot) * (.3 + .9 * ray) * (.14 + 1.2 * vLoud * vLoud) * vEdge * uLight;
    // Half a step of noise keeps the soft fade from breaking into bands.
    float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
    color = vec4(max(vec3(0.), mix(uFoot, uTop, smoothstep(.06, .62, vUp)) * light + grain * min(1., light * 40.)), 0.);
  }
`;

/** Pale palette colours make a chalky light, so they are deepened. */
function deepen(color) { const grey = (color[0] + color[1] + color[2]) / 3; return color.map(value => Math.max(0, grey + (value - grey) * 1.7)); }

export function createNorthernLights(scene) {
  const points = [], index = [], rows = UP.length;
  for (let i = 0; i <= ACROSS; i++) for (const up of UP) points.push(i / ACROSS, up, 0);
  for (let i = 0; i < ACROSS; i++) for (let r = 0; r < rows - 1; r++) { const a = i * rows + r, b = a + rows; index.push(a, b, a + 1, b, b + 1, a + 1); }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3)); geometry.setIndex(index);
  const uniforms = { uNow: { value: 0 }, uLight: { value: 1 }, uFoot: { value: new THREE.Vector3() }, uTop: { value: new THREE.Vector3() } };
  for (const [name, value] of Object.entries(quiet())) uniforms[name] = { value };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  // In front of the stars, behind everything painted.
  mesh.frustumCulled = false; mesh.renderOrder = 30; mesh.visible = false;
  scene.add(mesh);
  return {
    hide() { mesh.visible = false; },
    /** `sound`: what an ear hears; `light`: the brightness, 1 by default. */
    show(sound, time, light, { low, high }) {
      mesh.visible = light > 0;
      for (const [name, value] of Object.entries(sound)) uniforms[name].value = value;
      uniforms.uNow.value = time; uniforms.uLight.value = 1.25 * light;
      uniforms.uFoot.value.fromArray(deepen(low)); uniforms.uTop.value.fromArray(deepen(high));
    },
    dispose() { scene.remove(mesh); geometry.dispose(); material.dispose(); },
  };
}
