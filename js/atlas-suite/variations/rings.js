// Rings Atlas — the mix as a tree trunk: every few bars grow a ring, every track
// a band of its own colour, beside the list of tracks so far.
import { clamp } from '../suite-dsp.js';
import { RINGS_DEFAULTS, ANGLES, pagesOf, startedAt, windRings, titleScroll, levelAt, blend, cssOf } from '../mix-model.js';
import { FULL, shortTime } from '../suite-draw.js';

const TAU = Math.PI * 2, BEATS = 16;
const CY = 563, RADIUS = 392, CORE = 6, LIVE = 46;
const HALF = 470;                         // of the square the disc is drawn on, wherever it then stands
const LIST = { x: 1116, top: 150, height: 818, pitch: 43, size: 22, tightest: 25, title: 48, clock: 108 };
const REVEAL = .8;                        // seconds a new title takes to appear
// The disc is redrawn when the view has pulled back this much (natural log);
// in between, the drawn one is scaled.
const ZOOM_STEP = .015;
const TRAIL = 4096;

const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
// The slightly uneven outline of a trunk.
const grain = angle => 1 + .02 * Math.sin(angle * 2 + 1.1) + .012 * Math.sin(angle * 3 - .6) + .006 * Math.sin(angle * 5 + 2.2);
const angleOf = turn => -Math.PI / 2 + turn * TAU;
const COS = new Float32Array(ANGLES + 1), SIN = new Float32Array(ANGLES + 1);
for (let i = 0; i <= ANGLES; i++) { const angle = angleOf(i / ANGLES), r = grain(angle); COS[i] = Math.cos(angle) * r; SIN[i] = Math.sin(angle) * r; }

