// The text at the bottom of the published videos: the playing track above the mix's
// title, and the mix's number on the right. Shared by the Atlas Mix visualisers and,
// below their charts, the Atlas ones. `put(label, x, y, style)` places a label.
import { animatedTrackText, sampleTrackTransition, splitTrackTitle } from '../setlist/setlist-model.js';
import { FRAME, STACK, TITLE_STYLE, stackLines } from './mix-frame.js';

/** The playing track: a large number beside the artist and, below, the title. Those
 * two are written and erased around every track start, and the number changes right
 * on it, as in Setlist Atlas. `tracks` are `{ time, title }` in order, `text` the
 * sizes (see textOf), and `right` is where the names have to end. */
export function writeTrack(board, put, { tracks, time, text, palette, right }) {
  const change = sampleTrackTransition(tracks, time), track = tracks[change.activeIndex];
  if (!track) return;
  const number = String(change.activeIndex + 1).padStart(2, '0'), numberStyle = { size: text.number.size, weight: STACK.numberWeight, color: palette.text }, nameStyle = { size: text.name.size, weight: STACK.nameWeight };
  // Digits differ in width. The names start beside the widest number there can be,
  // so they stand in the same place for every track.
  const widest = '0'.repeat(Math.max(2, String(tracks.length).length)), nameX = FRAME.left - board.inset(widest, numberStyle) + board.measure(widest, numberStyle) + STACK.gap * numberStyle.size;
  const { artist, title } = splitTrackTitle(track.title), room = Math.max(1, right - nameX), lines = stackLines(text, Boolean(artist));
  const write = (name, y, color) => put(animatedTrackText(board.fit(name, room, nameStyle), change), nameX, y, { ...nameStyle, color });
  put(number, FRAME.left - board.inset(number, numberStyle), lines.number, numberStyle);
  write(artist, lines.artist, palette.artist); write(title, lines.title, palette.text);
}

/** The mix's title at the left margin and its number at the right one. */
export function writeMixTitle(board, put, settings, palette) {
  const title = (settings.mixTitle || '').trim(), number = (settings.mixNumber || '').trim(), style = { ...TITLE_STYLE, color: palette.title };
  put(number, FRAME.right, FRAME.title, { ...style, align: 'right' });
  const room = FRAME.right - FRAME.left - (number ? board.measure(number, style) + 48 : 0);
  put(board.fit(title, room, style), FRAME.left, FRAME.title, style);
}
