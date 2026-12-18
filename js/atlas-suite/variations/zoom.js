// Zoom Atlas — the same waveform at four scales, each strip a magnification of
// the bracket in the strip below, down to the Track Overview.
import { clamp, lowerBound, minus } from '../suite-dsp.js';
import { readTime } from '../suite-model.js';
import { zoomTiming, beatPage, phrasePage } from '../zoom-model.js';
import { BLACK } from '../suite-painter.js';
import { LEFT, RIGHT } from '../suite-draw.js';
import { OVERVIEW_BOX } from '../suite-scene.js';

const X = 275, WIDTH = Math.round(RIGHT) - X, HEIGHT = 90;
const CYCLE = { top: 104 }, BEAT = { top: 236 }, PHRASE = { top: 368 };
const STRIPS = [[1, 'CYCLE', CYCLE, 'LOW-BAND PITCH'], [2, 'BEAT', BEAT, 'WINDOW PEAK'], [3, 'PHRASE', PHRASE, 'CREST · PEAK / RMS']];
// The Track Overview's bars: 2.3 px wide on a 2.85 px pitch, baseline 27% up.
const BAR = 2.3, PITCH = 2.85, BASELINE = .27;
const MAX_CYCLE = 8192;

/** Bar pitch and width in whole device pixels, so thin bars never beat against
 * the pixel grid whatever size the frame is shown or exported at. */
function barGrid(scale) {
  const pitch = Math.max(3, Math.round(PITCH * scale)), bar = pitch - Math.max(1, Math.round((PITCH - BAR) * scale));
  return { scale, pitch, bar, origin: Math.round(X * scale), count: Math.max(1, Math.floor(WIDTH * scale / pitch)) };
}

