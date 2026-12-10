// Orbit Atlas — each band as a rotating phasor, plus the bass pitch track.
import { ORBIT_BANDS, orbitAt } from '../suite-analysis-core.js';
import { clamp, fftOf, noteOf, toDb, minus } from '../suite-dsp.js';
import { remember, once, readTime } from '../suite-model.js';
import { WHITE } from '../suite-painter.js';
import { LEFT, RIGHT } from '../suite-draw.js';

const COLORS = ['low', 'mid', 'high'];
const SQUARE = { x: LEFT, y: 150, size: 300, pitch: 385 };
const TRACK = { x: 1318, y: 150, w: 487, h: 330, seconds: 8, low: 30, high: 160 };
const RANGE_DB = 30, FULL = SQUARE.size / 2 * .84, STEPS = 12;
const NOTES = [28, 33, 38, 43, 48];           // E1 A1 D2 G2 C3
const pitchY = hz => TRACK.y + TRACK.h * (1 - Math.log(hz / TRACK.low) / Math.log(TRACK.high / TRACK.low));

/** Analytic signal of one band around `time`, kept for the frames that repeat it. */
function orbit(A, time, index) {
  const key = `orbit:${index}:${Math.round(time * 480)}`;
  return A.cache.get(key) || remember(A, key, orbitAt(A.left, A.right, A.sampleRate, time, ORBIT_BANDS[index]));
}

// Bass pitch per frame: the strongest spectral peak between 35 and 160 Hz in a
// 171 ms window, refined between bins. Computed on demand and kept.
const PITCH_SIZE = 8192, pitchRe = new Float64Array(PITCH_SIZE), pitchIm = new Float64Array(PITCH_SIZE);
function bassPitch(A, frame) {
  const store = once(A, 'bassPitch', () => new Float32Array(A.frames).fill(-1));
  if (store[frame] >= 0) return store[frame];
  const fft = fftOf(PITCH_SIZE), binHz = A.sampleRate / PITCH_SIZE, { left, right, length } = A;
  const start = Math.round(frame / A.frameRate * A.sampleRate) - PITCH_SIZE / 2;
  for (let i = 0; i < PITCH_SIZE; i++) {
    const sample = start + i;
    pitchRe[i] = sample >= 0 && sample < length ? (left[sample] + right[sample]) * .5 * fft.window[i] : 0;
    pitchIm[i] = 0;
  }
  fft.forward(pitchRe, pitchIm);
  const power = bin => pitchRe[bin] * pitchRe[bin] + pitchIm[bin] * pitchIm[bin] + 1e-30;
  let best = 0, bestPower = 0;
  for (let bin = Math.ceil(35 / binHz); bin <= Math.floor(160 / binHz); bin++) {
    const value = power(bin);
    if (value > bestPower && value >= power(bin - 1) && value >= power(bin + 1)) { best = bin; bestPower = value; }
  }
  if (!best) return store[frame] = 0;
  const below = Math.log(power(best - 1)), centre = Math.log(bestPower), above = Math.log(power(best + 1));
  return store[frame] = (best + clamp(.5 * (below - above) / (below - 2 * centre + above), -.5, .5)) * binHz;
}

