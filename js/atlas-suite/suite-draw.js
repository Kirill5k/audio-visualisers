// 2D-canvas helpers for the suite's label layers: static guides, axes, headers
// and readout text. Coordinates are in the 1920 × 1080 design space. The layers
// are redrawn only when what they show changes, never per frame for curves.
import { clamp } from './suite-dsp.js';
import { rgb } from './suite-painter.js';
import { formatTrackTime } from '../atlas/signal-atlas-setlist.js';

export const W = 1920, H = 1080, LEFT = .06 * W, RIGHT = .94 * W;
export const HEADER_Y = .106 * H, AXIS_Y = 506;
/** Track time without a leading zero on the hours: 1:02:45. */
export const shortTime = (seconds, options) => formatTrackTime(seconds, options).replace(/^0(?=\d:\d\d:)/, '');
/** Margins of the variations that fill the frame instead of leaving its last
 * quarter clear: the header's text and rule, and the last baseline. */
export const FULL = Object.freeze({ left: 80, right: 1840, header: 56, rule: 79, foot: 1022 });
const FONT = '"Inter", sans-serif';
const DEFAULTS = { colorLow: '#68c8bd', colorMid: '#e3ad73', colorHigh: '#aaa3d7', colorText: '#eee9df', colorGuides: '#8f999a' };
const colorSetting = (settings, key, fallback = DEFAULTS[key]) => /^#[\da-f]{6}$/i.test(settings[key]) ? settings[key] : fallback;

/** Colours for both renderers: CSS strings for canvas text and guides, and
 * `[r, g, b]` triples under `.rgb` for painted geometry. */
export function resolvePalette(settings) {
  const css = {
    low: colorSetting(settings, 'colorLow'), mid: colorSetting(settings, 'colorMid'), high: colorSetting(settings, 'colorHigh'),
    text: colorSetting(settings, 'colorText'), guides: colorSetting(settings, 'colorGuides'),
    trace: colorSetting(settings, 'colorTrace', colorSetting(settings, 'colorText')),
  };
  css.overview = css.trace; css.played = css.low;
  css.bands = [css.low, css.mid, css.high];
  css.rgb = Object.fromEntries(['low', 'mid', 'high', 'text', 'trace', 'guides', 'overview', 'played'].map(name => [name, rgb(css[name])]));
  css.rgb.bands = [css.rgb.low, css.rgb.mid, css.rgb.high];
  css.key = [css.low, css.mid, css.high, css.text, css.trace, css.guides].join('|');
  return css;
}

export const spaced = name => name.toUpperCase().split(' ').map(word => word.split('').join(' ')).join('   ');

/** Drawing helpers bound to the shared appearance settings. `state.palette` is
 * replaced by the scene whenever a colour setting changes. */
