// Zoom Atlas — the same waveform at four scales, each strip a magnification of
// the bracket in the strip below, down to the Track Overview.
import { clamp, lowerBound, toDb, minus } from '../suite-dsp.js';
import { remember, readTime } from '../suite-model.js';
import { BLACK } from '../suite-painter.js';
import { LEFT, RIGHT } from '../suite-draw.js';
import { OVERVIEW_BOX } from '../suite-scene.js';

const X = 275, WIDTH = Math.round(RIGHT) - X, HEIGHT = 90;
const CYCLE = { top: 104, span: .03 }, BEAT = { top: 236, span: .6 }, PHRASE = { top: 368, span: 12 };
const STRIPS = [[1, 'CYCLE', CYCLE, 'LOW-BAND PITCH'], [2, 'BEAT', BEAT, 'WINDOW PEAK'], [3, 'PHRASE', PHRASE, 'CREST · PEAK / RMS']];
// The Track Overview's bars: 2.3 px wide on a 2.85 px pitch, baseline 27% up.
const BAR = 2.3, PITCH = 2.85, BASELINE = .27;
const MAX_CYCLE = 8192;

/** Minimum and maximum per pixel column for one 600 ms page. */
function beatPage(A, page) {
  const key = `zoom:beat:${page}`, cached = A.cache.get(key);
  if (cached) return cached;
  const low = new Float32Array(WIDTH), high = new Float32Array(WIDTH), { left, right, length } = A;
  const first = page * BEAT.span * A.sampleRate, per = BEAT.span * A.sampleRate / WIDTH;
  let peak = 0;
  for (let column = 0; column < WIDTH; column++) {
    const a = Math.floor(first + column * per), b = Math.max(a + 1, Math.floor(first + (column + 1) * per));
    let minimum = 1, maximum = -1;
    for (let i = a; i < b && i < length; i++) { const value = (left[i] + right[i]) * .5; if (value < minimum) minimum = value; if (value > maximum) maximum = value; }
    if (minimum > maximum) minimum = maximum = 0;
    low[column] = minimum; high[column] = maximum;
    peak = Math.max(peak, -minimum, maximum);
  }
  return remember(A, key, { low, high, peakDb: toDb(peak) });
}

