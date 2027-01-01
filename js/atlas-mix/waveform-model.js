// The waveform of the music slowed down until it can be seen. The sound is split by
// pitch, and of each part short pieces are taken from the recording itself, stretched
// and joined end to end, so low notes draw long waves and high ones short. How high
// the waves are follows the level of the part, beat by beat. Pure: no DOM, so Node
// can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { once } from '../atlas-suite/suite-model.js';

const TAU = Math.PI * 2, BANDS = 3;
export const PITCHES = 6, ACROSS = 768;   // parts of the sound, and points that a picture shows of each
const LOWEST = 45, HIGHEST = 9000;        // Hz
const LONGEST = 40, SHORTEST = 15;        // points one wave takes, for the lowest and the highest
const PIECE = 1.5;                        // waves from the middle of one piece to the next

const between = (a, b, share) => a * (b / a) ** share;
const PARTS = Array.from({ length: PITCHES }, (_, i) => {
  const share = i / (PITCHES - 1), hz = between(LOWEST, HIGHEST, share), wave = between(LONGEST, SHORTEST, share);
  return { hz, wave, apart: Math.round(PIECE * wave) };
});

/** One stretched piece of a part, with the sound at `time` in its middle. It is moved
 * by up to half a wave so that its waves go on from those of the piece before it. */
function pieceOf({ left, right, length, sampleRate }, { hz, wave, apart }, number, time) {
  const middle = time * sampleRate, cycle = sampleRate / hz, sound = i => i >= 0 && i < length ? left[i] + right[i] : 0;
  let re = 0, im = 0;
  const near = Math.ceil(cycle * 1.5);
  for (let u = -near; u <= near; u++) { const x = sound(Math.round(middle) + u) * Math.exp(-2 * (u / cycle) ** 2); re += x * Math.cos(TAU * u / cycle); im -= x * Math.sin(TAU * u / cycle); }
  let shift = number * apart / wave - Math.atan2(im, re) / TAU;
  shift = (shift - Math.round(shift)) * cycle;
  // Everything that isn't near this pitch is filtered out.
  const wide = .2251 * cycle, reach = Math.ceil(wide * 4), out = new Float32Array(apart * 2 + 1);
  let power = 0;
  for (let i = 0; i < out.length; i++) {
    const at = middle + shift + (i - apart) / wave * cycle, first = Math.round(at) - reach;
    let sum = 0;
    for (let k = first; k <= first + reach * 2; k++) { const u = ((k - at) / wide) ** 2; sum += sound(k) * (1 - u) * Math.exp(-u / 2); }
    out[i] = sum; power += sum * sum;
  }
  // All pieces are equally high, and fade over into each other.
  const scale = Math.SQRT1_2 / Math.max(1e-9, Math.sqrt(power / out.length));
  for (let i = 0; i < out.length; i++) out[i] *= scale * (.5 + .5 * Math.cos(Math.PI * (i - apart) / apart));
  return out;
}

const RING = [.12, .11, .08];             // seconds the waves of the bass, mids and highs take to lose two thirds
/** How high the waves of the three bands are, 0–1, at the rate of the levels. They
 * swell with the sound, die away a little slower than it does, so that a short beat
 * shows as more than a single wave, and use the whole range of the mix. */
const heightsOf = A => once(A, 'wave-heights', () => {
  const count = A.levels.length / BANDS, out = new Float32Array(count * BANDS), sorted = new Uint8Array(count);
  for (let band = 0; band < BANDS; band++) {
    const keep = Math.exp(-1 / RING[band] / A.levelRate), level = i => A.levels[Math.max(0, Math.min(count - 1, i)) * BANDS + band];
    for (let i = 0; i < count; i++) sorted[i] = level(i);
    sorted.sort();
    const quiet = .8 * sorted[Math.floor(count * .2)], range = Math.max(24, sorted[Math.floor((count - 1) * .98)] - quiet);
    let height = 0;
    for (let i = 0; i < count; i++) {
      const now = (level(i - 2) + 2 * level(i - 1) + 3 * level(i) + 2 * level(i + 1) + level(i + 2)) / 9;
      out[i * BANDS + band] = height = Math.max(clamp((now - quiet) / range) ** 1.25, height * keep);
    }
  }
  return out;
});
/** The same for a part of the sound at a time. */
function heightOf(A, part, time) {
  const list = heightsOf(A), x = clamp(time * A.levelRate, 0, list.length / BANDS - 1), i = Math.min(list.length / BANDS - 2, Math.floor(x)), at = part / (PITCHES - 1) * (BANDS - 1), band = Math.min(BANDS - 2, Math.floor(at));
  if (i < 0) return 0;
  const of = k => list[i * BANDS + k] + (list[(i + 1) * BANDS + k] - list[i * BANDS + k]) * (x - i);
  return of(band) + (of(band + 1) - of(band)) * (at - band);
}

/** The waves of the last `seconds`, newest first, one part after another. `past` is how
 * far the present lies behind the first point: points stay with the sound they show. */
export function createWaveform() {
  let track = null, pace = 0, pieces = new Map();
  const values = new Float32Array((ACROSS + 3) * PITCHES);
  return {
    values,
    at(A, time, seconds) {
      const rate = ACROSS / seconds, newest = Math.ceil(time * rate), oldest = newest - ACROSS - 2, used = new Map();
      if (A !== track || pace !== rate) { track = A; pace = rate; pieces = new Map(); }
      values.fill(0);
      PARTS.forEach((part, p) => {
        for (let number = Math.floor(oldest / part.apart); number <= Math.ceil(newest / part.apart); number++) {
          const key = number * PITCHES + p, piece = pieces.get(key) || pieceOf(A, part, number, number * part.apart / rate), start = (number - 1) * part.apart;
          used.set(key, piece);
          for (let i = Math.max(0, oldest - start); i < piece.length && start + i <= newest; i++) values[p * (ACROSS + 3) + newest - start - i] += piece[i];
        }
        for (let i = 0; i < ACROSS + 3; i++) { const then = (newest - i) / rate; values[p * (ACROSS + 3) + i] *= then < 0 || then > A.duration ? 0 : heightOf(A, p, then); }
      });
      pieces = used;                       // what has left the picture is forgotten
      return { values, past: newest - time * rate };
    },
  };
}