export default {
  id: 'zoom', name: 'Zoom Atlas', meta: 'SCALE STUDY', overviewNumber: 4,
  create({ draw: d, settings }) {
    const xs = new Float32Array(MAX_CYCLE), ys = new Float32Array(MAX_CYCLE);
    let info = {};

    function update({ A, time, scale }) {
      const timing = zoomTiming(settings, time);
      if (!A) return info = { idle: true, ...timing };
      // Free timing locks CYCLE to the bass; BPM sync pages it on the same
      // absolute beat grid as BEAT and PHRASE.
      const cycles = A.cycles, latest = lowerBound(cycles.time, time + 1e-6) - 1;
      const locked = latest >= 0 && time - cycles.time[latest] < .06;
      const end = timing.synced ? timing.cycleEnd : locked ? cycles.time[latest] : time;
      const start = timing.synced ? timing.cycleStart : end - timing.cycleSpan;
      const period = locked && latest > 0 ? cycles.time[latest] - cycles.time[latest - 1] : 0;
      const readIndex = lowerBound(cycles.time, readTime(time) + 1e-6) - 1;
      const beat = beatPage(A, timing.beatStart, timing.beatSpan, WIDTH);
      const grid = barGrid(scale), phrase = phrasePage(A, timing.phraseStart, timing.phraseSpan, grid.count);
      const magnification = A.duration / timing.phraseSpan;
      const s = {
        ...timing, A, time, start, end, grid, beat, phrase,
        dimension: !timing.synced && period > 0 && period < timing.cycleSpan ? { x: X + WIDTH * (1 - period / timing.cycleSpan), label: `${(period * 1000).toFixed(1)} ms` } : null,
        pitch: readIndex >= 0 && locked ? `${cycles.frequency[readIndex].toFixed(1)} Hz` : '—',
        beatPeak: `${minus(beat.peakDb)} dBFS`, crest: `${phrase.crest.toFixed(1)} dB`,
        magnification: `×${magnification >= 10 ? magnification.toFixed(0) : magnification.toFixed(1)}`,
      };
      info = { ...timing, cycleStart: start, cycleEnd: end, locked, pitch: s.pitch, beatPeak: s.beatPeak, crest: s.crest, bars: grid.count, barPitch: grid.pitch, period: period || null };
      return s;
    }

    function drawGuides(ctx, s) {
      const duration = span => span < 1 ? `${+(span * 1000).toFixed(2)} ms` : `${+span.toFixed(2)} s`;
      const spans = s.synced
        ? [`1/16 beat · ${duration(s.cycleSpan)}`, `1 beat · ${duration(s.beatSpan)}`, `16 beats · ${duration(s.phraseSpan)}`]
        : ['30 ms  ·  ×20', '600 ms  ·  ×20', `12 s  ·  ${s.idle ? '—' : s.magnification}`];
      STRIPS.forEach(([number, name, strip, label], index) => {
        d.box(ctx, X, strip.top, WIDTH, HEIGHT, { alpha: .22 });
        d.rule(ctx, X, strip.top + HEIGHT / 2, X + WIDTH, strip.top + HEIGHT / 2, { alpha: .2 });
        if (settings.headers !== false) {
          d.text(ctx, `${settings.sectionNumbers === false ? '' : `0${number}   `}${name}`, LEFT, strip.top + 17, { size: 18, color: d.palette.text });
        }
        d.text(ctx, spans[index], LEFT, strip.top + 40, { size: 10 });
        d.text(ctx, label, LEFT, strip.top + 84, { size: 9 });
      });
    }

    const layers = [
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: s => `${s.synced}|${s.cycleSpan}|${s.idle ? 'idle' : s.magnification}`, draw: drawGuides },
      {
        name: 'values', rect: [LEFT - 4, CYCLE.top + 50, X - LEFT - 6, PHRASE.top - CYCLE.top + 24], order: 'over',
        key: s => s.idle ? '' : `${s.pitch}|${s.beatPeak}|${s.crest}`,
        draw(ctx, s) {
          const values = s.idle ? ['—', '—', '—'] : [s.pitch, s.beatPeak, s.crest];
          STRIPS.forEach(([, , strip], index) => d.text(ctx, values[index], LEFT, strip.top + 68, { size: 18, color: index ? d.palette.text : d.palette.low }));
        },
      },
      {
        name: 'dimension', rect: [X, CYCLE.top + HEIGHT - 26, WIDTH, 15], order: 'over',
        key: s => s.dimension ? `${Math.round(s.dimension.x * 2)}|${s.dimension.label}` : '',
        draw(ctx, s) { if (s.dimension) d.text(ctx, s.dimension.label, s.dimension.x + 8, CYCLE.top + HEIGHT - 15, { size: 10, color: d.palette.low }); },
      },
    ];

    /** Bracket over [x0, x1] of a strip and the cone opening to the strip above. */
    function magnifier(p, c, x0, x1, top, aboveBottom, height) {
      const y = top - 6, left = X, right = X + WIDTH, from = aboveBottom + 5;
      p.rect(x0, top, x1 - x0, height, c.trace, .075);
      p.fade(left, from, right, from, x1, y, x0, y, c.trace, .015 + .085 * 5 / (y - aboveBottom), .10);
      p.line(left, from, x0, y, .75, c.guides, .5);
      p.line(right, from, x1, y, .75, c.guides, .5);
      p.line(x0 - .7, y, x1 + .7, y, 1.4, c.trace, 1);
      p.line(x0, y, x0, y + 5, 1.4, c.trace, 1);
      p.line(x1, y, x1, y + 5, 1.4, c.trace, 1);
    }
    const playhead = (p, c, x, top) => p.line(x, top - 2, x, top + HEIGHT + 2, 1.2, c.trace, .95);

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const { A, time, start, end, beat, phrase, grid } = s, c = palette.rgb, sr = A.sampleRate, gain = HEIGHT / 2 * .9 / A.peak;
      const { left, right, length } = A;

      // 01 CYCLE
      const mid = CYCLE.top + HEIGHT / 2, samples = Math.max(2, Math.round(s.cycleSpan * sr)), count = Math.min(MAX_CYCLE, samples), first = Math.round(start * sr);
      for (let i = 0; i < count; i++) {
        const sample = first + Math.round(i * (samples - 1) / (count - 1));
        xs[i] = X + i / (count - 1) * WIDTH;
        ys[i] = mid - (sample >= 0 && sample < length ? (left[sample] + right[sample]) * .5 : 0) * gain;
      }
      p.clip(X, CYCLE.top, WIDTH, HEIGHT);
      p.area(xs, ys, 0, count, mid, c.trace, .1);
      p.glow(true); p.polyline(xs, ys, 0, count, 1.6 * 4.5, c.trace, .08); p.glow(false);
      p.polyline(xs, ys, 0, count, 1.6, c.trace, 1);
      p.unclip();
      if (s.synced) playhead(p, c, X + clamp((time - start) / s.cycleSpan) * WIDTH, CYCLE.top);
      if (s.dimension) {
        // Dimension line across the last complete bass cycle.
        const a = s.dimension.x, y = CYCLE.top + HEIGHT - 9;
        p.dash(a, CYCLE.top, a, CYCLE.top + HEIGHT, .75, c.low, .5, 2, 4);
        p.line(a, y, X + WIDTH, y, 1, c.low, .9);
      }

      // 02 BEAT: the bracket selects the CYCLE window.
      const beatX = t => X + clamp((t - s.beatStart) / s.beatSpan) * WIDTH, beatMid = BEAT.top + HEIGHT / 2, beatNow = beatX(time);
      magnifier(p, c, beatX(start), Math.max(beatX(start) + 2, beatX(end)), BEAT.top, CYCLE.top + HEIGHT, HEIGHT);
      const split = Math.floor(beatNow - X);
      for (let column = 0; column < WIDTH; column++) {
        const played = column < split;
        p.rect(X + column, beatMid - beat.high[column] * gain, 1, Math.max(.8, (beat.high[column] - beat.low[column]) * gain), played ? c.played : c.overview, played ? 1 : .5);
      }
      playhead(p, c, beatNow, BEAT.top);

      // 03 PHRASE: the bracket is the BEAT page. Bars sit on whole device
      // pixels, like the Track Overview's.
      const phraseX = t => X + clamp((t - s.phraseStart) / s.phraseSpan) * WIDTH, phraseNow = phraseX(time);
      magnifier(p, c, phraseX(s.beatStart), phraseX(s.beatStart + s.beatSpan), PHRASE.top, BEAT.top + HEIGHT, HEIGHT);
      const unit = 1 / grid.scale, middle = Math.round((PHRASE.top + HEIGHT / 2) * grid.scale), rise = gain * grid.scale;
      for (let bar = 0; bar < phrase.count; bar++) {
        const at = grid.origin + bar * grid.pitch, played = at + grid.bar / 2 < phraseNow * grid.scale;
        const peak = Math.round(phrase.peaks[bar] * rise), level = Math.max(1, Math.round(phrase.levels[bar] * rise));
        const color = played ? c.played : c.overview;
        p.rect(at * unit, (middle - peak) * unit, grid.bar * unit, peak * 2 * unit, color, played ? .34 : .2);
        p.rect(at * unit, (middle - level) * unit, grid.bar * unit, level * 2 * unit, color, played ? 1 : .62);
      }
      playhead(p, c, phraseNow, PHRASE.top);

      // 04 TRACK OVERVIEW: the bracket is the PHRASE page, over the upper bars.
      const o = OVERVIEW_BOX, overviewX = t => o.x + clamp(t / A.duration) * o.w, x0 = overviewX(s.phraseStart);
      magnifier(p, c, x0, Math.max(x0 + 2, overviewX(s.phraseStart + s.phraseSpan)), o.y - 1, PHRASE.top + HEIGHT, o.h * (1 - BASELINE) + 1);
      // The cone steps around the overview's own header text.
      if (settings.labels !== false) {
        if (settings.headers !== false && settings.zoomOverviewHeader !== false) p.rect(LEFT - 8, 560, settings.sectionNumbers === false ? 205 : 250, 30, BLACK, 1);
        p.rect(RIGHT - 82, 560, 90, 30, BLACK, 1);
      }
    }

    return { layers, update, paint, info: () => info };
  },
};
