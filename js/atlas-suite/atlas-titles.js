// The playing track, the mix's title and its number below an Atlas dashboard, in the
// quarter of the frame that the charts leave clear. They stand where the Atlas Mix
// visualisers have them. The times stay with the Track Overview above.
import * as THREE from 'three';
import { FRAME, textOf } from '../atlas-mix/mix-frame.js';
import { createTextBoard } from '../atlas-mix/mix-text.js';
import { writeMixTitle, writeTrack } from '../atlas-mix/mix-titles.js';
import { resolvePalette, W } from './suite-draw.js';

/** Adds the titles to a scene, which has to give its `renderer`. */
export const withTitles = createScene => (stage, settings) => {
  const inner = createScene(stage, settings), { renderer } = inner;
  const scene = new THREE.Scene(), camera = new THREE.Camera(), board = createTextBoard(scene);
  const put = (label, x, y, style) => board.text(label, x, y, style);
  let drawCalls = 0;

  function render(state = {}) {
    inner.render(state);
    drawCalls = renderer.info.render.calls;
    if (settings.labels === false) return;
    const { width, height } = renderer.domElement, palette = resolvePalette(settings);
    board.begin(width, height, width / W);
    if (state.analysis?.duration) writeTrack(board, put, { tracks: settings.setlist || [], time: state.time || 0, text: textOf(settings, 'stack'), palette, right: FRAME.right });
    writeMixTitle(board, put, settings, palette);
    board.end();
    renderer.render(scene, camera);
  }

  return {
    ...inner, render,
    getInfo: () => ({ ...inner.getInfo(), drawCalls, titles: board.getInfo() }),
    dispose() { board.dispose(); inner.dispose(); },
  };
};
