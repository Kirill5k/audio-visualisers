// Density Atlas — where the signal spends its time, in frequency and in level.
import * as THREE from 'three';
import { GRID_ROWS, HISTOGRAM_BINS, hzRow, byteToDb } from '../suite-analysis-core.js';
import { clamp, toDb, minus } from '../suite-dsp.js';
import { readTime } from '../suite-model.js';
import { createDensitySpectrum, sampleDensityCurve } from './density-spectrum.js';
import { rgb } from '../suite-painter.js';
import { LEFT, RIGHT, AXIS_Y } from '../suite-draw.js';

const PLOT = { x: 175, y: 140, w: 1030, h: 350 };
const FLOOR_DB = -96, SECONDS = 4, COLUMNS = 480, CELLS = 175, GAMMA = .55;
const CURVE_POINTS = (GRID_ROWS - 1) * 4 + 1;
const HZ_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
const HIST = { x: 1300, y: 140, w: 505, h: 262 };
const BINS = HISTOGRAM_BINS, MIDDLE = (BINS - 1) / 2, STEP = HIST.h / BINS, REACH = HIST.w / 2 - 8, CENTRE = HIST.x + HIST.w / 2;
const FIRE = ['#000000', '#2d0c5f', '#e65019', '#fffff0'];
const LEGEND = { x: PLOT.x + PLOT.w - 250, y: PLOT.y + 20 };

const xOf = row => PLOT.x + row / (GRID_ROWS - 1) * PLOT.w;
const yOf = db => PLOT.y + clamp(db / FLOOR_DB) * PLOT.h;
const binY = bin => HIST.y + HIST.h - (bin + .5) * STEP;
const levelY = value => HIST.y + HIST.h / 2 - value * (HIST.h / 2 - STEP / 2);
const lengthOf = fraction => clamp((Math.log10(Math.max(fraction, 1e-9)) + 4) / 2.8) * REACH;   // 0.01% … 6%
const hex = ([r, g, b]) => `#${[r, g, b].map(value => Math.round(clamp(value) * 255).toString(16).padStart(2, '0')).join('')}`;

/** Colour stops for the heat map: the classic fire ramp, or one built from
 * the shared colour settings. */
function heatStops(settings, palette) {
  if (settings.heatColors !== 'palette') return FIRE;
  return ['#000000', hex(palette.rgb.high.map(value => value * .42)), palette.mid, palette.trace];
}

