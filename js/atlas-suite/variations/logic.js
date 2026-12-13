// Logic Atlas — the mix read as a digital bus, plus a triggered capture.
import { LOGIC_BANDS } from '../suite-analysis-core.js';
import { bandSections, clamp, lowerBound, toDb, minus } from '../suite-dsp.js';
import { remember, readTime } from '../suite-model.js';
import { WHITE } from '../suite-painter.js';
import { LEFT, RIGHT } from '../suite-draw.js';

const SECONDS = 8;
const PLOT = { x: 235, y: 178, w: 840, h: 304 };
const ROW = PLOT.h / 8, BUS_Y = 153, NEAR = .035;
const SHOT = { x: 1265, y: 140, w: 540, h: 250, before: .04, after: .16 };
const SPAN = SHOT.before + SHOT.after, POINTS = SHOT.w * 2;
const channelBand = channel => channel < 2 ? 'low' : channel < 5 ? 'mid' : 'high';
const rowOf = channel => { const top = PLOT.y + (7 - channel) * ROW; return { top, high: top + 9, low: top + ROW - 7 }; };

/** Body (below 150 Hz) and raw samples for the capture around one trigger,
 * zero-padded at the track edges, with its measurements. */
function capture(A, index) {
  const key = `shot:${index}`, cached = A.cache.get(key);
  if (cached) return cached;
  const sr = A.sampleRate, at = A.triggers[index], { left, right, length } = A;
  const first = Math.round((at - SHOT.before) * sr), count = Math.round(SPAN * sr);
  const raw = new Float32Array(count), body = new Float32Array(count);
  const sections = bandSections(0, 150, sr), state = new Float64Array(sections.length * 2);
  const from = Math.max(0, first - Math.round(.08 * sr)), to = Math.min(length, first + count);
  for (let i = from; i < to; i++) {
    const sample = (left[i] + right[i]) * .5;
    let x = sample;
    for (let k = 0; k < sections.length; k++) {
      const c = sections[k], y = c.b0 * x + state[k * 2];
      state[k * 2] = c.b1 * x - c.a1 * y + state[k * 2 + 1];
      state[k * 2 + 1] = c.b2 * x - c.a2 * y;
      x = y;
    }
    if (i >= first) { raw[i - first] = sample; body[i - first] = x; }
  }

  // Measurements, all relative to the trigger.
  const zero = Math.round(SHOT.before * sr), ms = sr / 1000;
  let peak = 0;
  for (let i = zero; i < count; i++) peak = Math.max(peak, Math.abs(raw[i]));
  const smooth = Math.max(1, Math.round(ms)), envelope = new Float32Array(count);
  for (let i = 0, held = 0; i < count; i++) {
    held = Math.max(Math.abs(raw[i]), held * (1 - 1 / smooth));
    envelope[i] = held;
  }
  let top = 0;
  const attackEnd = Math.min(count, zero + Math.round(40 * ms));
  for (let i = 0; i < attackEnd; i++) top = Math.max(top, envelope[i]);
  let t10 = -1, t90 = -1;
  for (let i = 0; i < attackEnd; i++) {
    if (t10 < 0 && envelope[i] >= top * .1) t10 = i;
    if (envelope[i] >= top * .9) { t90 = i; break; }
  }
  // Body cycles between rising zero crossings: frequency and size of each.
  const cycles = [];
  let last = -1, size = 0, largest = 0;
  for (let i = Math.max(1, zero - Math.round(2 * ms)); i < count; i++) {
    size = Math.max(size, Math.abs(body[i]));
    if (body[i - 1] <= 0 && body[i] > 0) {
      const crossing = i - 1 + body[i - 1] / (body[i - 1] - body[i]);
      if (last >= 0) { cycles.push({ hz: sr / (crossing - last), size, end: crossing }); largest = Math.max(largest, size); }
      last = crossing; size = 0;
    }
  }
  const audible = cycles.filter(cycle => cycle.size >= largest * .2 && cycle.hz > 20 && cycle.hz < 400);
  const loudest = cycles.findIndex(cycle => cycle.size === largest);
  const faded = cycles.find((cycle, i) => i > loudest && cycle.size < largest * .25);
  return remember(A, key, {
    at, raw, body, peakDb: toDb(peak),
    attackMs: top > 0 && t10 >= 0 && t90 >= t10 ? (t90 - t10) / ms : null,
    decayMs: faded && loudest >= 0 ? (faded.end - cycles[loudest].end) / ms : null,
    sweep: audible.length >= 2 ? [audible[0].hz, audible[audible.length - 1].hz] : null,
  });
}

