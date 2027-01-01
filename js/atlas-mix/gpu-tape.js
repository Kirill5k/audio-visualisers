// Lets the shaders look up the soft levels of the sound at any moment that has
// passed, so that a kick can move a picture and travel through it.
import * as THREE from 'three';
import { SOFT, SOFT_RATE, softLevels } from './mix-model.js';

const ACROSS = 2048;                      // texels in a row of the texture

/** `was(ago)`: the bass (x), the mids (y) and the jolt of the kicks (z) so many
 * seconds ago, 0–1 (see softLevels). Counted back from the present, which stays
 * exact however long the mix is. */
export const WAS = `
  uniform highp sampler2D uTape;
  uniform int uTapeAt;
  uniform float uTapePast;
  vec3 onTape(int i) { return i < 0 ? vec3(0.) : texelFetch(uTape, ivec2(i % ${ACROSS}, i / ${ACROSS}), 0).rgb; }
  vec3 was(float ago) {
    float at = uTapePast - ago * ${SOFT_RATE}., whole = floor(at), t = at - whole, u = 1. - t;
    int i = uTapeAt + int(whole);
    // A curve through four of them. Straight lines between two would show as stripes
    // in a picture that depends on how the level bends.
    return (u * u * u * onTape(i - 1) + (4. - 6. * t * t + 3. * t * t * t) * onTape(i) + (4. - 6. * u * u + 3. * u * u * u) * onTape(i + 1) + t * t * t * onTape(i + 2)) / 6.;
  }
`;

function textureOf(levels) {
  const count = levels.length / SOFT, high = Math.ceil((count + 2) / ACROSS), data = new Float32Array(ACROSS * high * 4);
  for (let i = 0; i < count; i++) for (let k = 0; k < SOFT; k++) data[i * 4 + k] = levels[i * SOFT + k];
  const texture = new THREE.DataTexture(data, ACROSS, high, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter; texture.needsUpdate = true;
  return texture;
}
const blank = textureOf(new Float32Array(0));
/** The uniforms WAS needs, before there is any sound. */
export const untaped = () => ({ uTape: blank, uTapeAt: 0, uTapePast: 0 });

/** `play` returns the uniforms for a moment. */
export function createTape() {
  let track = null, uTape = blank;
  function forget() { if (track) uTape.dispose(); track = null; uTape = blank; }
  return {
    play(A, time) {
      if (A !== track) { forget(); track = A; uTape = textureOf(softLevels(A)); }
      const at = time * SOFT_RATE, uTapeAt = Math.floor(at);
      return { uTape, uTapeAt, uTapePast: at - uTapeAt };
    },
    dispose: forget,
  };
}
