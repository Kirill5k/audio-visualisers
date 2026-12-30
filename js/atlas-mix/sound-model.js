// The mix as notes, for pictures that show single ones: how loud each was in every
// part of a beat, measured against its own quiet and loud ends. Pure: no DOM, so
// Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { GRID_ROWS } from '../atlas-suite/suite-analysis-core.js';
import { gridOf, mixOf, oncePerMix } from './mix-grid.js';

export const NOTES = 48;                  // four rows of the analysis each, from 40 Hz to 10 kHz
export const PARTS = 2;                   // parts of a beat
export const LONG = 32;                   // parts that make four bars, for what lies far back
const FIRST_ROW = 24, ROWS = 4;

/** Loudest row of a note in one frame of the analysis, as a byte. */
function noteByte(A, frame, note) {
  const at = frame * GRID_ROWS + FIRST_ROW + note * ROWS, g = A.grid;
  return Math.max(g[at], g[at + 1], g[at + 2], g[at + 3]);
}

/** `cells` holds every note in each part of a beat and `long` its average over four
 * bars, both as bytes from its quiet end to its loud end. */
export const soundOf = (A, mix) => oncePerMix(A, mix, 'notes', () => {
  const grid = gridOf(A, mix), count = Math.ceil(grid.total * PARTS) + 1, sums = new Float32Array(count * NOTES), frames = new Uint16Array(count);
  for (let frame = 0; frame < A.frames; frame++) {
    const part = Math.min(count - 1, Math.floor(grid.beatAt(frame / A.frameRate) * PARTS)), at = part * NOTES;
    frames[part]++;
    for (let note = 0; note < NOTES; note++) sums[at + note] += noteByte(A, frame, note);
  }
  const low = new Float32Array(NOTES), range = new Float32Array(NOTES), cells = new Uint8Array(count * NOTES), column = new Float32Array(count);
  for (let note = 0; note < NOTES; note++) {
    for (let part = 0; part < count; part++) column[part] = sums[part * NOTES + note] /= Math.max(1, frames[part]);
    column.sort();
    low[note] = column[Math.floor(count * .12)];
    range[note] = Math.max(8, column[Math.min(count - 1, Math.floor(count * .985))] - low[note]);
    for (let part = 0; part < count; part++) cells[part * NOTES + note] = 255 * clamp((sums[part * NOTES + note] - low[note]) / range[note]);
  }
  const stretches = Math.ceil(count / LONG), long = new Uint8Array(stretches * NOTES);
  for (let k = 0; k < stretches; k++) for (let note = 0; note < NOTES; note++) {
    const from = k * LONG, to = Math.min(count, from + LONG);
    let sum = 0;
    for (let part = from; part < to; part++) sum += cells[part * NOTES + note];
    long[k * NOTES + note] = sum / (to - from);
  }
  /** Average of a note between two beats, 0–1. */
  function average(note, from, to) {
    const a = Math.max(0, Math.min(count - 1, Math.floor(from * PARTS))), b = Math.min(count, Math.max(a + 1, Math.round(to * PARTS)));
    let sum = 0;
    for (let part = a; part < b; part++) sum += cells[part * NOTES + note];
    return sum / 255 / (b - a);
  }
  return { grid, count, low, range, cells, long, average };
});

const EITHER_SIDE = 5;                    // frames, a tenth of a second
/** How loud every note is right now, 0 at its quiet end and 1 at its loud one,
 * averaged over a moment and with its neighbours so that nothing trembles. */
export function notesAt(A, sound, time, out = new Float32Array(NOTES)) {
  const middle = Math.min(A.frames - 1, time * A.frameRate), first = Math.max(0, Math.ceil(middle - EITHER_SIDE)), last = Math.min(A.frames - 1, Math.floor(middle + EITHER_SIDE));
  let weight = 0;
  out.fill(0);
  for (let frame = first; frame <= last; frame++) {
    const share = 1 - Math.abs(frame - middle) / (EITHER_SIDE + 1);
    weight += share;
    for (let note = 0; note < NOTES; note++) out[note] += share * noteByte(A, frame, note);
  }
  for (let note = 0; note < NOTES; note++) out[note] = weight ? clamp((out[note] / weight - sound.low[note]) / sound.range[note], 0, 1.15) : 0;
  for (let pass = 0; pass < 2; pass++) for (let note = 0, before = out[0]; note < NOTES; note++) {
    const here = out[note];
    out[note] = .5 * here + .25 * (before + out[Math.min(NOTES - 1, note + 1)]);
    before = here;
  }
  return out;
}
/** A value between two notes; pitch 0 is the lowest and 1 the highest. */
export function noteAt(notes, pitch) {
  const at = clamp(pitch) * (NOTES - 1), i = Math.min(NOTES - 2, Math.floor(at));
  return mixOf(notes[i], notes[i + 1], at - i);
}

export const MEMORY = 32, MARKS = 32;     // seconds a picture can look back, and how finely it knows them
/** Which part of a beat was playing 0 to MEMORY seconds ago. Below 0: none yet. */
export function partsBack(grid, time, out = new Float32Array(MARKS + 1)) {
  for (let i = 0; i <= MARKS; i++) { const at = time - i * MEMORY / MARKS; out[i] = PARTS * (at < 0 ? 2 * at : grid.beatAt(at)); }
  return out;
}