export default {
  id: 'logic', name: 'Logic Atlas', meta: 'MIXED-SIGNAL STUDY', overviewNumber: 3,
  create({ draw: d }) {
    const xs = new Float32Array(POINTS + 2), ys = new Float32Array(POINTS + 2);
    let info = {};

    /** Rate and duty of every line over the eight seconds ending at `time`. */
    function activity(A, time) {
      return A.edges.map(edges => {
        const a = lowerBound(edges, time - SECONDS), b = lowerBound(edges, time);
        let rises = 0, on = 0, open = (a & 1) === 1 ? time - SECONDS : -1;
        for (let i = a; i < b; i++) {
          if ((i & 1) === 0) { rises++; open = edges[i]; } else { on += edges[i] - open; open = -1; }
        }
        if (open >= 0) on += time - open;
        return [(rises / SECONDS).toFixed(1), `${Math.round(on / SECONDS * 100)}%`];
      });
    }

    function update({ A, time }) {
      if (!A) return info = { idle: true };
      const start = time - SECONDS, xOf = t => PLOT.x + (t - start) / SECONDS * PLOT.w;
      const d0 = A.edges[0], read = readTime(time);
      const s = { A, time, start, xOf, activity: activity(A, read), cursors: null };
      // Cursors on the last two D0 rising edges.
      const latest = (lowerBound(d0, time) - 1) & ~1;
      if (latest >= 2 && d0[latest - 2] > start) {
        const a = d0[latest - 2], b = d0[latest];
        s.cursors = { a: xOf(a), b: xOf(b), label: `A→B  ${Math.round((b - a) * 1000)} ms   ·   ${(1 / (b - a)).toFixed(2)} Hz` };
      }
      s.shot = lowerBound(A.triggers, time + 1e-6) - 1;
      if (s.shot >= 0) {
        s.elapsed = time - A.triggers[s.shot];
        s.complete = s.elapsed >= SHOT.after;
        // Measurements come from the last capture that has finished drawing.
        s.measured = capture(A, s.complete || s.shot === 0 ? s.shot : s.shot - 1);
        s.interval = s.shot > 0 ? `+${Math.round((A.triggers[s.shot] - A.triggers[s.shot - 1]) * 1000)} ms` : '';
      }
      info = { shot: s.shot, complete: Boolean(s.complete), cursors: s.cursors?.label || null, activity: s.activity };
      return s;
    }

    function drawGuides(ctx) {
      const p = d.palette;
      d.header(ctx, 1, 'LOGIC ANALYZER', LEFT, 1205, '8 OCTAVE BANDS  ·  SCHMITT TRIGGER  ·  8-SECOND CAPTURE');
      d.timeAxis(ctx, { ...PLOT, y: PLOT.y - 8, h: PLOT.h + 8 }, SECONDS, { ticks: 8 });
      d.text(ctx, 'PULSES / S', 1150, BUS_Y + 4, { size: 9, align: 'right' });
      d.text(ctx, 'DUTY', 1205, BUS_Y + 4, { size: 9, align: 'right' });
      for (let channel = 0; channel < 8; channel++) {
        const { top, low } = rowOf(channel), color = p[channelBand(channel)];
        d.rule(ctx, PLOT.x, low, PLOT.x + PLOT.w, low, { color, alpha: .16 });
        d.text(ctx, `D${channel}`, LEFT, top + 19, { color, size: 13 });
        d.text(ctx, LOGIC_BANDS[channel].label, LEFT, top + 32, { size: 9.2 });
      }
      d.text(ctx, 'BUS', LEFT, BUS_Y + 4, { size: 13, color: p.text });
      d.text(ctx, 'HEX · CLK D0 ↑', LEFT + 36, BUS_Y + 4, { size: 9.2 });

      const { x, y, w, h } = SHOT, mid = y + h / 2;
      d.header(ctx, 2, 'SINGLE-SHOT CAPTURE', x, RIGHT, 'TRIGGER D0 ↑  ·  20 ms / DIV');
      for (let division = 0; division <= 10; division++) {
        const gx = x + division / 10 * w;
        d.rule(ctx, gx, y, gx, y + h, { alpha: division % 10 ? .14 : .28 });
      }
      for (const level of [-1, -.5, 0, .5, 1]) {
        const gy = mid - level * h / 2 * .9;
        d.rule(ctx, x, gy, x + w, gy, { alpha: level ? .14 : .3 });
      }
      const triggerX = x + SHOT.before / SPAN * w;
      d.stroke(ctx, triggerX, y, triggerX, y + h, { color: p.low, alpha: .6, dash: [2, 4] });
      ctx.fillStyle = p.low;
      ctx.beginPath(); ctx.moveTo(triggerX - 5, y - 1); ctx.lineTo(triggerX + 5, y - 1); ctx.lineTo(triggerX, y + 7); ctx.closePath(); ctx.fill();
      for (let division = 0; division <= 10; division += 2) {
        const ms = division * 20 - 40;
        d.text(ctx, ms > 0 ? `+${ms}` : ms < 0 ? `−${-ms}` : '0', x + division / 10 * w, y + h + 16, { size: 10, align: division === 0 ? 'left' : division === 10 ? 'right' : 'center' });
      }
      d.text(ctx, 'ms', x + w, y + h + 30, { size: 9, align: 'right' });
    }

    // Bus row: D0 ↑ is the clock. Each cell is one byte, with a bit set for every
    // line that rose within 35 ms of that clock: which bands hit with the low end.
    function drawBus(ctx, s) {
      if (s.idle) return;
      const { A, time, start, xOf } = s, d0 = A.edges[0], p = d.palette;
      const byteAt = clock => {
        let value = 0;
        for (let channel = 0; channel < 8; channel++) {
          const edges = A.edges[channel], a = lowerBound(edges, clock - NEAR), b = lowerBound(edges, clock + NEAR);
          if (a + (a & 1) < b) value |= 1 << channel;
        }
        return value;
      };
      const firstClock = Math.max(0, (lowerBound(d0, start) - 1) & ~1), lastClock = lowerBound(d0, time);
      let clocks = 0;
      for (let i = firstClock; i < lastClock; i += 2) {
        const next = i + 2 < lastClock ? d0[i + 2] : time;
        if (next <= start) continue;
        clocks++;
        const a = Math.max(PLOT.x, xOf(d0[i])), b = xOf(next), width = b - a, slant = Math.min(4, width / 2);
        if (width < 2) continue;
        ctx.beginPath();
        ctx.moveTo(a, BUS_Y); ctx.lineTo(a + slant, BUS_Y - 9); ctx.lineTo(b - slant, BUS_Y - 9); ctx.lineTo(b, BUS_Y);
        ctx.lineTo(b - slant, BUS_Y + 9); ctx.lineTo(a + slant, BUS_Y + 9); ctx.closePath();
        ctx.strokeStyle = p.guides; ctx.lineWidth = .9; ctx.globalAlpha = .55; ctx.stroke(); ctx.globalAlpha = 1;
        if (width >= 20 && time >= d0[i] + NEAR) {
          d.text(ctx, byteAt(d0[i]).toString(16).toUpperCase().padStart(2, '0'), (a + b) / 2, BUS_Y + 3.5, { size: 10, align: 'center', color: p.text });
        }
      }
      if (!clocks) d.text(ctx, 'NO CLOCK ON D0', PLOT.x + PLOT.w / 2, BUS_Y + 3.5, { size: 10, align: 'center' });
    }

    function drawTiles(ctx, s) {
      const m = s.measured, p = d.palette;
      d.tiles(ctx, [
        ['ATTACK', !m || m.attackMs == null ? '—' : m.attackMs.toFixed(1), 'ms · 10–90%'],
        ['PEAK', m ? minus(m.peakDb) : '—', 'dBFS'],
        ['DECAY', !m ? '—' : m.decayMs == null ? '>150' : `${Math.round(m.decayMs)}`, 'ms · TO −12 dB'],
        ['BODY PITCH', m?.sweep ? `${Math.round(m.sweep[0])}→${Math.round(m.sweep[1])}` : '—', 'Hz · START → END', p.low],
      ], SHOT.x, SHOT.w / 4, { top: 440, value: 474, unit: 494, ruleTop: 428, ruleBottom: 500 });
    }

    const layers = [
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: () => '', draw: drawGuides },
      { name: 'bus', rect: [PLOT.x - 4, BUS_Y - 12, PLOT.w + 8, 24], order: 'over', key: s => s.idle ? '' : s.time.toFixed(4), draw: drawBus },
      {
        name: 'activity', rect: [1100, PLOT.y, 110, PLOT.h], order: 'over', key: s => s.idle ? '' : s.activity.join(),
        draw(ctx, s) {
          for (let channel = 0; channel < 8; channel++) {
            const { top } = rowOf(channel), [rate, duty] = s.idle ? ['—', '—'] : s.activity[channel];
            d.text(ctx, rate, 1150, top + 25, { size: 13, align: 'right', color: d.palette.text });
            d.text(ctx, duty, 1205, top + 25, { size: 13, align: 'right', color: d.palette.text });
          }
        },
      },
      {
        name: 'cursors', rect: [PLOT.x - 10, PLOT.y + PLOT.h + 3, PLOT.w + 20, 12], order: 'over',
        key: s => s.cursors ? `${s.cursors.a.toFixed(1)}|${s.cursors.b.toFixed(1)}` : '',
        draw(ctx, s) {
          if (!s.cursors) return;
          for (const [label, x] of [['A', s.cursors.a], ['B', s.cursors.b]]) d.text(ctx, label, x, PLOT.y + PLOT.h + 12, { size: 9, align: 'center', color: d.palette.text });
        },
      },
      {
        name: 'interval', rect: [905, PLOT.y - 56, 302, 16], order: 'over', key: s => s.cursors?.label || '',
        draw(ctx, s) { if (s.cursors) d.text(ctx, s.cursors.label, 1205, PLOT.y - 44, { size: 10, align: 'right', color: d.palette.text }); },
      },
      {
        name: 'shot', rect: [SHOT.x + 20, SHOT.y + 8, SHOT.w - 26, 18], order: 'over',
        key: s => s.idle ? '' : `${s.shot}|${s.complete}`,
        draw(ctx, s) {
          const { x, y, w } = SHOT;
          if (s.idle) return;
          if (s.shot < 0) { d.text(ctx, 'ARMED · WAITING FOR D0 ↑', x + 24, y + 21, { size: 10 }); return; }
          d.text(ctx, s.complete ? 'ARMED' : 'TRIG’D', x + 24, y + 21, { size: 10, color: s.complete ? d.palette.guides : d.palette.text });
          d.text(ctx, `SHOT ${s.shot + 1}   ${s.interval}`, x + w - 10, y + 21, { size: 10, align: 'right' });
        },
      },
      {
        name: 'legend', rect: [SHOT.x + SHOT.w - 110, SHOT.y + SHOT.h - 38, 106, 32], order: 'over', key: () => '',
        draw(ctx) {
          const { x, y, w, h } = SHOT;
          d.text(ctx, 'RAW', x + w - 10, y + h - 26, { size: 9, align: 'right', color: d.palette.text, alpha: .6 });
          d.text(ctx, 'BODY < 150 Hz', x + w - 10, y + h - 12, { size: 9, align: 'right', color: d.palette.low });
        },
      },
      {
        name: 'tiles', rect: [SHOT.x - 20, 424, SHOT.w + 24, 80], order: 'over',
        key: s => { const m = s.measured; return m ? `${m.at}` : ''; },
        draw: drawTiles,
      },
    ];

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const { A, time, start, xOf } = s, c = palette.rgb, right = PLOT.x + PLOT.w;
      for (let channel = 0; channel < 8; channel++) {
        const edges = A.edges[channel], color = c[channelBand(channel)], { high, low } = rowOf(channel);
        const first = lowerBound(edges, start), last = lowerBound(edges, time);
        let isHigh = (first & 1) === 1, x = PLOT.x;
        for (let i = first; i <= last; i++) {
          const next = i < last ? xOf(edges[i]) : right, level = isHigh ? high : low;
          if (isHigh) p.rect(x, high, next - x, low - high, color, .11);
          const from = x === PLOT.x ? x : x - .8, to = i < last ? next + .8 : next;
          p.rect(from, level - .8, to - from, 1.6, color, 1);
          if (i < last) { p.rect(next - .8, high - .8, 1.6, low - high + 1.6, color, 1); isHigh = !isHigh; }
          x = next;
        }
        if (isHigh) p.disk(right, high, 3, color, 1);
      }
      if (s.cursors) {
        for (const x of [s.cursors.a, s.cursors.b]) p.dash(x, PLOT.y - 3, x, PLOT.y + PLOT.h, .75, c.trace, .55, 3, 4);
      }

      if (s.shot < 0) return;
      const { x, y, w, h } = SHOT, mid = y + h / 2, gain = h / 2 * .9 / A.peak;
      const bodyPath = (shot, until) => {
        const points = Math.min(POINTS, Math.floor(until / SPAN * POINTS));
        for (let i = 0; i <= points; i++) {
          const sample = Math.min(shot.body.length - 1, Math.round(i / POINTS * (shot.body.length - 1)));
          xs[i] = x + i / 2; ys[i] = mid - shot.body[sample] * gain;
        }
        return points + 1;
      };
      p.clip(x, y, w, h);
      // Earlier shots stay behind as fading afterimages.
      for (let ghost = 3; ghost >= 1; ghost--) {
        if (s.shot - ghost < 0) continue;
        p.polyline(xs, ys, 0, bodyPath(capture(A, s.shot - ghost), SPAN), 1.2, c.low, [.34, .2, .11][ghost - 1]);
      }
      const shot = capture(A, s.shot), until = Math.min(SPAN, SHOT.before + s.elapsed);
      const columns = Math.floor(until / SPAN * w), raw = shot.raw;
      for (let column = 0; column < columns; column++) {
        const a = Math.floor(column / w * raw.length), b = Math.max(a + 1, Math.floor((column + 1) / w * raw.length));
        let low = 1, high = -1;
        for (let i = a; i < b && i < raw.length; i++) { if (raw[i] < low) low = raw[i]; if (raw[i] > high) high = raw[i]; }
        p.rect(x + column, mid - high * gain, 1, Math.max(.8, (high - low) * gain), c.trace, .42);
      }
      const count = bodyPath(shot, until);
      p.glow(true); p.polyline(xs, ys, 0, count, 2.2 * 4.5, c.low, .16); p.glow(false);
      p.polyline(xs, ys, 0, count, 2.2, c.low, 1);
      if (!s.complete && count > 1) {
        p.disk(xs[count - 1], ys[count - 1], 7, c.low, .22);
        p.disk(xs[count - 1], ys[count - 1], 3, c.low, 1);
        p.disk(xs[count - 1], ys[count - 1], 1.3, WHITE, 1);
      }
      p.unclip();
      p.disk(x + 12, y + 17, 4, c.low, .25 + .75 * clamp(1 - s.elapsed / .18));
    }

    return { layers, update, paint, info: () => info };
  },
};
