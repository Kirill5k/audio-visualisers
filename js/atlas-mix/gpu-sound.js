// Lets the shaders look up how loud any note was at any moment of the last half
// minute, so light can travel through a picture exactly as the music played.
import * as THREE from 'three';
import { LONG, MARKS, MEMORY, NOTES, notesAt, partsBack, soundOf } from './sound-model.js';

const ACROSS = 2048;                      // texels in a row of the texture

/** `heard(pitch, ago)` and, smoothed over four bars, `usual(pitch, ago)`: 0–1.
 * Pitch runs from 0, the lowest note, to 1. */
export const HEARD = `
  uniform sampler2D uCells, uLong;
  uniform float uParts[${MARKS + 1}];
  float cellOf(sampler2D from, int part, int note) {
    int i = part * ${NOTES} + note;
    return part < 0 ? 0. : texelFetch(from, ivec2(i % ${ACROSS}, i / ${ACROSS}), 0).r;
  }
  float between(sampler2D from, float at, float pitch) {
    float n = clamp(pitch, 0., 1.) * ${NOTES - 1}., g = fract(n), f = smoothstep(0., 1., fract(at));
    int a = int(floor(at)), low = int(n), high = min(low + 1, ${NOTES - 1});
    return mix(mix(cellOf(from, a, low), cellOf(from, a, high), g), mix(cellOf(from, a + 1, low), cellOf(from, a + 1, high), g), f);
  }
  float partAt(float ago) {
    float at = clamp(ago / ${MEMORY}., 0., 1.) * ${MARKS}.;
    int i = min(int(at), ${MARKS - 1});
    return mix(uParts[i], uParts[i + 1], at - float(i));
  }
  float heard(float pitch, float ago) { return ago > ${MEMORY}. ? 0. : between(uCells, partAt(ago) - .5, pitch); }
  float usual(float pitch, float ago) { return between(uLong, partAt(ago) / ${LONG}. - .5, pitch); }
`;

const silence = new THREE.DataTexture(new Uint8Array(4), 1, 1);
/** The uniforms HEARD needs, before there is any sound. */
export const quiet = () => ({ uCells: silence, uLong: silence, uParts: new Float32Array(MARKS + 1) });

function textureOf(bytes) {
  const high = Math.max(1, Math.ceil(bytes.length / ACROSS)), data = new Uint8Array(ACROSS * high);
  data.set(bytes);
  const texture = new THREE.DataTexture(data, ACROSS, high, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter; texture.unpackAlignment = 1; texture.needsUpdate = true;
  return texture;
}

/** `listen` returns the uniforms for a moment, and leaves in `now` how loud every
 * note is at it. */
export function createEar() {
  const now = new Float32Array(NOTES), uParts = new Float32Array(MARKS + 1);
  let sound = null, uCells = silence, uLong = silence;
  function forget() { if (sound) { uCells.dispose(); uLong.dispose(); } sound = null; uCells = uLong = silence; }
  return {
    now,
    listen(A, mix, time) {
      const next = soundOf(A, mix);
      if (next !== sound) { forget(); sound = next; uCells = textureOf(sound.cells); uLong = textureOf(sound.long); }
      notesAt(A, sound, time, now); partsBack(sound.grid, time, uParts);
      return { uCells, uLong, uParts };
    },
    dispose: forget,
  };
}
