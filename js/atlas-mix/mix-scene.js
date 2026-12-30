// Host for one Atlas Mix visualiser: a picture of the whole mix that fills the
// frame, with the times, the track that is playing and the mix's title below it.
import * as THREE from 'three';
import { createLabelLayers } from '../atlas-suite/label-layers.js';
import { createPainter } from '../atlas-suite/suite-painter.js';
import { createDraw, resolvePalette, spaced, W, H } from '../atlas-suite/suite-draw.js';
import { clamp } from '../atlas-suite/suite-dsp.js';
import { createLineEngine } from './gpu-lines.js';
import { animatedTrackText, sampleTrackTransition, splitTrackTitle } from '../setlist/setlist-model.js';
import { FRAME, STACK, TITLE_STYLE, glowOf, middleRow, patchAt, shortTime, stackLines, textOf, textTop } from './mix-frame.js';
import { bassAt, pagesOf, smooth, startedAt } from './mix-model.js';
import { createTextBoard } from './mix-text.js';

const BLACK = new THREE.Color('#000000');
const REVEAL = .8;                        // seconds a new track's name takes to appear

/** A visualiser is `create({ settings, draw, renderer, scene, lines, board })`, which gives:
 * - `update(env)`: works out the state of a moment and points the `lines` at it,
 *   or draws a picture of its own for the back of the `scene`;
 * - `paint(painter, state, env)`: draws what moves, above the lines;
 * - `write(state, env)`: places its own text on the board;
 * - `meta(state, env)`: the description on the right of the header;
 * - `numberColor(state, env)`: a colour for the playing track's number, if not the
 *   first accent;
 * - `layers`: canvases for what seldom changes (see label-layers.js).
 * Any moment can be asked for in any order, and always looks the same.
 *
 * `names` says where the playing track's number and name stand: 'row' puts them
 * in the middle, between the times. 'stack' puts a large number beside the artist
 * and title above the mix title, and both times on the right. Anything else leaves
 * them to the visualiser.
 * `patch` is how much the picture is darkened behind text, and `floor` how far
 * down it reaches, for one that leaves the text at the bottom clear. */