export default {
  id: 'rings', name: 'Rings Atlas', meta: 'GROWTH RINGS', fullFrame: true,
  create({ draw: d, settings }) {
    const xs = new Float32Array(TRAIL), ys = new Float32Array(TRAIL);
    let info = {};

    /** Where the disc and the list go. Without titles to list, the disc has the
     * frame to itself. */
    function layout(listed) {
      const size = clamp(Number.isFinite(settings.ringSize) ? settings.ringSize : RINGS_DEFAULTS.ringSize, 40, 110) / 100;
      const radius = RADIUS * size, live = LIVE * Math.sqrt(size), reach = radius * 1.038 + 12 + live * 1.04;
      const cx = listed ? FULL.left + Math.max(463, reach) : 960;
      return { size, radius, core: CORE * size, live, cx, listX: Math.max(LIST.x, cx + reach + 72) };
    }

    function update({ A, time }) {
      if (!A) return info = { idle: true, ...layout(false) };
      const mix = pagesOf(A, settings.setlist, settings.mixBpm), wound = windRings(A, mix), beats = wound.beats(time), turn = beats / BEATS;
      const listed = mix.titled && d.labels, place = layout(listed);
      const at = Math.min(wound.count - 1e-6, turn / wound.per), last = Math.floor(at), ring = wound.rings[last];
      const radiusOf = share => place.core + share * (place.radius - place.core);
      const now = radiusOf(ring.inner + (ring.outer - ring.inner) * (at - last));
      // The view starts close in and pulls back as the disc grows, so the first
      // tracks fill the space too.
      const zoomFor = edge => (.66 * place.radius + .34 * edge) / edge;
      const zoom = zoomFor(now), step = Math.ceil(Math.log(zoom) / ZOOM_STEP - 1e-9), drawn = Math.exp(step * ZOOM_STEP);
      const chapter = startedAt(mix.chapters, time), current = mix.chapters[chapter];
      const s = {
        A, time, mix, wound, turn, listed, ...place, last, grown: at - last, ring, radiusOf, now, zoom, step, drawn,
        chapter, current, edge: now * zoom + 12,
        reveal: Math.round(smooth((time - current.start) / REVEAL) * 12) / 12,
      };
      if (listed && current.number) {
        s.titleStyle = { size: rowsOf(s).size, weight: 600 };
        s.scroll = titleScroll(time - current.start, d.measure(current.title, s.titleStyle), roomFor(s));
      }
      const page = mix.pages[startedAt(mix.pages, time)];
      info = { rings: wound.count, ring: last, barsPerRing: wound.per * 4, turn, zoom, radius: place.radius, ringSize: place.size * 100, listed,
        track: current.number, tracks: mix.tracks, bpm: 60 / page.beat, timed: page.timed, titleOffset: s.scroll?.offset ?? 0, titleScrolls: Boolean(s.scroll?.gap) };
      return s;
    }

    const meta = s => `${s.wound.count} RINGS  ·  ONE RING = ${s.wound.per * 4} BARS`;
    const shades = palette => shares => blend(shares, palette.rgb.bands);

    /** Outline of one ring at a zoom and centre, into `xs` and `ys`. */
    function outline(s, ring, zoom, cx) {
      const middle = (s.radiusOf(ring.inner) + s.radiusOf(ring.outer)) / 2 * zoom, swing = 14 * s.size * clamp(s.radiusOf(ring.inner) * zoom / (118 * s.size), 0, 1.6);
      for (let i = 0; i <= ANGLES; i++) {
        const radius = middle + (ring.shape[i % ANGLES] + ring.shape[(i + 1) % ANGLES]) / 2 * swing;
        xs[i] = cx + COS[i] * radius; ys[i] = CY + SIN[i] * radius;
      }
    }
    const weight = (s, ring, zoom) => clamp((s.radiusOf(ring.outer) - s.radiusOf(ring.inner)) * zoom / 2.4, .55, 2.2);

    function drawDisc(ctx, s) {
      const p = d.palette;
      if (s.idle) { d.ring(ctx, HALF, CY, s.radius, { alpha: .3, width: 1, dash: [2, 9] }); d.ring(ctx, HALF, CY, 3, { alpha: .6 }); return; }
      const shade = shades(p);
      ctx.lineJoin = 'round';
      for (let i = 0; i < s.last; i++) {
        const ring = s.wound.rings[i], width = weight(s, ring, s.drawn);
        outline(s, ring, s.drawn, HALF);
        ctx.beginPath();
        for (let k = 0; k <= ANGLES; k++) ctx.lineTo(xs[k], ys[k]);
        // A track's first ring is bright, with a dark edge to set it apart.
        if (ring.first) { ctx.globalAlpha = 1; ctx.strokeStyle = '#000'; ctx.lineWidth = 4.5 * width; ctx.stroke(); }
        ctx.strokeStyle = ring.first ? p.text : cssOf(shade(ring.mix));
        ctx.globalAlpha = ring.first ? .95 : .4 + .5 * ring.loud;
        ctx.lineWidth = (ring.first ? 1.5 : .8 + .75 * ring.loud) * width;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    /** Rows of the list: the tracks so far, or the latest of them once a very
     * long setlist no longer fits. */
    function rowsOf(s) {
      const count = s.mix.tracks, pitch = clamp(LIST.height / Math.max(1, count - 1), LIST.tightest, LIST.pitch), fits = Math.floor(LIST.height / pitch) + 1;
      const played = s.mix.chapters.filter(chapter => chapter.number && chapter.index <= s.chapter);
      return { pitch, size: Math.min(LIST.size, pitch * .56), rows: played.slice(-fits) };
    }
    const rowY = (rows, index) => LIST.top + index * rows.pitch;
    /** Width of the titles' column. */
    const roomFor = s => FULL.right - LIST.clock - s.listX - LIST.title;

    function drawList(ctx, s) {
      if (s.idle || !s.listed) return;
      const p = d.palette, shade = shades(p), list = rowsOf(s), { size } = list, x = s.listX;
      list.rows.forEach((chapter, i) => {
        const y = rowY(list, i), active = chapter.index === s.chapter, alpha = active ? s.reveal : 1;
        d.text(ctx, String(chapter.number).padStart(2, '0'), x, y, { size, color: active ? p.low : p.guides, alpha });
        d.text(ctx, shortTime(chapter.start), FULL.right, y, { size, align: 'right', color: active ? p.text : p.guides, alpha });
        if (active) return;                 // its title is on a layer of its own, as it may scroll
        d.text(ctx, d.fit(ctx, chapter.title, roomFor(s), { size }), x + LIST.title, y, { size, color: p.text, alpha: .62 });
        ctx.fillStyle = cssOf(shade(s.wound.chapterMixes[chapter.index]));
        ctx.beginPath(); ctx.arc(x - 18, y - size * .36, 4.5, 0, TAU); ctx.fill();
      });
    }

    function drawPlaying(ctx, s) {
      if (s.scroll) d.runningTitle(ctx, s.current.title, s.listX + LIST.title, LIST.top, roomFor(s), s.scroll, { ...s.titleStyle, color: d.palette.text, alpha: s.reveal });
    }

    const layers = [
      {
        name: 'disc', rect: [0, CY - HALF, HALF * 2, HALF * 2], order: 'under',
        key: s => s.idle ? `idle|${s.radius}` : `${s.mix.key}|${s.last}|${s.last ? s.step : ''}|${s.radius}`,
        draw: drawDisc, place: s => ({ x: HALF, y: CY, dx: s.cx - HALF, scale: s.idle ? 1 : s.zoom / s.drawn }),
      },
      {
        name: 'list', rect: [1080, LIST.top - 26, FULL.right - 1076, LIST.height + 40], order: 'over',
        key: s => s.idle || !s.listed ? '' : `${s.mix.key}|${s.chapter}|${s.reveal}|${s.listX}`, draw: drawList,
      },
      {
        name: 'playing', rect: [LIST.x + LIST.title - 4, LIST.top - 30, FULL.right - LIST.clock - LIST.x - LIST.title + 8, 44], order: 'over',
        key: s => s.scroll ? `${s.mix.key}|${s.chapter}|${s.reveal}|${s.listX}|${s.scroll.offset.toFixed(2)}` : '', draw: drawPlaying,
        place: s => s.scroll ? { dy: rowY(rowsOf(s), rowsOf(s).rows.length - 1) - LIST.top, snap: true } : null,
      },
    ];

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const c = palette.rgb, { A, cx, edge, live, turn } = s;
      // The ring that is growing.
      outline(s, s.ring, s.zoom, cx);
      p.polyline(xs, ys, 0, ANGLES + 1, 1.7 * Math.max(.7, s.size), shades(palette)(s.ring.mix), .25 + .6 * s.grown);

      // The living edge: this turn at full strength, the last three fading.
      const whole = Math.floor(turn), beats = s.wound.beats;
      let count = 0, drawing = whole;
      const flush = () => {
        const age = whole - drawing;
        if (count > 1) {
          if (!age) { p.glow(true); p.polyline(xs, ys, 0, count, 11.6, c.low, .15); p.glow(false); }
          p.polyline(xs, ys, 0, count, age ? 1.3 : 2.6, c.low, age ? .4 / age : 1);
        }
        count = 0;
      };
      const point = (at, level) => {
        const angle = angleOf(at), radius = edge * grain(angle) + level * live;
        xs[count] = cx + Math.cos(angle) * radius; ys[count++] = CY + Math.sin(angle) * radius;
      };
      const level = levelAt(A, 0, s.time);
      point(turn, level);
      // Backwards from now, two level samples to a point.
      for (let i = Math.floor(s.time * A.levelRate / 2) * 2; i >= 0 && count < TRAIL - 1; i -= 2) {
        const time = i / A.levelRate, at = beats(time) / BEATS;
        if (at < drawing) {
          point(drawing, levelAt(A, 0, time));
          flush();
          if (--drawing < whole - 3 || drawing < 0) break;
          point(drawing + 1, levelAt(A, 0, time));
        }
        point(at, Math.max(A.levels[i * 3], A.levels[(i + 1) * 3] || 0) / 255);
        if (at <= 0) break;
      }
      flush();
      const angle = angleOf(turn), radius = edge * grain(angle) + level * live, x = cx + Math.cos(angle) * radius, y = CY + Math.sin(angle) * radius;
      p.glow(true);
      p.bloom(x, y, 7 * (4.6 + 3.2 * level), c.low, .45);
      p.glow(false);
      p.disk(x, y, 7, c.low); p.disk(x, y, 3.5, [1, 1, 1], .95);

      // From the edge to the track that is playing.
      if (!s.listed || !s.current.number) return;
      const list = rowsOf(s), rowAt = rowY(list, list.rows.length - 1) - list.size * .36, bend = s.listX - 52, from = cx + edge * grain(0) + live + 10;
      p.line(from, CY, bend, CY, 1.7, c.low, .75);
      p.line(bend, CY, bend, rowAt, 1.7, c.low, .75);
      p.line(bend, rowAt, s.listX - 14, rowAt, 1.7, c.low, .75);
    }

    return { layers, update, paint, meta, info: () => info };
  },
};
