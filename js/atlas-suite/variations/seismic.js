// Seismic Atlas — the mix as a seismograph record: a page for each track, ruled
// into lines that the playing moment writes one after another.
import { clamp } from '../suite-dsp.js';
import { once } from '../suite-model.js';
import { SEISMIC_DEFAULTS, pagesOf, startedAt, titleScroll, ruling, fixedPages, lineLevels, levelAt, mixProfile } from '../mix-model.js';
import { FULL, shortTime } from '../suite-draw.js';

const X = 176, WIDTH = FULL.right - X, TITLE_Y = 130, TITLE = { size: 31, room: 1490 };
const PAGE = { top: 160, height: 772 };
const COLUMNS = 1600;
// The whole mix along the bottom, between the two clocks.
const STRIP = { width: FULL.right - 104 - X, height: 58, pitch: 5.3, bar: 4 };
const LIFT = .6, SETTLE = .7;             // seconds a page takes to leave, and the next to arrive
// Heights of the three traces as shares of the waveform size, and their
// thickness as shares of the line thickness.
const RISE = [.74, .3, .28], WEIGHT = [1, .68, .8];

const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
const number = (settings, key, low, high) => clamp(Number.isFinite(settings[key]) ? settings[key] : SEISMIC_DEFAULTS[key], low, high);

