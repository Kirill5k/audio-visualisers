// Rings Atlas — the mix as a tree trunk: every few bars grow a ring, every track
// a band of its own colour, beside the list of tracks so far.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { FRAME, paintPen, shortTime } from '../mix-frame.js';
import { RINGS_DEFAULTS, ANGLES, windRings, bassAt, blend, cssOf, smooth } from '../mix-model.js';

const TAU = Math.PI * 2, BEATS = 16;
const CY = 538, RADIUS = 372, CORE = 6, LIVE = 46;
const PUSH = 1.2;                         // makes up for the peaks that the steady bass level lacks
// Sizes shrink for long setlists, down to the tightest pitch that is readable.
const LIST = { x: 1116, top: 140, bottom: 920, pitch: 43, size: 22, tightest: 25 };
const REVEAL = .8;                        // seconds a new title takes to appear
const TRAIL = 4096;
// The pen's line fades over this many turns, while the ring it leaves behind
// comes up in the track's colour.
const TAIL = 4;

// The slightly uneven outline of a trunk.
const grain = angle => 1 + .02 * Math.sin(angle * 2 + 1.1) + .012 * Math.sin(angle * 3 - .6) + .006 * Math.sin(angle * 5 + 2.2);
const angleOf = turn => -Math.PI / 2 + turn * TAU;
const COS = new Float32Array(ANGLES + 1), SIN = new Float32Array(ANGLES + 1);
for (let i = 0; i <= ANGLES; i++) { const angle = angleOf(i / ANGLES), r = grain(angle); COS[i] = Math.cos(angle) * r; SIN[i] = Math.sin(angle) * r; }

