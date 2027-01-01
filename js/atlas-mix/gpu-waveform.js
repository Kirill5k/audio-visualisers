// Lets the shaders draw the slowed-down waveform of the last few seconds.
import * as THREE from 'three';
import { ACROSS, PITCHES, createWaveform } from './waveform-model.js';

const WIDE = ACROSS + 3;                  // texels in a row of the texture

/** `waveAt(pitch, share)`: about −1 to 1. Pitch runs from 0, the lowest part of the
 * sound, to 1, and share from 0, now, to 1, the oldest sound there is. */
export const WAVEFORM = `
  uniform highp sampler2D uWaves;
  uniform float uWavesPast;
  float waveOf(int part, float at) { int i = int(at); return mix(texelFetch(uWaves, ivec2(i, part), 0).r, texelFetch(uWaves, ivec2(i + 1, part), 0).r, fract(at)); }
  float waveAt(float pitch, float share) {
    float part = clamp(pitch, 0., 1.) * ${PITCHES - 1}., at = uWavesPast + clamp(share, 0., 1.) * ${ACROSS}.;
    int low = min(int(part), ${PITCHES - 2});
    return mix(waveOf(low, at), waveOf(low + 1, at), smoothstep(0., 1., part - float(low)));
  }
`;

/** `play` returns the uniforms for a moment, which shows the last `seconds`. */
export function createWaves() {
  const waveform = createWaveform(), uWaves = new THREE.DataTexture(waveform.values, WIDE, PITCHES, THREE.RedFormat, THREE.FloatType);
  uWaves.minFilter = uWaves.magFilter = THREE.NearestFilter; uWaves.needsUpdate = true;
  return {
    still: { uWaves, uWavesPast: 0 },
    play(A, time, seconds) {
      const { past } = waveform.at(A, time, seconds);
      uWaves.needsUpdate = true;
      return { uWaves, uWavesPast: past };
    },
    dispose() { uWaves.dispose(); },
  };
}