export function createMixScene(stage, settings, variation) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setClearColor(BLACK, 1);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', `${variation.name}: the whole mix, filling the frame`);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-50, 50, 50 / (W / H), -50 / (W / H), -10, 10);
  camera.position.z = 5;
  // Painted shapes use a fixed 1920 × 1080 design coordinate system.
  const design = new THREE.Group();
  scene.add(design);
  let width = W, height = H, ratio = 1, disposed = false, sampleRate = 48000, lastTime = 0, frame = { idle: true }, readouts = {};
  const state = { palette: resolvePalette(settings) };
  const draw = createDraw(settings, state), painter = createPainter();
  painter.mesh.renderOrder = 50;
  design.add(painter.mesh);
  const lines = createLineEngine(scene), board = createTextBoard(scene);
  const instance = variation.create({ settings, draw, renderer, scene, lines, board });
  const layers = createLabelLayers(scene, renderer, instance.layers || []);

  function resize(w, h, pixelRatio = Math.max(1, window.devicePixelRatio || 1)) {
    width = Math.max(2, Math.round(w)); height = Math.max(2, Math.round(h)); ratio = Math.max(.1, pixelRatio);
    const aspect = width / height;
    renderer.setPixelRatio(ratio); renderer.setSize(width, height, false);
    camera.top = 50 / aspect; camera.bottom = -50 / aspect; camera.updateProjectionMatrix();
    design.position.set(-50, 50 / aspect, 0);
    design.scale.set(100 / W, -100 / aspect / H, 1);
    layers.resize(aspect);
  }

  /** Darkens the picture towards an edge of the frame. */
  function shade(from, to, strength) {
    const strips = 8, at = i => from + (to - from) * i / strips, alpha = i => strength * (1 - smooth(i / strips));
    for (let i = 0; i < strips; i++) painter.fade(0, at(i), W, at(i), W, at(i + 1), 0, at(i + 1), [0, 0, 0], alpha(i), alpha(i + 1));
  }

  /** Everything written around the picture. */
  function writeFrame(env) {
    const { A, time, duration, palette, text, chapter } = env;
    const put = (label, x, y, style) => board.text(label, x, y, { ...style, patch: patchAt(variation, y, style.size) });
    if (settings.headers !== false) {
      put(spaced(variation.name), FRAME.left, FRAME.header, { size: 21, color: palette.text });
      put(A ? instance.meta(frame, env) : 'AN AUDIOVISUAL INSTRUMENT', FRAME.right, FRAME.header, { size: 18, color: palette.guides, align: 'right' });
    }

    // The times, and between them the track that is playing.
    const stacked = variation.names === 'stack', clock = { size: text.duration.size, color: palette.text }, clockY = FRAME.now - text.duration.shift;
    const elapsed = shortTime(time, { forceHours: duration >= 3600 }), remaining = settings.remainingTime === false ? '' : `−${shortTime(duration - time, { forceHours: duration >= 3600 })}`;
    if (stacked) {
      const lines = stackLines(text);
      put(elapsed, FRAME.right, lines.elapsed, { ...clock, align: 'right' });
      put(remaining, FRAME.right, lines.remaining, { ...clock, align: 'right' });
      if (env.mix?.titled) writeStack(env, put);
    } else {
      put(elapsed, FRAME.left, clockY, clock);
      put(remaining, FRAME.right, clockY, { ...clock, align: 'right' });
    }
    if (variation.names === 'row' && chapter?.number) {
      const since = time - chapter.start, alpha = smooth(since / REVEAL), number = String(chapter.number).padStart(2, '0');
      const numberStyle = { size: text.number.size, color: instance.numberColor?.(frame, env) ?? palette.low, alpha }, nameStyle = { size: text.name.size, color: palette.text, alpha }, nameY = FRAME.now - text.name.shift;
      const { numberX, nameX, room } = middleRow(board.measure(number, numberStyle), .8 * Math.max(numberStyle.size, nameStyle.size), board.measure(chapter.title, nameStyle), env.clockEnd);
      put(number, numberX, FRAME.now - text.number.shift, numberStyle);
      board.running(chapter.title, nameX, nameY, room, since, { ...nameStyle, patch: patchAt(variation, nameY, nameStyle.size) });
    }

    const title = (settings.mixTitle || '').trim(), number = (settings.mixNumber || '').trim(), style = { ...TITLE_STYLE, color: palette.title };
    put(number, FRAME.right, FRAME.title, { ...style, align: 'right' });
    const room = FRAME.right - FRAME.left - (number ? board.measure(number, style) + 48 : 0);
    put(board.fit(title, room, style), FRAME.left, FRAME.title, style);
  }

  /** The playing track above the mix title. Its artist and title are written and
   * erased around every track start, and its number changes right on it, as in
   * Setlist Atlas. */
  function writeStack({ time, mix, palette, text, clockEnd }, put) {
    const tracks = mix.chapters.filter(chapter => chapter.number).map(({ start, title }) => ({ time: start, title }));
    const change = sampleTrackTransition(tracks, time), track = tracks[change.activeIndex];
    if (!track) return;
    const number = String(change.activeIndex + 1).padStart(2, '0'), numberStyle = { size: text.number.size, weight: STACK.numberWeight, color: palette.text }, nameStyle = { size: text.name.size, weight: STACK.nameWeight };
    // Digits differ in width. The names start beside the widest number there can be,
    // so they stand in the same place for every track.
    const widest = '0'.repeat(Math.max(2, String(mix.tracks).length)), nameX = FRAME.left - board.inset(widest, numberStyle) + board.measure(widest, numberStyle) + STACK.gap * numberStyle.size;
    const { artist, title } = splitTrackTitle(track.title), room = Math.max(1, clockEnd.right - STACK.clear - nameX), lines = stackLines(text, Boolean(artist));
    const write = (name, y, color) => put(animatedTrackText(board.fit(name, room, nameStyle), change), nameX, y, { ...nameStyle, color });
    put(number, FRAME.left - board.inset(number, numberStyle), lines.number, numberStyle);
    write(artist, lines.artist, palette.artist); write(title, lines.title, palette.text);
  }

  function render({ time = 0, analysis = null } = {}) {
    if (disposed) return;
    lastTime = Math.max(0, Number.isFinite(time) ? time : 0);
    const A = analysis?.model || null, duration = A ? A.duration : 0, now = Math.min(lastTime, duration);
    sampleRate = analysis?.sampleRate || sampleRate;
    const palette = resolvePalette(settings);
    if (palette.key !== state.palette.key) state.palette = palette;
    const deviceWidth = renderer.domElement.width, deviceHeight = renderer.domElement.height, scale = deviceWidth / W;
    const mix = A && pagesOf(A, settings.setlist, settings.mixBpm), glow = glowOf(settings), text = textOf(settings, variation.names);
    // Where the two times end, measured with the widest digits.
    const digits = shortTime(duration).replace(/\d/g, '0'), clock = { size: text.duration.size };
    const clockEnd = { left: FRAME.left + board.measure(digits, clock), right: FRAME.right - board.measure(`−${digits}`, clock) };
    const env = {
      A, time: now, duration, mix, scale, glow, text, clockEnd, textTop: variation.names === 'stack' ? stackLines(text).top : textTop(text, variation.names === 'row' && mix?.titled), settings, palette: state.palette,
      chapter: mix && mix.chapters[startedAt(mix.chapters, now)], page: mix && mix.pages[startedAt(mix.pages, now)],
    };
    lines.begin({ width: deviceWidth, height: deviceHeight, scale, time: now, palette: state.palette, pulse: A ? glow.level : 0, level: ago => bassAt(A, now - ago) });
    frame = instance.update(env) || { idle: true };
    readouts = { ...instance.info?.(frame, env), ...(A && { bpm: 60 / env.page.beat, timed: env.page.timed, track: env.chapter.number, tracks: mix.tracks }) };

    painter.begin(scale);
    if (variation.shade && A && draw.labels) {
      if (settings.headers !== false) shade(0, variation.shade.top, variation.shade.strength);
      shade(H, H - variation.shade.bottom, variation.shade.strength);
    }
    if (variation.rule && settings.headers !== false) {
      // On one row of device pixels, or the rule would blur over two.
      painter.line(FRAME.left, (Math.floor(FRAME.rule * scale) + .5) / scale, FRAME.right, (Math.floor(FRAME.rule * scale) + .5) / scale, .75, state.palette.rgb.guides, guide(.24));
    }
    instance.paint(painter, frame, env);
    painter.end();
    board.begin(deviceWidth, deviceHeight, scale);
    if (draw.labels) { writeFrame(env); instance.write?.(frame, env); }
    board.end();
    layers.update(`${settings.labels}|${settings.gridOpacity}|${state.palette.key}|${Boolean(A)}`, frame);

    renderer.setScissorTest(false); renderer.setViewport(0, 0, width, height);
    renderer.setClearColor(BLACK, 1); renderer.clear(true, true, true);
    renderer.render(scene, camera);
  }

  /** Opacity of a guide line; the default setting, 0.24, leaves it as given. */
  const guide = alpha => clamp(alpha * clamp((settings.gridOpacity ?? .24) / .24, 0, 4));

  function dispose() {
    disposed = true;
    instance.dispose?.();
    lines.dispose(); board.dispose(); painter.dispose(); layers.dispose();
    renderer.dispose(); renderer.domElement.remove();
  }

  resize(stage.clientWidth || W, stage.clientHeight || H);
  return {
    canvas: renderer.domElement, resize, render, dispose,
    // Everything is read from the whole-track model at the playback time, so
    // there is no scrolling history to feed or clear.
    setHistoryFrames() {}, resetHistory() {}, setOverview() {},
    setSampleRate(value) { if (Number.isFinite(value) && value > 0) sampleRate = value; },
    getInfo: () => ({
      canvasWidth: renderer.domElement.width, canvasHeight: renderer.domElement.height, pixelRatio: ratio,
      reservedTextFraction: 0, background: '#000000', lastTime, sampleRate, id: variation.id, name: variation.name, hasAudio: !frame.idle,
      drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, painter: painter.getInfo(), text: board.getInfo(),
      labelFont: 'Inter', fontLoaded: document.fonts.check('500 11px "Inter"'), labelLayers: layers.getInfo(), readouts,
    }),
  };
}
