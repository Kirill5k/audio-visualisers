// Seismic Atlas — the mix as a seismograph record: a page for each track, ruled
// into lines that the playing moment writes one after another.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { once } from '../../atlas-suite/suite-model.js';
import { FRAME, shortTime } from '../mix-frame.js';
import { SEISMIC_DEFAULTS, startedAt, ruling, fixedPages, lineLevels, bassAt, mixProfile, smooth } from '../mix-model.js';

const X = 210, WIDTH = FRAME.right - X;
// The track's title stands above its page. A larger one pushes the page down.
const TITLE = { y: 130, room: 44 }, PAGE = { top: 160, height: 728 };
const COLUMNS = 1600;
// The whole mix along the bottom, between the two times.
const STRIP = { height: 58, pitch: 5.3, bar: 4, gap: 16 };
const LIFT = .6, SETTLE = .7;             // seconds a page takes to leave, and the next to arrive
// Heights of the three traces as shares of the waveform size, and their
// thickness as shares of the line thickness.
const RISE = [.74, .3, .28], WEIGHT = [1, .68, .8];
const RIDE = 1.15;                        // brings the steady bass level up to the peaks that the trace shows

const number = (settings, key, low, high) => clamp(Number.isFinite(settings[key]) ? settings[key] : SEISMIC_DEFAULTS[key], low, high);

