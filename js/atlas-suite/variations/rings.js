// Rings Atlas — the mix as a tree trunk: every few bars grow a ring, every track
// a band of its own colour, beside the list of tracks so far.
import { clamp } from '../suite-dsp.js';
import { RINGS_DEFAULTS, ANGLES, pagesOf, startedAt, windRings, titleScroll, levelAt, blend, cssOf } from '../mix-model.js';
import { FULL, shortTime } from '../suite-draw.js';

const TAU = Math.PI * 2, BEATS = 16;
const CY = 563, RADIUS = 392, CORE = 6, LIVE = 46;
const LIST = { x: 1116, top: 150, height: 818, pitch: 43, size: 22, tightest: 25, title: 48, clock: 108 };
const REVEAL = .8;                        // seconds a new title takes to appear
const TRAIL = 4096;
// The pen's line fades over this many turns, while the ring it leaves behind
// comes up in the track's colour.
const TAIL = 4;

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
    const fades = new Float32Array(TRAIL), widths = new Float32Array(TRAIL), glows = new Float32Array(TRAIL);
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
      const zoom = (.66 * place.radius + .34 * now) / now;
      const chapter = startedAt(mix.chapters, time), current = mix.chapters[chapter];
      const page = mix.pages[startedAt(mix.pages, time)];
      const s = {
        A, time, mix, wound, turn, listed, ...place, last, radiusOf, now, zoom, beat: page.beat,
        chapter, current, edge: now * zoom + 12,
        reveal: Math.round(smooth((time - current.start) / REVEAL) * 12) / 12,
      };
      if (listed && current.number) {
        s.titleStyle = { size: rowsOf(s).size, weight: 600 };
        s.scroll = titleScroll(time - current.start, d.measure(current.title, s.titleStyle), roomFor(s));
      }
      info = { rings: wound.count, ring: last, barsPerRing: wound.per * 4, turn, zoom, radius: place.radius, ringSize: place.size * 100, listed,
        track: current.number, tracks: mix.tracks, bpm: 60 / page.beat, timed: page.timed, titleOffset: s.scroll?.offset ?? 0, titleScrolls: Boolean(s.scroll?.gap) };
      return s;
    }

    const meta = s => `${s.wound.count} RINGS  ·  ONE RING = ${s.wound.per * 4} BARS`;
    const shades = palette => shares => blend(shares, palette.rgb.bands);

    /** Outline of one ring, into `xs` and `ys`. */
    function outline(s, ring) {
      const { zoom, cx } = s;
      const middle = (s.radiusOf(ring.inner) + s.radiusOf(ring.outer)) / 2 * zoom, swing = 14 * s.size * clamp(s.radiusOf(ring.inner) * zoom / (118 * s.size), 0, 1.6);
      for (let i = 0; i <= ANGLES; i++) {
        const radius = middle + ring.outline[i] * swing;
        xs[i] = cx + COS[i] * radius; ys[i] = CY + SIN[i] * radius;
      }
    }

    /** What stands in the disc's place until there is audio. */
    function drawEmpty(ctx, s) {
      if (!s.idle) return;
      d.ring(ctx, s.cx, CY, s.radius, { alpha: .3, width: 1, dash: [2, 9] }); d.ring(ctx, s.cx, CY, 3, { alpha: .6 });
    }

    /** Every ring so far. A ring comes up behind the pen, from where the pen began
     * it, and is at full strength one turn after it was completed. */
    function paintRings(p, s, c) {
      const shade = shades(d.palette), { per, rings } = s.wound;
      for (let i = 0; i <= s.last; i++) {
        const ring = rings[i], since = s.turn - i * per, young = since < per + 1;
        // A track's first ring is bright, with a dark edge to set it apart.
        const width = clamp((s.radiusOf(ring.outer) - s.radiusOf(ring.inner)) * s.zoom / 2.4, .55, 2.2);
        outline(s, ring);
        if (young) for (let k = 0; k <= ANGLES; k++) fades[k] = smooth((since - k / ANGLES) / per);
        if (ring.first) p.polyline(xs, ys, 0, ANGLES + 1, 4.5 * width, [0, 0, 0], 1, young ? fades : null);
        p.polyline(xs, ys, 0, ANGLES + 1, (ring.first ? 1.5 : .8 + .75 * ring.loud) * width, ring.first ? c.text : shade(ring.mix), ring.first ? .95 : .4 + .5 * ring.loud, young ? fades : null);
      }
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
      { name: 'empty', rect: [960 - RADIUS * 1.12, CY - RADIUS * 1.12, RADIUS * 2.24, RADIUS * 2.24], order: 'under', key: s => s.idle ? `${s.radius}` : '', draw: drawEmpty },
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
      paintRings(p, s, c);

      // The living edge, backwards from the pen: brightest there, then ever fainter,
      // with no turn that ends at once.
      const beats = s.wound.beats, stride = 2 * Math.max(1, Math.ceil(TAIL * BEATS * s.beat * 1.25 * A.levelRate / 2 / TRAIL));
      let count = 0, glowing = 0;
      const point = (at, level) => {
        const angle = angleOf(at), radius = edge * grain(angle) + level * live, age = turn - at;
        fades[count] = (1 - clamp(age / TAIL)) ** 3; widths[count] = 1 - .5 * smooth(age); glows[count] = clamp(1 - age) ** 1.5;
        if (age < 1) glowing = count + 2;
        xs[count] = cx + Math.cos(angle) * radius; ys[count++] = CY + Math.sin(angle) * radius;
      };
      const level = levelAt(A, 0, s.time);
      point(turn, level);
      for (let i = Math.floor(s.time * A.levelRate / stride) * stride; i >= 0 && count < TRAIL; i -= stride) {
        const at = beats(i / A.levelRate) / BEATS;
        let peak = 0;
        for (let k = i; k < i + stride; k++) peak = Math.max(peak, A.levels[k * 3] || 0);
        point(at, peak / 255);
        if (at <= 0 || turn - at >= TAIL) break;
      }
      p.glow(true); p.polyline(xs, ys, 0, Math.min(glowing, count), 11.6, c.low, .15, glows); p.glow(false);
      p.polyline(xs, ys, 0, count, 2.6, c.low, 1, fades, widths);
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