export default {
  id: 'rings', name: 'Rings Atlas', names: 'rings', rule: true,
  create({ draw: d, settings, board }) {
    const xs = new Float32Array(TRAIL), ys = new Float32Array(TRAIL);
    const fades = new Float32Array(TRAIL), widths = new Float32Array(TRAIL), glows = new Float32Array(TRAIL);

    /** Where the disc and the list go. Without titles to list, the disc has the
     * frame to itself. */
    function layout(listed) {
      const size = clamp(Number.isFinite(settings.ringSize) ? settings.ringSize : RINGS_DEFAULTS.ringSize, 40, 110) / 100;
      const radius = RADIUS * size, live = LIVE * Math.sqrt(size), reach = radius * 1.038 + 12 + live * 1.04;
      const cx = listed ? FRAME.left + Math.max(446, reach) : 960;
      return { size, radius, core: CORE * size, live, cx, listX: Math.max(LIST.x, cx + reach + 72) };
    }

    /** Rows of the list: the tracks so far, or the latest of them once they no
     * longer fit. Text sizes follow the length of the setlist until they are set
     * by hand; the rows then make room for them. */
    function rowsOf({ mix, chapter, text, textTop, duration }, listX) {
      const height = Math.min(LIST.bottom, textTop - 30) - LIST.top, even = clamp(height / Math.max(1, mix.tracks - 1), LIST.tightest, LIST.pitch), auto = Math.min(LIST.size, even * .56);
      const number = text.number.size ?? auto, name = text.name.size ?? auto, pitch = Math.max(even, 1.5 * Math.max(number, name));
      const clockSize = Math.min(name, 26), clock = board.measure(duration >= 3600 ? '0:00:00' : '00:00', { size: clockSize });
      const titleX = listX + board.measure('0'.repeat(Math.max(2, String(mix.tracks).length)), { size: number }) + 1.05 * Math.max(number, name);
      const played = mix.chapters.filter(item => item.number && item.index <= chapter.index);
      return { pitch, number, name, clockSize, titleX, room: Math.max(40, FRAME.right - clock - 1.4 * clockSize - titleX), rows: played.slice(-(Math.floor(height / pitch) + 1)) };
    }

    function update(env) {
      const { A, time, mix, chapter, page, text } = env;
      if (!A) return { idle: true, ...layout(false) };
      const wound = windRings(A, mix), turn = wound.beats(time) / BEATS, listed = mix.titled && d.labels, place = layout(listed);
      const at = Math.min(wound.count - 1e-6, turn / wound.per), last = Math.floor(at), ring = wound.rings[last];
      const radiusOf = share => place.core + share * (place.radius - place.core);
      const now = radiusOf(ring.inner + (ring.outer - ring.inner) * (at - last));
      // The view starts close in and pulls back as the disc grows, so the first
      // tracks fill the space too.
      const zoom = (.66 * place.radius + .34 * now) / now;
      return {
        mix, chapter, wound, turn, listed, ...place, last, radiusOf, now, zoom, beat: page.beat, edge: now * zoom + 12,
        numberUp: text.number.shift, nameUp: text.name.shift, list: listed ? rowsOf(env, place.listX) : null,
      };
    }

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
    function paintRings(p, s, palette) {
      const shade = shades(palette), c = palette.rgb, { per, rings } = s.wound;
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

    /** The tracks already played. The playing one is written on the board, where
     * it can appear and scroll without this canvas being redrawn. */
    function drawList(ctx, s) {
      if (!s.list) return;
      const p = d.palette, shade = shades(p), { rows, pitch, number, name, clockSize, titleX, room } = s.list;
      rows.forEach((chapter, i) => {
        if (chapter === s.chapter) return;
        const y = LIST.top + i * pitch;
        d.text(ctx, String(chapter.number).padStart(2, '0'), s.listX, y - s.numberUp, { size: number, color: p.guides });
        d.text(ctx, shortTime(chapter.start), FRAME.right, y - s.nameUp, { size: clockSize, align: 'right', color: p.guides });
        d.text(ctx, board.fit(chapter.title, room, { size: name }), titleX, y - s.nameUp, { size: name, color: p.text, alpha: .62 });
        ctx.fillStyle = cssOf(shade(s.wound.chapterMixes[chapter.index]));
        ctx.beginPath(); ctx.arc(s.listX - 18, y - s.numberUp - number * .36, 4.5, 0, TAU); ctx.fill();
      });
    }

    const layers = [
      { name: 'empty', rect: [960 - RADIUS * 1.12, CY - RADIUS * 1.12, RADIUS * 2.24, RADIUS * 2.24], order: 'under', key: s => s.idle ? `${s.radius}` : '', draw: drawEmpty },
      {
        name: 'list', rect: [LIST.x - 40, 84, FRAME.right - LIST.x + 46, 880], order: 'over',
        key: s => s.list ? [s.mix.key, s.chapter.index, s.listX, s.list.pitch, s.list.number, s.list.name, s.numberUp, s.nameUp].join('|') : '', draw: drawList,
      },
    ];

    function paint(p, s, { A, time, palette, glow }) {
      if (s.idle) return;
      const c = palette.rgb, { cx, edge, live, turn } = s;
      paintRings(p, s, palette);

      // The living edge, backwards from the pen: brightest there, then ever fainter,
      // with no turn that ends at once.
      const beats = s.wound.beats, stride = 2 * Math.max(1, Math.ceil(TAIL * BEATS * s.beat * 1.25 * A.levelRate / 2 / TRAIL));
      let count = 0, glowing = 0;
      const levelOf = moment => Math.min(1, bassAt(A, moment) * PUSH), point = (at, level) => {
        const angle = angleOf(at), radius = edge * grain(angle) + level * live, age = turn - at;
        fades[count] = (1 - clamp(age / TAIL)) ** 3; widths[count] = 1 - .5 * smooth(age); glows[count] = clamp(1 - age) ** 1.5;
        if (age < 1) glowing = count + 2;
        xs[count] = cx + Math.cos(angle) * radius; ys[count++] = CY + Math.sin(angle) * radius;
      };
      const level = levelOf(time);
      point(turn, level);
      for (let i = Math.floor(time * A.levelRate / stride) * stride; i >= 0 && count < TRAIL; i -= stride) {
        const at = beats(i / A.levelRate) / BEATS;
        point(at, levelOf(i / A.levelRate));
        if (at <= 0 || turn - at >= TAIL) break;
      }
      if (glow.level > 0) { p.glow(true); p.polyline(xs, ys, 0, Math.min(glowing, count), 11.6, c.low, .15 * glow.level, glows); p.glow(false); }
      p.polyline(xs, ys, 0, count, 2.6, c.low, 1, fades, widths);
      const angle = angleOf(turn), radius = edge * grain(angle) + level * live;
      paintPen(p, cx + Math.cos(angle) * radius, CY + Math.sin(angle) * radius, glow, c.low, level);

      // From the edge to the track that is playing.
      if (!s.list || !s.chapter.number) return;
      const row = LIST.top + (s.list.rows.length - 1) * s.list.pitch - s.list.number * .36, bend = s.listX - 52, from = cx + edge * grain(0) + live + 10;
      p.line(from, CY, bend, CY, 1.7, c.low, .75);
      p.line(bend, CY, bend, row, 1.7, c.low, .75);
      p.line(bend, row, s.listX - 14, row, 1.7, c.low, .75);
    }

    /** The track that is playing, at the end of the list. */
    function write(s, { time, palette }) {
      if (!s.list || !s.chapter.number) return;
      const { rows, pitch, number, name, clockSize, titleX, room } = s.list, y = LIST.top + (rows.length - 1) * pitch, since = time - s.chapter.start, alpha = smooth(since / REVEAL);
      board.text(String(s.chapter.number).padStart(2, '0'), s.listX, y - s.numberUp, { size: number, color: palette.low, alpha });
      board.text(shortTime(s.chapter.start), FRAME.right, y - s.nameUp, { size: clockSize, color: palette.text, align: 'right', alpha });
      board.running(s.chapter.title, titleX, y - s.nameUp, room, since, { size: name, weight: 600, color: palette.text, alpha });
    }

    return {
      layers, update, paint, write,
      meta: s => `${s.wound.count} RINGS  ·  ONE RING = ${s.wound.per * 4} BARS`,
      info: s => s.idle ? { idle: true } : { rings: s.wound.count, ring: s.last, barsPerRing: s.wound.per * 4, turn: s.turn, zoom: s.zoom, radius: s.radius, ringSize: s.size * 100, listed: s.listed },
    };
  },
};
