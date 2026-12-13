import { GRID_ROWS, GRID_FLOOR_DB, byteToDb } from '../suite-analysis-core.js';

/** Adjustable rise / fall response, reconstructed from track time
 * so seeking, paused redraws and offline exports all follow the same response.
 * Two cached 2 s blocks bound storage; eight time constants of warmup leave
 * < .04 dB of error, even at the longest rise or fall setting. */
export function createDensitySpectrum(A, { riseMs = 40, fallMs = 200 } = {}) {
  const blockFrames = Math.round(A.frameRate * 2), blocks = new Map();
  const warmupFrames = Math.ceil(A.frameRate * 8 * Math.max(riseMs, fallMs) / 1000);
  const attack = riseMs > 0 ? 1 - Math.exp(-1000 / (A.frameRate * riseMs)) : 1;
  const release = fallMs > 0 ? 1 - Math.exp(-1000 / (A.frameRate * fallMs)) : 1;

  function frameAt(frame) {
    const start = Math.floor(frame / blockFrames) * blockFrames;
    let block = blocks.get(start);
    if (!block) {
      const end = Math.min(A.frames, start + blockFrames);
      block = new Float32Array((end - start) * GRID_ROWS);
      const levels = new Float64Array(GRID_ROWS).fill(GRID_FLOOR_DB);
      for (let index = Math.max(0, start - warmupFrames); index < end; index++) {
        const base = index * GRID_ROWS;
        for (let row = 0; row < GRID_ROWS; row++) {
          const target = byteToDb(A.grid[base + row]);
          levels[row] += (target - levels[row]) * (target > levels[row] ? attack : release);
        }
        if (index >= start) block.set(levels, (index - start) * GRID_ROWS);
      }
      blocks.set(start, block);
      while (blocks.size > 2) blocks.delete(blocks.keys().next().value);
    }
    const offset = (frame - start) * GRID_ROWS;
    return block.subarray(offset, offset + GRID_ROWS);
  }

  return (time, out) => {
    const position = Math.max(0, Math.min(A.frames - 1, time * A.frameRate));
    const frame = Math.floor(position), t = position - frame;
    const before = frameAt(frame), after = frameAt(Math.min(A.frames - 1, frame + 1));
    for (let row = 0; row < GRID_ROWS; row++) out[row] = before[row] + (after[row] - before[row]) * t;
    return out;
  };
}

const tangent = (a, b) => a * b > 0 ? 2 * a * b / (a + b) : 0;

/** Monotone cubic interpolation rounds the log-frequency joins while retaining
 * every measured peak and keeping each segment within its endpoint levels. */
export function sampleDensityCurve(levels, out) {
  const last = levels.length - 1;
  for (let i = 0; i < out.length; i++) {
    const position = i / (out.length - 1) * last;
    const row = Math.min(last - 1, Math.floor(position)), t = position - row;
    const a = levels[row], b = levels[row + 1], delta = b - a;
    const m0 = tangent(row > 0 ? a - levels[row - 1] : delta, delta);
    const m1 = tangent(delta, row + 1 < last ? levels[row + 2] - b : delta);
    const t2 = t * t, t3 = t2 * t;
    const value = (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * m0
      + (-2 * t3 + 3 * t2) * b + (t3 - t2) * m1;
    out[i] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), value));
  }
  return out;
}