export default {
  id: 'seismic', name: 'Seismic Atlas', names: 'seismic', rule: true,
  create({ draw: d, settings, board }) {
    const levels = [0, 1, 2].map(() => new Float32Array(COLUMNS));
    const xs = new Float32Array(COLUMNS + 1), ys = new Float32Array(COLUMNS + 1);

    const look = () => ({
      size: number(settings, 'seismicSize', 28, 140), thickness: number(settings, 'seismicThickness', .5, 6),
      glow: number(settings, 'seismicGlow', 0, 1), dot: number(settings, 'seismicDot', 0, 20),
      fixed: settings.seismicFixed === true ? Math.round(number(settings, 'seismicBars', 1, 64)) : null,
    });

    function update({ A, time, mix, text }) {
      const shape = look();
      if (!A) return { idle: true, ...shape };
      const taller = Math.max(0, .73 * Math.max(text.number.size, text.name.size) - .73 * TITLE.room), height = PAGE.height - taller;
      const pages = shape.fixed ? fixedPages(A, mix, height, shape.size, shape.fixed) : mix.pages;
      const current = pages[startedAt(pages, time)], since = time - current.start;
      // For a moment after a page ends it is still on screen, complete.
      const leaving = current.index > 0 && since < LIFT;
      const page = leaving ? pages[current.index - 1] : current, until = leaving ? page.end : time;
      const { rows: count, bars, span, pitch, most = count } = shape.fixed ? page : ruling(page, height, shape.size);
      const row = leaving ? count : Math.min(count - 1, Math.floor((until - page.start) / span + 1e-9));
      const move = leaving ? smooth(since / LIFT) : current.index > 0 ? smooth((since - LIFT) / SETTLE) : 1;
      return {
        A, time, mix, pages, page, chapter: mix.chapters[page.chapter], until, row, leaving, rows: count, bars, span, pitch, ...shape, columns: Math.min(COLUMNS, Math.max(2, Math.floor(span * A.levelRate))),
        // Fixed lines begin at one height on every page, however many it holds.
        titleY: TITLE.y + taller, top: PAGE.top + taller + (height - most * pitch) / 2,
        alpha: leaving ? 1 - move : move, dy: leaving ? -26 * move : 22 * (1 - move),
      };
    }

    const meta = s => {
      const line = s.page.timed ? `ONE LINE = ${s.bars} ${s.bars === 1 ? 'BAR' : 'BARS'}` : `ONE LINE = ${Math.round(s.span)} S`;
      const place = s.mix.titled ? s.chapter.number ? `TRACK ${s.chapter.number} OF ${s.mix.tracks}` : 'INTRO'
        : s.pages.length > 1 ? `PAGE ${s.page.index + 1} OF ${s.pages.length}` : '';
      return place ? `${place}  ·  ${line}` : line;
    };
    /** Where the traces of a line stand; the three together sit mid-line. */
    const baseline = (s, row) => s.top + (row + .5) * s.pitch + s.size * .23;
    const traceY = (s, y, band, level) => band === 2 ? y + Math.min(2, s.size / 15) + level * s.size * RISE[2] : y - level * s.size * RISE[band];

    /** The record so far: ruled lines, their times and every finished trace. It
     * is redrawn only as a line is completed. */
    function drawRecord(ctx, s) {
      const p = d.palette, idle = s.idle, rows = idle ? 14 : s.rows;
      const sheet = idle ? { ...s, top: PAGE.top, pitch: PAGE.height / rows } : s;
      // Rules sit on whole device pixels, or some would look fainter than others.
      const unit = ctx.getTransform().d || 1, crisp = y => (Math.floor(y * unit) + .5) / unit;
      ctx.lineJoin = 'round';
      for (let row = 0; row < rows; row++) {
        const y = baseline(sheet, row), ahead = idle || row > s.row, from = idle ? 0 : s.page.start + row * s.span;
        const share = idle ? 1 : Math.min(1, (s.page.end - from) / s.span);
        d.rule(ctx, X, crisp(y), X + share * WIDTH, crisp(y), { alpha: ahead ? .18 : .1, width: 1 / unit });
        if (idle) continue;
        d.text(ctx, shortTime(from), FRAME.left, y + 5, { size: 18, color: row === s.row ? p.text : p.guides, alpha: ahead ? .4 : 1 });
        if (row >= s.row) continue;
        const filled = lineLevels(s.A, from, s.span, Math.min(s.page.end, from + s.span), s.columns, levels), step = WIDTH / s.columns;
        for (const band of [1, 2, 0]) {
          ctx.beginPath();
          for (let i = 0; i < filled; i++) ctx.lineTo(X + (i + .5) * step, traceY(s, y, band, levels[band][i]));
          ctx.strokeStyle = p.bands[band];
          if (band === 0 && s.glow > 0) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = .16 * s.glow; ctx.lineWidth = s.thickness + 7; ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
          }
          ctx.globalAlpha = [.88, .55, .85][band]; ctx.lineWidth = s.thickness * WEIGHT[band]; ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    const place = s => s.idle ? null : { dy: s.dy, alpha: s.alpha };
    const layers = [{
      name: 'record', rect: [FRAME.left - 4, 84, FRAME.right - FRAME.left + 12, 872], order: 'under', place, draw: drawRecord,
      key: s => s.idle ? 'idle' : [s.mix.shape, s.page.start, s.page.end, s.row, s.rows, s.bars, s.pitch, s.top, s.size, s.thickness, s.glow].join('|'),
    }];

    /** The page's track and how much of it is left. They come and go with the page. */
    function write(s, { text, palette }) {
      if (s.idle || !s.mix.titled) return;
      const y = s.titleY + s.dy, alpha = s.alpha, moves = alpha < 1, clockSize = text.name.size * 24 / 31;
      const left = value => shortTime(Math.max(0, Math.ceil(value - 1e-6))), whole = left(s.chapter.end - s.chapter.start).replace(/\d/g, '0');
      board.text(`−${left(s.chapter.end - s.until)}`, FRAME.right, y - text.name.shift, { size: clockSize, color: palette.guides, align: 'right', alpha, moves });
      if (!s.chapter.number) return;
      const number = { size: text.number.size, color: palette.low }, digits = '0'.repeat(Math.max(2, String(s.mix.tracks).length));
      const titleX = Math.max(X, FRAME.left + board.measure(digits, number) + .8 * Math.max(number.size, text.name.size));
      const room = FRAME.right - board.measure(`−${whole}`, { size: clockSize }) - 2 * clockSize - titleX;
      board.text(String(s.chapter.number).padStart(2, '0'), FRAME.left, y - text.number.shift, { ...number, alpha, moves });
      board.running(s.chapter.title, titleX, y - text.name.shift, Math.max(40, room), s.until - s.chapter.start, { size: text.name.size, color: palette.text, alpha });
    }

    /** Soft light around the trace in `xs` and `ys`: a band that covers its spikes
     * within `reach` and fades out over `spread`. Unlike a wide stroke it never
     * overlaps itself, so crowded spikes don't burn through. */
    function halo(p, count, reach, spread, color, alpha) {
      const step = WIDTH / COLUMNS * 2, slots = Math.floor((xs[count - 1] - xs[0]) / step) + 2;
      if (count < 2) return;
      let first = 0, top0 = 0, low0 = 0, x0 = 0;
      for (let slot = 0; slot < slots; slot++) {
        const x = Math.min(xs[count - 1], xs[0] + slot * step);
        while (first < count - 1 && xs[first] < x - reach) first++;
        let top = ys[first], low = ys[first];
        // Neighbours count for less towards the rim, which rounds the band.
        for (let i = first; i < count && xs[i] <= x + reach; i++) {
          const away = (xs[i] - x) / reach, bend = reach * (1 - Math.sqrt(Math.max(0, 1 - away * away)));
          if (ys[i] + bend < top) top = ys[i] + bend;
          if (ys[i] - bend > low) low = ys[i] - bend;
        }
        if (slot) {
          p.quad(x0, top0, x, top, x, low, x0, low0, color, alpha);
          p.fade(x, top, x0, top0, x0, top0 - spread, x, top - spread, color, alpha, 0);
          p.fade(x0, low0, x, low, x, low + spread, x0, low0 + spread, color, alpha, 0);
        }
        top0 = top; low0 = low; x0 = x;
      }
    }

    /** The line being written, ending in the bright dot. The dot follows the steady
     * bass; what has been written stays as it is. */
    function paintLine(p, s, c) {
      const from = s.page.start + s.row * s.span, y = baseline(s, s.row) + s.dy, step = WIDTH / s.columns, a = s.alpha;
      const filled = lineLevels(s.A, from, s.span, s.until, s.columns, levels), x = X + clamp((s.until - from) / s.span) * WIDTH;
      const level = Math.min(1, bassAt(s.A, s.until) * RIDE), top = traceY(s, y, 0, level), dot = s.dot;
      for (const band of [1, 2, 0]) {
        for (let i = 0; i < filled; i++) { xs[i] = X + (i + .5) * step; ys[i] = traceY(s, y, band, levels[band][i]); }
        xs[filled] = Math.max(x, filled ? xs[filled - 1] : X); ys[filled] = band ? filled ? ys[filled - 1] : traceY(s, y, band, 0) : top;
        const width = s.thickness * WEIGHT[band] * (band ? 1 : 1.33), color = c.bands[band];
        if (!band && s.glow > 0) {
          p.glow(true);
          halo(p, filled + 1, 14, 24, color, .26 * s.glow * a);
          halo(p, filled + 1, 4, 7, color, .5 * s.glow * a);
          p.glow(false);
        }
        p.polyline(xs, ys, 0, filled + 1, width, color, [1, .65, .85][band] * a);
      }
      p.line(x, y - s.size * .8, x, y + s.size * .32, 1, c.text, .35 * a);
      if (!(dot > 0)) return;
      if (s.glow > 0) {
        p.glow(true);
        p.bloom(x, top, dot * (4.6 + 3.2 * level), c.low, 1.5 * s.glow * a);
        p.glow(false);
      }
      p.disk(x, top, dot, c.low, a);
      p.disk(x, top, dot * .5, [1, 1, 1], .95 * a);
    }

    /** The whole mix: average level per slice, with a caret at each track start.
     * Bars sit on whole device pixels, so none looks wider than its neighbours. */
    function paintStrip(p, s, c, { scale, clockEnd }) {
      const pitch = Math.max(3, Math.round(STRIP.pitch * scale)), bar = pitch - Math.max(1, Math.round((STRIP.pitch - STRIP.bar) * scale)), unit = 1 / scale;
      const from = Math.max(X, clockEnd.left + STRIP.gap), to = clockEnd.right - STRIP.gap;
      const origin = Math.round(from * scale), count = Math.max(1, Math.floor((to - from) * scale / pitch)), foot = Math.round(FRAME.now * scale);
      const profile = once(s.A, `seismic:profile:${count}`, () => mixProfile(s.A, count)), now = s.time / s.A.duration * count;
      for (let i = 0; i < count; i++) {
        const height = Math.max(1, Math.round(profile[i] * STRIP.height * scale)), played = i + .5 < now;
        p.rect((origin + i * pitch) * unit, (foot - height) * unit, bar * unit, height * unit, played ? c.played : c.overview, played ? .95 : .45);
      }
      if (!s.mix.titled) return;
      const size = clamp(Number.isFinite(settings.markerSize) ? settings.markerSize : 10, 4, 24), playing = startedAt(s.mix.chapters, s.time), tip = FRAME.now + 5;
      for (const chapter of s.mix.chapters) {
        if (!chapter.number) continue;
        const x = from + chapter.start / s.A.duration * count * pitch * unit, active = chapter.index === playing;
        p.triangle(x, tip, x + size / 2, tip + size * .65, x - size / 2, tip + size * .65, active ? c.overview : c.played, active ? 1 : chapter.start < s.time ? .65 : .9);
      }
    }

    function paint(p, s, env) {
      if (s.idle) return;
      if (!s.leaving) paintLine(p, s, env.palette.rgb);
      paintStrip(p, s, env.palette.rgb, env);
    }

    return {
      layers, update, paint, write, meta,
      info: s => s.idle ? { idle: true } : { page: s.page.index, pages: s.pages.length, title: s.chapter.title, rows: s.rows, row: s.row, barsPerLine: s.bars, fixed: Boolean(s.fixed), pitch: s.pitch, lineSeconds: s.span, leaving: s.leaving, waveformSize: s.size },
    };
  },
};