export default {
  id: 'density', name: 'Density Atlas', meta: 'STATISTICAL STUDY', overviewNumber: 3,
  create({ draw: d, charts, settings }) {
    // The persistence map is a small density texture, coloured in the shader.
    const cells = new Uint8Array(COLUMNS * CELLS), ramp = new Uint8Array(256 * 4), rampColors = new Float32Array(256 * 3);
    const densityTexture = new THREE.DataTexture(cells, COLUMNS, CELLS, THREE.RedFormat, THREE.UnsignedByteType);
    const rampTexture = new THREE.DataTexture(ramp, 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    for (const texture of [densityTexture, rampTexture]) {
      texture.minFilter = THREE.LinearFilter; texture.magFilter = THREE.LinearFilter; texture.generateMipmaps = false;
      texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { uDensity: { value: densityTexture }, uRamp: { value: rampTexture } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // Written in display space, like the rest of the suite's geometry.
      fragmentShader: `uniform sampler2D uDensity; uniform sampler2D uRamp; varying vec2 vUv;
        void main() { float heat = texture2D(uDensity, vUv).r; gl_FragColor = vec4(texture2D(uRamp, vec2(heat * .99609375 + .001953125, .5)).rgb, 1.0); }`,
      depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    });
    const heat = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    heat.position.set(PLOT.x + PLOT.w / 2, PLOT.y + PLOT.h / 2, 0);
    heat.scale.set(PLOT.w, PLOT.h, 1);
    heat.renderOrder = 2;
    heat.frustumCulled = false;
    charts.add(heat);

    const density = new Float32Array(COLUMNS * CELLS), cellOf = new Float32Array(COLUMNS), hold = new Float32Array(GRID_ROWS);
    const xs = new Float32Array(CURVE_POINTS), ys = new Float32Array(CURVE_POINTS);
    const spectrum = new Float32Array(GRID_ROWS), maximum = new Float32Array(GRID_ROWS);
    const left = new Float32Array(BINS), right = new Float32Array(BINS), spare = [new Float32Array(BINS), new Float32Array(BINS)];
    let stops = [], stopsKey = '', info = {}, reading = { key: '' };
    let spectrumModel = null, spectrumAt = null, spectrumTiming = '';

    function updateRamp(palette) {
      const next = heatStops(settings, palette), key = next.join();
      if (key === stopsKey) return;
      stopsKey = key; stops = next;
      const colours = next.map(rgb);
      for (let i = 0; i < 256; i++) {
        const position = i / 255 * (colours.length - 1), index = Math.min(colours.length - 2, Math.floor(position)), t = position - index;
        for (let channel = 0; channel < 3; channel++) {
          const value = colours[index][channel] + (colours[index + 1][channel] - colours[index][channel]) * t;
          rampColors[i * 3 + channel] = value; ramp[i * 4 + channel] = Math.round(value * 255);
        }
        ramp[i * 4 + 3] = 255;
      }
      rampTexture.needsUpdate = true;
    }

    /** Sample-value histogram of the 250 ms ending at `time`, per channel. */
    function histogram(A, time, outLeft, outRight) {
      outLeft.fill(0); outRight.fill(0);
      const to = Math.min(A.length, Math.round(time * A.sampleRate)), from = Math.max(0, to - Math.round(A.sampleRate * .25));
      const scale = MIDDLE / A.peak, ceiling = A.peak * .891, L = A.left, R = A.right;
      let peak = 0, square = 0, pinned = 0;
      for (let i = from; i < to; i++) {
        const l = L[i], r = R[i];
        outLeft[Math.round(clamp(l * scale + MIDDLE, 0, BINS - 1))]++;
        outRight[Math.round(clamp(r * scale + MIDDLE, 0, BINS - 1))]++;
        const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
        if (al > peak) peak = al;
        if (ar > peak) peak = ar;
        if (al > ceiling) pinned++;
        if (ar > ceiling) pinned++;
        square += l * l + r * r;
      }
      const count = Math.max(0, to - from), rms = Math.sqrt(square / Math.max(1, count * 2));
      return { count, peakDb: toDb(peak), rmsDb: toDb(rms), crest: toDb(peak) - toDb(rms), pinned: pinned / Math.max(1, count * 2) * 100 };
    }

    // Every spectrum of the last four seconds is drawn into the density buffer,
    // newer ones weighing more. Bright = the spectrum is there most of the time.
    function persistence(A, time) {
      density.fill(0); hold.fill(0);
      const newest = A.frameAt(time), frames = SECONDS * A.frameRate, grid = A.grid;
      let total = 0;
      for (let age = 0; age < frames; age++) {
        const frame = newest - age;
        if (frame < 0) break;
        const weight = 1 - age / frames, base = frame * GRID_ROWS;
        total += weight;
        for (let column = 0; column < COLUMNS; column++) {
          const position = column / (COLUMNS - 1) * (GRID_ROWS - 1), row = Math.min(GRID_ROWS - 2, Math.floor(position)), t = position - row;
          const value = grid[base + row] + (grid[base + row + 1] - grid[base + row]) * t;
          cellOf[column] = clamp(byteToDb(value) / FLOOR_DB) * (CELLS - 1);
        }
        for (let column = 0; column < COLUMNS; column++) {
          const here = cellOf[column], next = cellOf[Math.min(COLUMNS - 1, column + 1)];
          const from = Math.round(Math.min(here, next)), to = Math.round(Math.max(here, next));
          for (let cell = from; cell <= to; cell++) density[cell * COLUMNS + column] += weight;
        }
        for (let row = 0; row < GRID_ROWS; row++) if (grid[base + row] > hold[row]) hold[row] = grid[base + row];
      }
      // A cell lit by a quarter of the window already reads as fully hot.
      const gain = 4 / Math.max(total, 1e-6);
      for (let i = 0; i < density.length; i++) {
        const value = density[i] * gain;
        cells[i] = value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value ** GAMMA * 255);
      }
      densityTexture.needsUpdate = true;
    }

    function update({ A, time, palette }) {
      updateRamp(palette);
      const timing = `${settings.spectrumRise}:${settings.spectrumFall}`;
      if (spectrumModel !== A || spectrumTiming !== timing) {
        spectrumModel = A;
        spectrumTiming = timing;
        spectrumAt = A ? createDensitySpectrum(A, { riseMs: settings.spectrumRise, fallMs: settings.spectrumFall }) : null;
      }
      if (!A) {
        if (!info.idle) { cells.fill(0); densityTexture.needsUpdate = true; }
        return info = { idle: true, stopsKey };
      }
      persistence(A, time);
      spectrumAt(time, spectrum);
      const live = histogram(A, time, left, right);
      const read = readTime(time), key = `${read}`;
      if (reading.key !== key || reading.A !== A) reading = { A, key, ...histogram(A, read, spare[0], spare[1]) };
      info = { heat: settings.heatColors === 'palette' ? 'palette' : 'fire', pinned: reading.pinned, crest: reading.crest, rmsDb: reading.rmsDb, peakDb: reading.peakDb };
      return { A, time, live, reading, stopsKey };
    }

    function drawGuides(ctx) {
      const p = d.palette, { x, y, w, h } = PLOT;
      d.header(ctx, 1, 'PERSISTENCE SPECTRUM', LEFT, 1205, 'TIME SPENT AT EACH LEVEL  ·  LAST 4 SECONDS  ·  1/24 OCTAVE');
      for (const db of [0, -24, -48, -72, -96]) {
        d.rule(ctx, x, yOf(db), x + w, yOf(db), { alpha: .16 });
        d.text(ctx, `${db}`.replace('-', '−'), x - 12, yOf(db) + 4, { size: 10, align: 'right' });
      }
      d.text(ctx, 'dBFS', x - 12, y - 10, { size: 9, align: 'right' });
      for (const hz of HZ_TICKS) {
        const gx = xOf(hzRow(hz));
        d.rule(ctx, gx, y, gx, y + h, { alpha: .13 });
        d.text(ctx, hz >= 1000 ? `${hz / 1000}k` : `${hz}`, gx, AXIS_Y, { size: 11, align: hz === 20 ? 'left' : 'center' });
      }
      d.text(ctx, 'Hz', x + w, AXIS_Y, { size: 11, align: 'right' });

      const g = HIST;
      d.header(ctx, 2, 'AMPLITUDE DENSITY', 1265, RIGHT, 'SAMPLE VALUES  ·  LAST 250 ms  ·  LOG SCALE');
      for (const [value, label] of [[1, '+FS'], [.5, '+½'], [0, '0'], [-.5, '−½'], [-1, '−FS']]) {
        d.rule(ctx, g.x, levelY(value), g.x + g.w, levelY(value), { alpha: value === 0 ? .26 : .13 });
        d.text(ctx, label, g.x - 12, levelY(value) + 4, { size: 10, align: 'right' });
      }
      d.rule(ctx, CENTRE, g.y, CENTRE, g.y + g.h, { alpha: .3 });
      d.text(ctx, 'L', CENTRE - 12, g.y - 8, { size: 10, align: 'right', color: p.text });
      d.text(ctx, 'R', CENTRE + 12, g.y - 8, { size: 10, color: p.text });
      d.text(ctx, '← MORE OFTEN', g.x, g.y - 8, { size: 9 });
      d.text(ctx, 'MORE OFTEN →', g.x + g.w, g.y - 8, { size: 9, align: 'right' });
      d.text(ctx, 'OUTLINE = WHOLE TRACK', g.x + g.w, g.y + g.h + 16, { size: 9, align: 'right' });
      d.text(ctx, 'BARS = LAST 250 ms', g.x, g.y + g.h + 16, { size: 9 });
    }

    function drawLegend(ctx) {
      const p = d.palette, { x, y } = LEGEND;
      if (!d.labels) return;
      d.stroke(ctx, x, y - 4, x + 22, y - 4, { color: p.trace, alpha: 1, width: settings.spectrumWidth });
      d.text(ctx, 'LIVE', x + 28, y, { size: 9, color: p.text });
      d.stroke(ctx, x + 64, y - 4, x + 86, y - 4, { color: p.mid, alpha: .9, width: settings.spectrumWidth });
      d.text(ctx, 'MAX', x + 92, y, { size: 9, color: p.text });
      const gradient = ctx.createLinearGradient(x + 130, 0, x + 190, 0);
      stops.forEach((stop, index) => gradient.addColorStop(index / (stops.length - 1), stop));
      ctx.fillStyle = gradient; ctx.fillRect(x + 130, y - 8, 60, 7);
      ctx.strokeStyle = p.guides; ctx.globalAlpha = .4; ctx.lineWidth = .75; ctx.strokeRect(x + 130, y - 8, 60, 7); ctx.globalAlpha = 1;
      d.text(ctx, 'RARE → OFTEN', x + 240, y, { size: 9, align: 'right', color: p.text });
    }

    const layers = [
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: () => '', draw: drawGuides },
      { name: 'legend', rect: [LEGEND.x - 4, LEGEND.y - 12, 250, 18], order: 'over', key: s => `${s.stopsKey}:${settings.spectrumWidth}`, draw: drawLegend },
      {
        name: 'limit', rect: [HIST.x + HIST.w - 60, levelY(.891) + 3, 62, 14], order: 'over', key: () => '',
        draw(ctx) { d.text(ctx, '−1 dB', HIST.x + HIST.w, levelY(.891) + 13, { size: 9, align: 'right', color: d.palette.mid }); },
      },
      {
        name: 'tiles', rect: [1245, 424, 565, 80], order: 'over', key: s => s.idle ? '' : s.reading.key,
        draw(ctx, s) {
          const r = s.idle ? null : s.reading;
          d.tiles(ctx, [
            ['TOP 1 dB', r ? r.pinned.toFixed(1) : '—', '% OF SAMPLES', d.palette.mid],
            ['CREST', r ? r.crest.toFixed(1) : '—', 'dB · PEAK / RMS'],
            ['RMS', r ? minus(r.rmsDb) : '—', 'dBFS'],
            ['PEAK', r ? minus(r.peakDb) : '—', 'dBFS'],
          ], 1265, 135);
        },
      },
    ];

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const { A, live } = s, c = palette.rgb;
      p.clip(PLOT.x, PLOT.y, PLOT.w, PLOT.h);
      for (let row = 0; row < GRID_ROWS; row++) maximum[row] = byteToDb(hold[row]);
      sampleDensityCurve(maximum, ys);
      for (let i = 0; i < CURVE_POINTS; i++) { xs[i] = xOf(i / (CURVE_POINTS - 1) * (GRID_ROWS - 1)); ys[i] = yOf(ys[i]); }
      p.polyline(xs, ys, 0, CURVE_POINTS, settings.spectrumWidth, c.mid, .75);
      sampleDensityCurve(spectrum, ys);
      for (let i = 0; i < CURVE_POINTS; i++) ys[i] = yOf(ys[i]);
      p.polyline(xs, ys, 0, CURVE_POINTS, settings.spectrumWidth, c.trace, .95);
      p.unclip();

      // One band per bin, coloured on the same ramp as the persistence spectrum.
      const tint = [0, 0, 0], total = Math.max(1, live.count);
      const bar = (from, length, bin) => {
        if (length <= 0) return;
        const index = Math.round(clamp(.3 + .7 * length / REACH) * 255) * 3;
        tint[0] = rampColors[index]; tint[1] = rampColors[index + 1]; tint[2] = rampColors[index + 2];
        p.rect(from, binY(bin) - STEP * .52, length, STEP * 1.04, tint, 1);
      };
      for (let bin = 0; bin < BINS; bin++) {
        const l = lengthOf(left[bin] / total), r = lengthOf(right[bin] / total);
        bar(CENTRE - 2 - l, l, bin); bar(CENTRE + 2, r, bin);
      }
      // The top decibel, where a limiter would pile samples up.
      for (const side of [-1, 1]) p.dash(HIST.x, levelY(side * .891), HIST.x + HIST.w, levelY(side * .891), .75, c.mid, .7, 2, 5);
      // Whole-track outline.
      for (const side of [-1, 1]) {
        for (let bin = 0; bin < BINS; bin++) { xs[bin] = CENTRE + side * (1 + lengthOf(A.shape[bin])); ys[bin] = binY(bin); }
        p.polyline(xs, ys, 0, BINS, 1, c.trace, .5);
      }
    }

    function dispose() {
      charts.remove(heat);
      heat.geometry.dispose(); material.dispose(); densityTexture.dispose(); rampTexture.dispose();
    }

    return { layers, update, paint, dispose, info: () => info };
  },
};