export default {
  id: 'orbit', name: 'Orbit Atlas', meta: 'PHASOR STUDY', overviewNumber: 3,
  create({ draw: d }) {
    const xs = new Float32Array(4096), ys = new Float32Array(4096);
    let info = {};

    function update({ A, time }) {
      if (!A) return info = { idle: true };
      const read = readTime(time);
      // Strength: how close the low band is to its loud level, over 24 dB.
      const strengthAt = frame => clamp((A.bandDb[0][frame] - A.bassDb + 24) / 24);
      const readouts = ORBIT_BANDS.map((band, index) => {
        const sample = orbit(A, read, index), hz = Math.abs(sample.hz);
        const quiet = sample.level < 10 ** (A.orbitDb[index] / 20) * .02;
        return { rotation: quiet ? '—' : hz >= 1000 ? (hz / 1000).toFixed(2) : hz.toFixed(1), unit: hz >= 1000 ? 'kHz' : 'Hz', level: minus(toDb(sample.level)) };
      });
      const readFrame = A.frameAt(read), hz = bassPitch(A, readFrame);
      const pitch = hz && strengthAt(readFrame) >= .3 ? { hz, note: noteOf(hz) } : null;
      info = { readouts, bassHz: pitch ? hz : null, references: [...A.orbitDb] };
      return { A, time, readouts, pitch, strengthAt };
    }

    function drawGuides(ctx, s) {
      const p = d.palette;
      d.header(ctx, 1, 'BAND ORBITS', LEFT, LEFT + SQUARE.pitch * 2 + SQUARE.size, 'ANALYTIC SIGNAL  ·  IN-PHASE × QUADRATURE  ·  RADIUS = LEVEL, 10 dB / RING');
      ORBIT_BANDS.forEach((band, index) => {
        const size = SQUARE.size, x0 = SQUARE.x + index * SQUARE.pitch, y0 = SQUARE.y, cx = x0 + size / 2, cy = y0 + size / 2;
        d.box(ctx, x0, y0, size, size, { alpha: .26 });
        d.rule(ctx, x0, cy, x0 + size, cy, { alpha: .14 });
        d.rule(ctx, cx, y0, cx, y0 + size, { alpha: .14 });
        // Radius is in decibels, 30 dB from the centre to the outer ring.
        [1, 2 / 3, 1 / 3].forEach((fraction, ring) => {
          d.ring(ctx, cx, cy, FULL * fraction, { alpha: ring ? .16 : .3, dash: ring ? [2, 4] : null });
          if (!s.idle) d.text(ctx, `${s.A.orbitDb[index] - ring * 10}`.replace('-', '−'), cx + 4, cy - FULL * fraction - 4, { size: 8.5, alpha: .8 });
        });
        d.text(ctx, band.name, x0 + 12, y0 + 22, { size: 13, color: p[COLORS[index]] });
        d.text(ctx, band.label, x0 + 12, y0 + 36, { size: 9.2 });
        d.text(ctx, 'dBFS', x0 + size - 10, y0 + 20, { size: 8.5, align: 'right', alpha: .8 });
        d.text(ctx, 'I', x0 + size - 10, cy - 6, { size: 9, align: 'right' });
        d.text(ctx, 'Q', cx + 6, y0 + size - 8, { size: 9 });
      });

      const { x, w } = TRACK;
      d.header(ctx, 2, 'BASS PITCH TRACK', 1265, RIGHT, 'STRONGEST PEAK  ·  35–160 Hz');
      d.timeAxis(ctx, TRACK, TRACK.seconds, { ticks: 4 });
      for (const midi of NOTES) {
        const hz = 440 * 2 ** ((midi - 69) / 12), note = noteOf(hz), gy = pitchY(hz);
        d.rule(ctx, x, gy, x + w, gy, { alpha: .15 });
        d.text(ctx, `${note.name}${note.octave}`, x - 12, gy + 1, { size: 10, align: 'right', color: p.text, alpha: .8 });
        d.text(ctx, hz.toFixed(0), x - 12, gy + 12, { size: 8.5, align: 'right' });
      }
    }

    const layers = [
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: s => s.idle ? 'idle' : s.A.orbitDb.join(), draw: drawGuides },
      {
        name: 'readouts', rect: [SQUARE.x - 4, SQUARE.y + SQUARE.size + 12, SQUARE.pitch * 2 + SQUARE.size + 8, 46], order: 'over',
        key: s => s.idle ? '' : s.readouts.map(item => `${item.rotation}${item.unit}${item.level}`).join(),
        draw(ctx, s) {
          ORBIT_BANDS.forEach((band, index) => {
            const x0 = SQUARE.x + index * SQUARE.pitch, y = SQUARE.y + SQUARE.size, item = s.idle ? { rotation: '—', unit: 'Hz', level: '—' } : s.readouts[index];
            d.text(ctx, item.rotation, x0, y + 34, { size: 22, color: d.palette.text });
            d.text(ctx, `${item.unit} · ROTATION`, x0, y + 52, { size: 9 });
            d.text(ctx, item.level, x0 + SQUARE.size, y + 34, { size: 22, align: 'right', color: d.palette[COLORS[index]] });
            d.text(ctx, 'dBFS · RADIUS', x0 + SQUARE.size, y + 52, { size: 9, align: 'right' });
          });
        },
      },
      {
        name: 'pitch', rect: [TRACK.x + TRACK.w - 220, TRACK.y + 4, 216, 50], order: 'over',
        key: s => s.idle ? '' : s.pitch ? `${s.pitch.hz.toFixed(1)}` : 'none',
        draw(ctx, s) {
          const x = TRACK.x + TRACK.w - 8, y = TRACK.y;
          if (s.idle) return;
          if (!s.pitch) { d.text(ctx, 'NO BASS', x, y + 24, { size: 10, align: 'right' }); return; }
          const { hz, note } = s.pitch;
          d.text(ctx, `${note.name}${note.octave}`, x, y + 30, { size: 26, align: 'right', color: d.palette.low });
          d.text(ctx, `${hz.toFixed(1)} Hz  ·  ${note.cents >= 0 ? '+' : '−'}${Math.abs(note.cents)} ¢`, x, y + 48, { size: 10, align: 'right', color: d.palette.text });
        },
      },
    ];

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const { A, time } = s, c = palette.rgb;
      ORBIT_BANDS.forEach((band, index) => {
        const color = c[COLORS[index]], size = SQUARE.size, x0 = SQUARE.x + index * SQUARE.pitch, y0 = SQUARE.y;
        const cx = x0 + size / 2, cy = y0 + size / 2, top = A.orbitDb[index];
        const live = orbit(A, time, index), count = Math.min(live.count, xs.length);
        for (let i = 0; i < count; i++) {
          const amplitude = Math.hypot(live.x[i], live.y[i]);
          const radius = amplitude > 0 ? clamp((toDb(amplitude) - top + RANGE_DB) / RANGE_DB, 0, 1.15) * FULL / amplitude : 0;
          xs[i] = cx + live.x[i] * radius; ys[i] = cy - live.y[i] * radius;
        }
        p.clip(x0 + 1, y0 + 1, size - 2, size - 2);
        // The trail brightens and thickens toward the present.
        for (let step = 0; step < STEPS; step++) {
          const from = Math.floor(step / STEPS * (count - 1)), to = Math.floor((step + 1) / STEPS * (count - 1)) + 1;
          const age = (step + 1) / STEPS, width = .8 + 1.1 * age;
          if (step >= STEPS - 3) { p.glow(true); p.polyline(xs, ys, from, to, width * 4.5, color, .1); p.glow(false); }
          p.polyline(xs, ys, from, to, width, color, .08 + .92 * age * age);
        }
        // Envelope ring at the current radius.
        const hx = xs[count - 1], hy = ys[count - 1];
        p.ring(cx, cy, Math.hypot(hx - cx, hy - cy), 1, color, .3);
        p.line(cx, cy, hx, hy, 1, color, .4);
        p.disk(hx, hy, 8, color, .22);
        p.disk(hx, hy, 3.2, color, 1);
        p.disk(hx, hy, 1.4, WHITE, 1);
        p.unclip();
      });

      const { x, y, w, h, seconds } = TRACK, start = time - seconds, xOf = t => x + (t - start) / seconds * w;
      const newest = A.frameAt(time), oldest = Math.max(0, A.frameAt(start));
      p.clip(x, y, w + 8, h);
      let previous = 0, previousX = 0, previousY = 0;
      for (let frame = oldest + (oldest & 1); frame <= newest; frame += 2) {
        const hz = bassPitch(A, frame), strength = s.strengthAt(frame);
        if (!hz || strength < .15) { previous = 0; continue; }
        const px = xOf(frame / A.frameRate), py = pitchY(hz), alpha = .15 + .85 * strength * strength, width = 1 + 3 * strength;
        // Join frames that hold the same note; a jump starts a new stroke.
        if (previous && Math.abs(Math.log2(hz / previous)) < 1 / 12) p.line(previousX, previousY, px, py, width, c.low, alpha, true);
        else p.disk(px, py, width / 2, c.low, alpha);
        previous = hz; previousX = px; previousY = py;
      }
      p.unclip();
      if (s.pitch) {
        const gy = pitchY(clamp(s.pitch.hz, TRACK.low, TRACK.high));
        p.dash(x, gy, x + w, gy, .75, c.low, .35, 3, 5);
        p.disk(x + w, gy, 7, c.low, .22);
        p.disk(x + w, gy, 3, c.low, 1);
      }
    }

    return { layers, update, paint, info: () => info };
  },
};