export function createDraw(settings, state) {
  const labels = () => settings.labels !== false;
  const gridScale = () => clamp((settings.gridOpacity ?? .24) / .24, 0, 4);

  /** Text is the only thing "Show labels" hides; guides and markers stay. */
  function text(ctx, label, x, y, { size = 13, color = state.palette.guides, align = 'left', weight = 500, alpha = 1 } = {}) {
    if (!labels()) return;
    ctx.globalAlpha = clamp(alpha);
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, x, y);
    ctx.globalAlpha = 1;
  }

  /** A stroke at exactly the opacity given: legends, cursors, swatches. */
  function stroke(ctx, x1, y1, x2, y2, { color = state.palette.guides, alpha = 1, width = .75, dash = null } = {}) {
    if (!(alpha > 0)) return;
    ctx.globalAlpha = clamp(alpha);
    ctx.strokeStyle = color; ctx.lineWidth = width;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    if (dash) ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  /** A guide line: its opacity follows the "Guide opacity" setting, where the
   * default 0.24 reproduces the value given. */
  function rule(ctx, x1, y1, x2, y2, { alpha = .24, ...options } = {}) {
    stroke(ctx, x1, y1, x2, y2, { ...options, alpha: clamp(alpha * gridScale()) });
  }

  function ring(ctx, x, y, radius, { color = state.palette.guides, alpha = .24, width = .75, dash = null } = {}) {
    ctx.globalAlpha = clamp(alpha * gridScale());
    ctx.strokeStyle = color; ctx.lineWidth = width;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.stroke();
    if (dash) ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  /** A guide curve through parallel coordinate arrays. */
  function curve(ctx, xs, ys, count, { color = state.palette.guides, alpha = .24, width = .75 } = {}) {
    if (count < 2) return;
    ctx.globalAlpha = clamp(alpha * gridScale());
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(xs[0], ys[0]);
    for (let i = 1; i < count; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function box(ctx, x, y, w, h, { color = state.palette.guides, alpha = .24, width = .75 } = {}) {
    ctx.globalAlpha = clamp(alpha * gridScale());
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    ctx.globalAlpha = 1;
  }

  /** "01   TITLE" on the left and a small description on the right. */
  function header(ctx, number, title, x, right, meta = '') {
    if (settings.headers !== false) {
      text(ctx, `${settings.sectionNumbers === false ? '' : `0${number}   `}${title}`, x, HEADER_Y, { color: state.palette.text, size: 18 });
    }
    if (meta) text(ctx, meta, right, HEADER_Y, { size: 10, align: 'right' });
  }

  /** Tick labels "−8s … NOW" under a scrolling chart, with faint vertical guides. */
  function timeAxis(ctx, plot, seconds, { ticks = 4, y = AXIS_Y, guides = true } = {}) {
    for (let tick = 0; tick <= ticks; tick++) {
      const ago = seconds * (1 - tick / ticks), x = plot.x + tick / ticks * plot.w;
      if (guides) rule(ctx, x, plot.y, x, plot.y + plot.h, { alpha: ago === 0 ? .3 : .17 });
      text(ctx, ago === 0 ? 'NOW' : `−${+ago.toFixed(2)}s`, x, y, {
        size: 11, align: tick === 0 ? 'left' : tick === ticks ? 'right' : 'center', color: ago === 0 ? state.palette.text : state.palette.guides,
      });
    }
  }

  /** A row of label / large value / unit readouts with hairlines between them. */
  function tiles(ctx, items, x, pitch, { top = 446, value = 478, unit = 496, ruleTop = 436, ruleBottom = 500 } = {}) {
    items.forEach(([label, reading, caption, color], i) => {
      const tx = x + i * pitch;
      if (i) rule(ctx, tx - 14, ruleTop, tx - 14, ruleBottom, { alpha: .2 });
      text(ctx, label, tx, top, { size: 9 });
      text(ctx, reading, tx, value, { size: 25, color: color || state.palette.text });
      text(ctx, caption, tx, unit, { size: 9 });
    });
  }

  let ruler = null;
  /** Width of a label. */
  function measure(label, { size = 13, weight = 500 } = {}) {
    ruler ||= document.createElement('canvas').getContext('2d');
    ruler.font = `${weight} ${size}px ${FONT}`;
    return ruler.measureText(label).width;
  }

  /** A title in a column `room` wide, moved left by `offset` (see titleScroll)
   * with the next copy `gap` behind it. It fades out where it is cut off. The
   * canvas must hold nothing else at that height. */
  function runningTitle(ctx, label, x, y, room, { offset, gap }, { size = 13, ...options } = {}) {
    text(ctx, label, x - offset, y, { size, ...options });
    if (!gap || !labels()) return;
    const width = measure(label, { size, ...options }), top = y - size * 1.3, height = size * 1.8, fade = size * 1.6;
    text(ctx, label, x - offset + width + gap, y, { size, ...options });
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillRect(x - width - gap, top, width + gap, height);
    ctx.fillRect(x + room, top, width * 2 + gap, height);
    const edge = (from, to, strength) => {
      if (!(strength > 0)) return;
      const shade = ctx.createLinearGradient(from, 0, to, 0);
      shade.addColorStop(0, `rgba(0,0,0,${strength})`); shade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shade;
      ctx.fillRect(Math.min(from, to), top, Math.abs(to - from), height);
    };
    // Resting at its start, the title's first letters are not cut off.
    edge(x, x + fade, clamp(Math.min(offset, width + gap - offset) / fade));
    edge(x + room, x + room - fade, 1);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Shortens a title with an ellipsis where it is wider than its column. */
  function fit(ctx, label, width, { size = 13, weight = 500 } = {}) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (ctx.measureText(label).width <= width) return label;
    const letters = Array.from(label);
    let low = 0, high = letters.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (ctx.measureText(`${letters.slice(0, middle).join('').trimEnd()}…`).width <= width) low = middle; else high = middle - 1;
    }
    return `${letters.slice(0, low).join('').trimEnd()}…`;
  }

  return { text, stroke, rule, ring, curve, box, header, timeAxis, tiles, fit, measure, runningTitle, get labels() { return labels(); }, get palette() { return state.palette; } };
}