/** Peak and RMS per bar for one 12 s page. */
function phrasePage(A, page, count) {
  const key = `zoom:phrase:${page}:${count}`, cached = A.cache.get(key);
  if (cached) return cached;
  const peaks = new Float32Array(count), levels = new Float32Array(count), { left, right, length } = A;
  const first = page * PHRASE.span * A.sampleRate, per = PHRASE.span * A.sampleRate / count;
  let peak = 0, square = 0, samples = 0;
  for (let bar = 0; bar < count; bar++) {
    const a = Math.floor(first + bar * per), b = Math.min(length, Math.floor(first + (bar + 1) * per));
    let maximum = 0, sum = 0;
    for (let i = a; i < b; i++) { const value = (left[i] + right[i]) * .5; sum += value * value; if (value > maximum) maximum = value; else if (-value > maximum) maximum = -value; }
    peaks[bar] = maximum; levels[bar] = b > a ? Math.sqrt(sum / (b - a)) : 0;
    peak = Math.max(peak, maximum); square += sum; samples += Math.max(0, b - a);
  }
  return remember(A, key, { count, peaks, levels, crest: samples ? toDb(peak) - toDb(Math.sqrt(square / samples)) : 0 });
}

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
      if (!A) return info = { idle: true };
      // CYCLE: 30 ms ending on the latest bass-cycle zero crossing, so the
      // picture holds still the way a triggered scope does.
      const cycles = A.cycles, latest = lowerBound(cycles.time, time + 1e-6) - 1;
      const locked = latest >= 0 && time - cycles.time[latest] < .06;
      const end = locked ? cycles.time[latest] : time, start = end - CYCLE.span;
      const period = locked && latest > 0 ? cycles.time[latest] - cycles.time[latest - 1] : 0;
      const readIndex = lowerBound(cycles.time, readTime(time) + 1e-6) - 1;
      // BEAT: a 600 ms page; PHRASE: a 12 s page of peak and RMS bars.
      const beatIndex = Math.floor(time / BEAT.span), beat = beatPage(A, beatIndex);
      const grid = barGrid(scale), phraseIndex = Math.floor(time / PHRASE.span), phrase = phrasePage(A, phraseIndex, grid.count);
      const magnification = A.duration / PHRASE.span;
      const s = {
        A, time, start, end, grid, beat, phrase,
        beatStart: beatIndex * BEAT.span, phraseStart: phraseIndex * PHRASE.span,
        dimension: period > 0 && period < CYCLE.span ? { x: X + WIDTH * (1 - period / CYCLE.span), label: `${(period * 1000).toFixed(1)} ms` } : null,
        pitch: readIndex >= 0 && locked ? `${cycles.frequency[readIndex].toFixed(1)} Hz` : '—',
        beatPeak: `${minus(beat.peakDb)} dBFS`, crest: `${phrase.crest.toFixed(1)} dB`,
        magnification: `×${magnification >= 10 ? magnification.toFixed(0) : magnification.toFixed(1)}`,
      };
      info = { locked, pitch: s.pitch, beatPeak: s.beatPeak, crest: s.crest, bars: grid.count, barPitch: grid.pitch, period: period || null };
      return s;
    }

    function drawGuides(ctx, s) {
      const spans = ['30 ms  ·  ×20', '600 ms  ·  ×20', `12 s  ·  ${s.idle ? '—' : s.magnification}`];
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
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: s => s.idle ? 'idle' : s.magnification, draw: drawGuides },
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
      const mid = CYCLE.top + HEIGHT / 2, count = Math.min(MAX_CYCLE, Math.round(CYCLE.span * sr)), first = Math.round(start * sr);
      for (let i = 0; i < count; i++) {
        const sample = first + i;
        xs[i] = X + i / (count - 1) * WIDTH;
        ys[i] = mid - (sample >= 0 && sample < length ? (left[sample] + right[sample]) * .5 : 0) * gain;
      }
      p.clip(X, CYCLE.top, WIDTH, HEIGHT);
      p.area(xs, ys, 0, count, mid, c.trace, .1);
      p.glow(true); p.polyline(xs, ys, 0, count, 1.6 * 4.5, c.trace, .08); p.glow(false);
      p.polyline(xs, ys, 0, count, 1.6, c.trace, 1);
      p.unclip();
      if (s.dimension) {
        // Dimension line across the last complete bass cycle.
        const a = s.dimension.x, y = CYCLE.top + HEIGHT - 9;
        p.dash(a, CYCLE.top, a, CYCLE.top + HEIGHT, .75, c.low, .5, 2, 4);
        p.line(a, y, X + WIDTH, y, 1, c.low, .9);
      }

      // 02 BEAT: the bracket trails the playhead by one CYCLE window.
      const beatX = t => X + clamp((t - s.beatStart) / BEAT.span) * WIDTH, beatMid = BEAT.top + HEIGHT / 2, beatNow = beatX(time);
      magnifier(p, c, beatX(start), Math.max(beatX(start) + 2, beatX(end)), BEAT.top, CYCLE.top + HEIGHT, HEIGHT);
      const split = Math.floor(beatNow - X);
      for (let column = 0; column < WIDTH; column++) {
        const played = column < split;
        p.rect(X + column, beatMid - beat.high[column] * gain, 1, Math.max(.8, (beat.high[column] - beat.low[column]) * gain), played ? c.played : c.overview, played ? 1 : .5);
      }
      playhead(p, c, beatNow, BEAT.top);

      // 03 PHRASE: the bracket is the BEAT page. Bars sit on whole device
      // pixels, like the Track Overview's.
      const phraseX = t => X + clamp((t - s.phraseStart) / PHRASE.span) * WIDTH, phraseNow = phraseX(time);
      magnifier(p, c, phraseX(s.beatStart), phraseX(s.beatStart + BEAT.span), PHRASE.top, BEAT.top + HEIGHT, HEIGHT);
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
      magnifier(p, c, x0, Math.max(x0 + 2, overviewX(s.phraseStart + PHRASE.span)), o.y - 1, PHRASE.top + HEIGHT, o.h * (1 - BASELINE) + 1);
      // The cone steps around the overview's own header text.
      if (settings.labels !== false) {
        if (settings.headers !== false && settings.zoomOverviewHeader !== false) p.rect(LEFT - 8, 560, settings.sectionNumbers === false ? 205 : 250, 30, BLACK, 1);
        p.rect(RIGHT - 82, 560, 90, 30, BLACK, 1);
      }
    }

    return { layers, update, paint, info: () => info };
  },
};
