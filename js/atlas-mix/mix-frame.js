// What every Atlas Mix visualiser shares: where its text stands in the frame, and
// what the text and glow settings come to. Pure: no DOM, so Node can test it.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { formatTrackTime } from '../atlas/signal-atlas-setlist.js';

/** Margins and baselines in the 1920 × 1080 frame. The mix title and number stand
 * on the last line, the elapsed and remaining time on the line above them. */
export const FRAME = Object.freeze({ left: 114, middle: 960, right: 1806, header: 56, rule: 79, now: 978, title: 1020 });
export const CAPS = .74;                  // height of capital letters as a share of the text size
/** The mix title and number, spaced as in the published videos. */
export const TITLE_STYLE = Object.freeze({ size: 18, weight: 500, spacing: .6 });

/** Track time without a leading zero on the hours: 1:02:45. */
export const shortTime = (seconds, options) => formatTrackTime(seconds, options).replace(/^0(?=\d:\d\d:)/, '');

// ── Glow ─────────────────────────────────────────────────────────────────────

export const GLOW_DEFAULTS = Object.freeze({ glowPulses: true, pulseLevel: 100, pulseReach: 100, pulseSpeed: 100, dotSize: 7 });
export const GLOW_RANGES = Object.freeze({ pulseLevel: [0, 200], pulseReach: [25, 300], pulseSpeed: [25, 200], dotSize: [0, 20] });

/** `level`, `reach` and `speed` as factors, where 1 is the default look. With the
 * pulses switched off the level is 0: no travelling light and no halo. */
export function glowOf(settings) {
  const read = key => clamp(Number.isFinite(settings[key]) ? settings[key] : GLOW_DEFAULTS[key], ...GLOW_RANGES[key]);
  return {
    level: settings.glowPulses === false ? 0 : read('pulseLevel') / 100,
    reach: read('pulseReach') / 100, speed: read('pulseSpeed') / 100, dot: read('dotSize'),
  };
}

// ── Text ─────────────────────────────────────────────────────────────────────

/** Sizes in pixels and baselines as pixels above where the layout puts them. The
 * time is the same everywhere. Track numbers and names are kept separately for
 * each place they can stand in: a `row` between the times, or a layout of the
 * visualiser's own. A size of null follows the length of the setlist. */
export const TEXT_DEFAULTS = Object.freeze({
  duration: Object.freeze({ durationSize: 21, durationShift: 0 }),
  row: Object.freeze({ numberSize: 21, numberShift: 0, nameSize: 21, nameShift: 0 }),
  vessel: Object.freeze({ numberSize: 18, numberShift: 0, nameSize: 18, nameShift: 0 }),
  rings: Object.freeze({ numberSize: null, numberShift: 0, nameSize: null, nameShift: 0 }),
  seismic: Object.freeze({ numberSize: 31, numberShift: 0, nameSize: 31, nameShift: 0 }),
});
export const TEXT_RANGES = Object.freeze({
  durationSize: [12, 72], durationShift: [-60, 60], numberSize: [12, 160], numberShift: [-60, 60], nameSize: [12, 96], nameShift: [-60, 60],
});
/** A copy that can be changed, for the page's settings. */
export const textSettings = () => Object.fromEntries(Object.entries(TEXT_DEFAULTS).map(([place, values]) => [place, { ...values }]));

/** `{ duration, number, name }`, each `{ size, shift }`, for one place. */
export function textOf(settings, place) {
  const read = (group, key) => {
    const value = settings.text?.[group]?.[key] ?? TEXT_DEFAULTS[group][key];
    return value === null ? null : clamp(value, ...TEXT_RANGES[key]);
  };
  return {
    duration: { size: read('duration', 'durationSize'), shift: read('duration', 'durationShift') },
    number: { size: read(place, 'numberSize'), shift: read(place, 'numberShift') },
    name: { size: read(place, 'nameSize'), shift: read(place, 'nameShift') },
  };
}

/** The highest point of the line with the times, which pictures keep clear of.
 * `row`: the playing track's number and name stand on that line too. */
export const textTop = (text, row) => FRAME.now - Math.max(...(row ? [text.duration, text.number, text.name] : [text.duration]).map(({ size, shift }) => shift + CAPS * size));

/** How much a visualiser's picture is darkened behind a line of text at y. Below
 * the lowest point of the picture, its `floor`, there is nothing to darken. */
export const patchAt = ({ patch = 0, floor = Infinity }, y, size) => patch * clamp((floor - y + CAPS * size) / 12);

/** Where a track's number and name start, so that the two together stand in the
 * middle of the frame and clear of the times. `number`, `gap` and `name` are
 * widths; `room` is what the name may take up before it has to run. */
export function middleRow(number, gap, name, clockEnd) {
  const most = 2 * (Math.min(FRAME.middle - clockEnd.left, clockEnd.right - FRAME.middle) - 48);
  const numberX = FRAME.middle - Math.min(most, number + gap + name) / 2;
  return { numberX, nameX: numberX + number + gap, room: most - number - gap };
}

// ── Pen ──────────────────────────────────────────────────────────────────────

/** The bright point that writes, with a halo that swells with the bass. */
export function paintPen(painter, x, y, { level: glow, dot }, color, level, { size = dot, alpha = 1 } = {}) {
  if (!(size > 0)) return;
  if (glow > 0) { painter.glow(true); painter.bloom(x, y, size * (4.6 + 3.2 * level), color, .45 * glow * alpha); painter.glow(false); }
  painter.disk(x, y, size, color, alpha);
  painter.disk(x, y, size * .5, [1, 1, 1], .95 * alpha);
}
