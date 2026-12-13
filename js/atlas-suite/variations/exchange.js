// Exchange Atlas — the level read as a price chart, the spectrum as a depth chart.
import { clamp, formatHz, minus } from '../suite-dsp.js';
import { once, powerAt, liveTime, readTime } from '../suite-model.js';
import { BLACK } from '../suite-painter.js';
import { LEFT, RIGHT } from '../suite-draw.js';

const SECONDS = 24, CANDLE = .5;
const PRICE = { x: 175, y: 140, w: 1030, h: 262 }, VOLUME = { y: 420, h: 70 };
const DEPTH = { x: 1300, y: 140, w: 505, h: 262, low: 20, high: 20000, size: 8192 };
const BOTTOM = VOLUME.y + VOLUME.h, WIDTH = CANDLE / SECONDS * PRICE.w, BODY = WIDTH * .62;
const MAX_CANDLES = Math.ceil(SECONDS / CANDLE) + 28;
const signed = (value, digits = 1) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(digits)}`;
const depthX = hz => DEPTH.x + Math.log(hz / DEPTH.low) / Math.log(DEPTH.high / DEPTH.low) * DEPTH.w;

// Short-term level: mean power over the trailing 400 ms, in dBFS, per frame.
function levelOf(A) {
  return once(A, 'level', () => {
    const span = Math.round(.4 * A.frameRate), level = new Float32Array(A.frames);
    let sum = 0;
    for (let f = 0; f < A.frames; f++) {
      sum += 10 ** (A.rms[f] / 10);
      if (f >= span) sum -= 10 ** (A.rms[f - span] / 10);
      level[f] = 10 * Math.log10(Math.max(sum, 0) / Math.min(f + 1, span) + 1e-12);
    }
    return level;
  });
}

/** Open, high, low, close and onset volume of candle `index`, up to `time`. */
function candle(A, level, index, time) {
  const per = Math.round(CANDLE * A.frameRate), first = index * per;
  const last = Math.min(A.frames - 1, first + per, A.frameAt(time));
  let high = -Infinity, low = Infinity, volume = 0;
  for (let f = first; f <= last; f++) {
    if (level[f] > high) high = level[f];
    if (level[f] < low) low = level[f];
    if (f > first) volume += A.flux[f];
  }
  return { index, open: level[first], close: level[last], high, low, volume };
}

/** Cumulative energy below each bin (pink-weighted) and the quartile frequencies. */
function balance(A, time, below) {
  const { size, low, high } = DEPTH, power = powerAt(A, time, size), binHz = A.sampleRate / size;
  const first = Math.ceil(low / binHz), last = Math.min(size / 2, Math.floor(high / binHz));
  below[first] = 0;
  for (let bin = first; bin <= last; bin++) below[bin + 1] = below[bin] + power[bin] * bin;   // +3 dB per octave
  const total = below[last + 1] || 1e-30;
  const at = fraction => {
    let bin = first;
    while (bin <= last && below[bin + 1] < total * fraction) bin++;
    const within = (total * fraction - below[bin]) / Math.max(1e-30, below[bin + 1] - below[bin]);
    return (bin - .5 + clamp(within)) * binHz;
  };
  const share = hz => {
    const position = clamp(hz / binHz + .5, first, last + 1), bin = Math.floor(position);
    return (below[bin] + (below[Math.min(last + 1, bin + 1)] - below[bin]) * (position - bin)) / total;
  };
  return { share, median: at(.5), lower: at(.25), upper: at(.75) };
}

export default {
  id: 'exchange', name: 'Exchange Atlas', meta: 'MARKET STUDY', overviewNumber: 3,
  create({ draw: d, settings }) {
    const xs = new Float32Array(DEPTH.w + 1), ys = new Float32Array(DEPTH.w + 1);
    const ax = new Float32Array(MAX_CANDLES), ay = new Float32Array(MAX_CANDLES);
    const below = new Float64Array(DEPTH.size / 2 + 2), belowRead = new Float64Array(DEPTH.size / 2 + 2);
    let info = {}, reading = { key: '' };

    function update({ A, time }) {
      if (!A) return info = { idle: true };
      const level = levelOf(A), start = time - SECONDS, per = Math.round(CANDLE * A.frameRate);
      const newest = Math.min(Math.floor(time / CANDLE), Math.floor((A.frames - 1) / per)), oldest = Math.max(0, Math.floor(start / CANDLE) - 24);
      const candles = [];
      for (let index = oldest; index <= newest; index++) candles.push(candle(A, level, index, time));
      // The axis follows the last 36 seconds in whole decibels, so it rarely moves.
      let top = -Infinity, bottom = Infinity, loudest = 1e-6;
      for (const c of candles) {
        top = Math.max(top, c.high); bottom = Math.min(bottom, c.low);
        if (c.index * CANDLE > start - CANDLE) loudest = Math.max(loudest, c.volume);
      }
      top = Math.ceil(top + .3); bottom = Math.floor(bottom - .3);
      if (top - bottom < 4) bottom = top - 4;
      if (top - bottom > 30) bottom = top - 30;
      const live = candles[candles.length - 1], last = candles.length > 1 ? candles[candles.length - 2] : live;
      const yOf = db => PRICE.y + (top - db) / (top - bottom) * PRICE.h;

      // Tiles tick ten times a second.
      const read = readTime(time), key = `${read}`;
      if (reading.key !== key || reading.A !== A) {
        const { median, lower, upper } = balance(A, read, belowRead), now = level[A.frameAt(read)], before = level[A.frameAt(read - 1)];
        reading = {
          A, key, rising: now >= before,
          balance: formatHz(median), spread: Math.log2(upper / lower).toFixed(1), last: minus(now), change: signed(now - before),
        };
      }
      const s = {
        A, time, start, candles, top, bottom, loudest, live, yOf, reading,
        up: live.close >= live.open, lastY: clamp(yOf(live.close), PRICE.y, PRICE.y + PRICE.h), lastText: minus(live.close),
        quote: `${[['O', last.open], ['H', last.high], ['L', last.low], ['C', last.close]].map(([label, value]) => `${label} ${minus(value)}`).join('  ')}`,
        ohlc: last,
      };
      info = { top, bottom, candles: candles.length, last: s.lastText, quote: s.quote, balance: reading.balance, spread: reading.spread, change: reading.change };
      return s;
    }

    function drawGuides(ctx, s) {
      const { x, y, w, h } = PRICE;
      d.header(ctx, 1, 'LEVEL CANDLES', LEFT, 1205, 'SHORT-TERM LEVEL  ·  0.5 s CANDLES  ·  ONSET VOLUME');
      if (!s.idle) {
        const { top, bottom, yOf } = s, stride = top - bottom <= 8 ? 1 : top - bottom <= 16 ? 2 : 5;
        for (let db = Math.ceil(bottom / stride) * stride; db <= top; db += stride) {
          d.rule(ctx, x, yOf(db), x + w, yOf(db), { alpha: .15 });
          d.text(ctx, `${db}`.replace('-', '−'), x - 12, yOf(db) + 4, { size: 10, align: 'right' });
        }
      }
      d.text(ctx, 'dBFS', x - 12, y - 10, { size: 9, align: 'right' });
      d.timeAxis(ctx, { x, y, w, h: BOTTOM - y }, SECONDS, { ticks: 4 });
      d.rule(ctx, x, BOTTOM, x + w, BOTTOM, { alpha: .3 });
      d.text(ctx, 'VOL', x - 12, BOTTOM, { size: 9, align: 'right' });

      const g = DEPTH;
      d.header(ctx, 2, 'SPECTRAL DEPTH', 1265, RIGHT, 'ENERGY EITHER SIDE OF THE BALANCE POINT');
      for (const hz of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
        d.rule(ctx, depthX(hz), g.y, depthX(hz), g.y + g.h, { alpha: .13 });
        if (hz !== 50 && hz !== 5000) d.text(ctx, hz >= 1000 ? `${hz / 1000}k` : `${hz}`, depthX(hz), g.y + g.h + 16, { size: 10, align: hz === 20 ? 'left' : hz === 20000 ? 'right' : 'center' });
      }
      for (const percent of [0, 25, 50]) {
        const gy = g.y + g.h - percent / 50 * (g.h - 24);
        d.rule(ctx, g.x, gy, g.x + g.w, gy, { alpha: percent ? .15 : .3 });
        d.text(ctx, `${percent}%`, g.x - 12, gy + 4, { size: 10, align: 'right' });
      }
    }

    const layers = [
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: s => s.idle ? 'idle' : `${s.top}|${s.bottom}`, draw: drawGuides },
      {
        // Open / high / low / close of the previous, finished candle.
        name: 'quote', rect: [PRICE.x + 4, PRICE.y + 4, PRICE.w - 8, 18], order: 'over', key: s => s.idle ? '' : s.quote,
        draw(ctx, s) {
          const p = d.palette, { x, y, w } = PRICE;
          if (!d.labels) return;
          if (!s.idle) {
            const read = s.ohlc;
            let cursor = x + 10;
            for (const [label, value] of [['O', read.open], ['H', read.high], ['L', read.low], ['C', read.close]]) {
              d.text(ctx, label, cursor, y + 16, { size: 10 });
              d.text(ctx, minus(value), cursor + 12, y + 16, { size: 10, color: p.text });
              cursor += 62;
            }
            const rose = read.close >= read.open;
            d.text(ctx, `${rose ? '▲' : '▼'} ${signed(read.close - read.open, 2)} dB`, cursor, y + 16, { size: 10, color: rose ? p.low : p.mid });
          }
          d.stroke(ctx, x + w - 190, y + 12, x + w - 170, y + 12, { color: p.trace, alpha: .85, width: 1.2 });
          d.text(ctx, 'MA 4 s', x + w - 164, y + 16, { size: 9, color: p.text });
          d.stroke(ctx, x + w - 96, y + 12, x + w - 76, y + 12, { color: p.high, alpha: .9, width: 1.2 });
          d.text(ctx, 'MA 12 s', x + w - 70, y + 16, { size: 9, color: p.text });
        },
      },
      {
        name: 'last', rect: [PRICE.x + PRICE.w + 4, PRICE.y - 11, 47, PRICE.h + 22], order: 'over',
        key: s => s.idle ? '' : `${s.lastY.toFixed(1)}|${s.lastText}`,
        draw(ctx, s) { if (!s.idle) d.text(ctx, s.lastText, PRICE.x + PRICE.w + 27, s.lastY + 4, { size: 10, align: 'center', color: '#000000', weight: 600 }); },
      },
      {
        name: 'sides', rect: [DEPTH.x + 4, DEPTH.y + 4, DEPTH.w - 8, 18], order: 'over', key: () => '',
        draw(ctx) {
          d.text(ctx, 'LOW SIDE', DEPTH.x + 8, DEPTH.y + 16, { size: 9, color: d.palette.low });
          d.text(ctx, 'HIGH SIDE', DEPTH.x + DEPTH.w - 8, DEPTH.y + 16, { size: 9, align: 'right', color: d.palette.mid });
        },
      },
      {
        name: 'tiles', rect: [1245, 424, 565, 80], order: 'over',
        key: s => s.idle ? '' : `${s.reading.balance}|${s.reading.spread}|${s.reading.last}|${s.reading.change}`,
        draw(ctx, s) {
          const r = s.idle ? null : s.reading, p = d.palette;
          d.tiles(ctx, [
            ['BALANCE', r ? r.balance : '—', 'Hz · HALF EITHER SIDE'],
            ['SPREAD', r ? r.spread : '—', 'OCT · MIDDLE HALF'],
            ['LAST', r ? r.last : '—', 'dBFS · 400 ms'],
            ['CHANGE', r ? r.change : '—', 'dB · 1 s', r ? (r.rising ? p.low : p.mid) : p.text],
          ], 1265, 135);
        },
      },
    ];

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const { A, time, start, candles, yOf, loudest } = s, c = palette.rgb, { x, y, w } = PRICE;
      const xOf = t => x + (t - start) / SECONDS * w;
      p.clip(x, y - 4, w + 1, BOTTOM - y + 4);
      for (const item of candles) {
        const left = xOf(item.index * CANDLE), centre = left + WIDTH / 2;
        if (left + WIDTH < x) continue;
        const up = item.close >= item.open, color = up ? c.low : c.mid;
        const bodyTop = yOf(Math.max(item.open, item.close)), bodyHeight = Math.max(1.5, Math.abs(yOf(item.open) - yOf(item.close)));
        p.line(centre, yOf(item.high), centre, yOf(item.low), 1.2, color, .95);
        // Rising candles are hollow, falling ones solid.
        p.rect(centre - BODY / 2, bodyTop, BODY, bodyHeight, up ? BLACK : color, 1);
        p.frame(centre - BODY / 2, bodyTop, BODY, bodyHeight, 1.2, color, 1);
        if (up) p.rect(centre - BODY / 2, bodyTop, BODY, bodyHeight, color, .38);
        const bar = item.volume / loudest * (VOLUME.h - 6);
        p.rect(centre - BODY / 2, BOTTOM - bar, BODY, bar, color, .6);
      }
      for (const [span, color, alpha] of [[8, c.trace, .85], [24, c.high, .9]]) {
        let count = 0;
        for (let i = span - 1; i < candles.length && count < MAX_CANDLES; i++) {
          let sum = 0;
          for (let k = i - span + 1; k <= i; k++) sum += candles[k].close;
          ax[count] = Math.min(x + w, xOf((candles[i].index + .5) * CANDLE)); ay[count++] = yOf(sum / span);
        }
        p.polyline(ax, ay, 0, count, 1.2, color, alpha);
      }
      p.unclip();

      // Last price: dashed line and a tag in the margin.
      const color = s.up ? c.low : c.mid;
      p.dash(x, s.lastY, x + w, s.lastY, .75, color, .55, 3, 5);
      if (settings.labels !== false) p.rect(x + w + 5, s.lastY - 9, 44, 18, color, 1);

      const g = DEPTH, floor = g.y + g.h, live = balance(A, liveTime(time), below), centre = depthX(live.median);
      for (let column = 0; column <= g.w; column++) {
        xs[column] = g.x + column;
        ys[column] = floor - Math.abs(live.share(g.low * (g.high / g.low) ** (column / g.w)) - .5) / .5 * (g.h - 24);
      }
      const split = clamp(Math.round(centre - g.x), 1, g.w - 1);
      for (const [from, to, side] of [[0, split, c.low], [split, g.w, c.mid]]) {
        p.area(xs, ys, from, to + 1, floor, side, .2);
        p.polyline(xs, ys, from, to + 1, 1.6, side, 1);
      }
      // Balance point and the band that holds the middle half of the energy.
      p.dash(centre, g.y + 6, centre, floor, 1, c.trace, .9, 3, 4);
      p.line(depthX(live.lower), floor + 1.5, depthX(live.upper), floor + 1.5, 3, c.trace, 1);
    }

    return { layers, update, paint, info: () => info };
  },
};