export default {
  id: 'seismic', name: 'Seismic Atlas', meta: 'SEISMOGRAPH RECORD', fullFrame: true,
  create({ draw: d, settings }) {
    const levels = [0, 1, 2].map(() => new Float32Array(COLUMNS));
    const xs = new Float32Array(COLUMNS + 1), ys = new Float32Array(COLUMNS + 1);
    let info = {};

    const look = () => ({
      size: number(settings, 'seismicSize', 28, 140), thickness: number(settings, 'seismicThickness', .5, 6),
      glow: number(settings, 'seismicGlow', 0, 1), dot: number(settings, 'seismicDot', 0, 20),
      fixed: settings.seismicFixed === true ? Math.round(number(settings, 'seismicBars', 1, 64)) : null,
    });

    function update({ A, time }) {
      const shape = look();
      if (!A) return info = { idle: true, ...shape };
      const mix = pagesOf(A, settings.setlist, settings.mixBpm), pages = shape.fixed ? fixedPages(A, mix, PAGE.height, shape.size, shape.fixed) : mix.pages;
      const current = pages[startedAt(pages, time)], since = time - current.start;
      // For a moment after a page ends it is still on screen, complete.
      const leaving = current.index > 0 && since < LIFT;
      const page = leaving ? pages[current.index - 1] : current, until = leaving ? page.end : time;
      const { rows: count, bars, span, pitch, most = count } = shape.fixed ? page : ruling(page, PAGE.height, shape.size), length = page.end - page.start;
      const row = leaving ? count : Math.min(count - 1, Math.floor((until - page.start) / span + 1e-9));
      const move = leaving ? smooth(since / LIFT) : current.index > 0 ? smooth((since - LIFT) / SETTLE) : 1;
      const chapter = mix.chapters[page.chapter];
      const s = {
        A, time, mix, pages, page, chapter, until, row, leaving, rows: count, bars, span, pitch, ...shape, columns: Math.min(COLUMNS, Math.max(2, Math.floor(span * A.levelRate))),
        // Fixed lines begin at one height on every page, however many it holds.
        top: PAGE.top + (PAGE.height - most * pitch) / 2,
        alpha: leaving ? 1 - move : move, dy: leaving ? -26 * move : 22 * (1 - move),
        left: Math.max(0, Math.ceil(chapter.end - until - 1e-6)),
        scroll: titleScroll(until - chapter.start, d.measure(chapter.title, TITLE), TITLE.room),
      };
      info = { page: page.index, pages: pages.length, track: chapter.number, tracks: mix.tracks, title: chapter.title, bpm: 60 / page.beat, timed: page.timed,
        rows: s.rows, row, barsPerLine: s.bars, fixed: Boolean(s.fixed), pitch, lineSeconds: s.span, leaving, pageSeconds: length, waveformSize: s.size,
        titleOffset: s.scroll.offset, titleScrolls: s.scroll.gap > 0 };
      return s;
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
        d.text(ctx, shortTime(from), FULL.left, y + 5, { size: 18, color: row === s.row ? p.text : p.guides, alpha: ahead ? .4 : 1 });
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
    const pageKey = s => `${s.mix.key}|${s.page.start}|${s.page.end}`;
    const layers = [
      {
        name: 'record', rect: [FULL.left - 4, 84, FULL.right - FULL.left + 12, 872], order: 'under', place,
        key: s => s.idle ? 'idle' : `${pageKey(s)}|${s.row}|${s.rows}|${s.bars}|${s.pitch}|${s.size}|${s.thickness}|${s.glow}`, draw: drawRecord,
      },
      {
        name: 'title', rect: [FULL.left - 4, TITLE_Y - 32, 1600, 44], order: 'under', place,
        key: s => s.idle ? '' : `${pageKey(s)}|${s.scroll.offset.toFixed(2)}`,
        draw(ctx, s) {
          if (s.idle || !s.chapter.number) return;
          // The title first: where it scrolls it clears what is beside it.
          d.runningTitle(ctx, s.chapter.title, X, TITLE_Y, TITLE.room, s.scroll, { size: TITLE.size, color: d.palette.text });
          d.text(ctx, String(s.chapter.number).padStart(2, '0'), FULL.left, TITLE_Y, { size: TITLE.size, color: d.palette.low });
        },
      },
      {
        name: 'trackClock', rect: [FULL.right - 156, TITLE_Y - 32, 160, 44], order: 'under', place,
        key: s => s.idle || !s.mix.titled ? '' : `${s.left}`,
        draw(ctx, s) { if (!s.idle && s.mix.titled) d.text(ctx, `−${shortTime(s.left)}`, FULL.right, TITLE_Y, { size: 24, align: 'right' }); },
      },
    ];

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

    /** The line being written, ending in the bright dot. */
    function paintLine(p, s, c) {
      const from = s.page.start + s.row * s.span, y = baseline(s, s.row) + s.dy, step = WIDTH / s.columns, a = s.alpha;
      const filled = lineLevels(s.A, from, s.span, s.until, s.columns, levels), x = X + clamp((s.until - from) / s.span) * WIDTH;
      for (const band of [1, 2, 0]) {
        for (let i = 0; i < filled; i++) { xs[i] = X + (i + .5) * step; ys[i] = traceY(s, y, band, levels[band][i]); }
        xs[filled] = Math.max(x, filled ? xs[filled - 1] : X); ys[filled] = traceY(s, y, band, levelAt(s.A, band, s.until));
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
      const level = levelAt(s.A, 0, s.until), top = traceY(s, y, 0, level), dot = s.dot;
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
    function paintStrip(p, s, c, scale) {
      const pitch = Math.max(3, Math.round(STRIP.pitch * scale)), bar = pitch - Math.max(1, Math.round((STRIP.pitch - STRIP.bar) * scale)), unit = 1 / scale;
      const origin = Math.round(X * scale), count = Math.max(1, Math.floor(STRIP.width * scale / pitch)), foot = Math.round(FULL.foot * scale);
      const profile = once(s.A, `seismic:profile:${count}`, () => mixProfile(s.A, count)), now = s.time / s.A.duration * count;
      for (let i = 0; i < count; i++) {
        const height = Math.max(1, Math.round(profile[i] * STRIP.height * scale)), played = i + .5 < now;
        p.rect((origin + i * pitch) * unit, (foot - height) * unit, bar * unit, height * unit, played ? c.played : c.overview, played ? .95 : .45);
      }
      if (!s.mix.titled) return;
      const size = clamp(Number.isFinite(settings.markerSize) ? settings.markerSize : 10, 4, 24), playing = startedAt(s.mix.chapters, s.time);
      for (const chapter of s.mix.chapters) {
        if (!chapter.number) continue;
        const x = X + chapter.start / s.A.duration * count * pitch * unit, active = chapter.index === playing;
        p.triangle(x, FULL.foot + 5, x + size / 2, FULL.foot + 5 + size * .65, x - size / 2, FULL.foot + 5 + size * .65, active ? c.overview : c.played, active ? 1 : chapter.start < s.time ? .65 : .9);
      }
    }

    function paint(p, s, { palette, scale }) {
      if (s.idle) return;
      if (!s.leaving) paintLine(p, s, palette.rgb);
      paintStrip(p, s, palette.rgb, scale);
    }

    return { layers, update, paint, meta, info: () => info };
  },
};
