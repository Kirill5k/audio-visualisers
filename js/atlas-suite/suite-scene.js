import * as THREE from 'three';
import { createWaveformMinimap, rectToWorld } from '../monitor-charts.js';
import { formatTrackTime } from '../atlas/signal-atlas-setlist.js';
import { createLabelLayers } from './label-layers.js';
import { createPainter } from './suite-painter.js';
import { createDraw, resolvePalette, spaced, W, H, LEFT, RIGHT } from './suite-draw.js';

const BLACK = new THREE.Color('#000000');
const RECTS = Object.freeze({
  charts: { x: .05, y: .086, w: .9, h: .4 },
  overview: { x: .06, y: .56, w: .88, h: .14 },
  textReserve: { x: 0, y: .75, w: 1, h: .25 },
});
const clamp = value => Math.max(0, Math.min(1, value));
/** Where the Track Overview's bars are drawn, in design units. */
export const OVERVIEW_BOX = (() => {
  const box = rectToWorld(RECTS.overview, W / H), unit = W / 100;
  return Object.freeze({ x: (box.left + 50) * unit, y: (50 / (W / H) - box.top) * unit, w: box.width * unit, h: box.height * unit });
})();

/** Host for one suite variation. The variation describes its moving geometry
 * to a mesh painter every frame and its text and guides to keyed label layers;
 * the host owns the renderer, the Track Overview and the shared chrome. All
 * drawing shares the capture canvas; the last quarter is also protected by a
 * hard scissor. */
export function createSuiteScene(stage, settings, variation) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setClearColor(BLACK, 1);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', `${variation.name}: audio charts above track overview; lower quarter reserved for titles`);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-50, 50, 50 / (16 / 9), -50 / (16 / 9), -10, 10);
  camera.position.z = 5;
  // Chart geometry uses a fixed 1920 × 1080 design coordinate system.
  const charts = new THREE.Group();
  scene.add(charts);
  let width = 1920, height = 1080, ratio = 1, aspect = 16 / 9;
  let disposed = false, sampleRate = 48000, lastTime = 0, labelState = null, frameState = { idle: true };
  const state = { palette: resolvePalette(settings) };
  const draw = createDraw(settings, state);
  const painter = createPainter();
  painter.mesh.renderOrder = 50;
  charts.add(painter.mesh);
  const minimap = createWaveformMinimap(scene, RECTS.overview, {
    color: state.palette.overview, playedColor: state.palette.played, playheadColor: state.palette.overview,
    style: 'reflected-bars', barWidth: 2.3, barGap: .55,
  });
  const instance = variation.create({ settings, draw, charts, renderer });

  // Text and guides live on canvas layers that are redrawn only when what they
  // show changes. The variation's own sit between the shared chrome and footer.
  const own = instance.layers.map(layer => ({ ...layer, key: () => layer.key(frameState), draw: ctx => layer.draw(ctx, frameState) }));
  const labels = createLabelLayers(scene, renderer, [
    { name: 'chrome', rect: [.05 * W, .032 * H, .9 * W, .05 * H], order: 'under', key: () => sampleRate, draw: drawChrome },
    ...own,
    { name: 'overviewHeader', rect: [.06 * W, .51 * H, .88 * W, .04 * H], order: 'over', key: s => s.progressText, draw: drawOverviewHeader },
    // Room for the largest carets at both track edges, above the time labels.
    { name: 'overviewMarkers', rect: [.05 * W, .69 * H, .9 * W, .025 * H], order: 'over', key: s => `${s.duration}|${s.markers.map(marker => marker.time).join(',')}|${s.activeMarker}|${s.markerSize}`, draw: drawMarkers },
    { name: 'overviewFooter', rect: [.055 * W, .704 * H, .89 * W, .037 * H], order: 'over', key: s => `${s.elapsedText}|${s.remainingText}`, draw: drawOverviewFooter },
  ]);

  function drawChrome(ctx, { hasAudio }) {
    draw.rule(ctx, LEFT, .073 * H, RIGHT, .073 * H);
    draw.text(ctx, spaced(variation.name), LEFT, .052 * H, { color: state.palette.text, size: 18 });
    draw.text(ctx, hasAudio ? `${variation.meta}  /  ${(sampleRate / 1000).toFixed(1)} kHz` : 'AN AUDIOVISUAL INSTRUMENT', RIGHT, .051 * H, { align: 'right', size: 10 });
  }

  function drawMarkers(ctx, { markers, activeMarker: active, duration, time, markerSize }) {
    // Track-start carets remain visible even with text labels hidden.
    const tipY = (RECTS.overview.y + RECTS.overview.h) * H - 5;
    const halfWidth = markerSize / 2, markerHeight = markerSize * .65;
    for (let i = 0; i < markers.length; i++) {
      const marker = markers[i];
      if (marker.time < 0 || marker.time >= duration) continue;
      const x = OVERVIEW_BOX.x + marker.time / duration * OVERVIEW_BOX.w;
      ctx.globalAlpha = i === active ? 1 : marker.time < time ? .65 : .9;
      ctx.fillStyle = i === active ? state.palette.overview : state.palette.played;
      ctx.beginPath();
      ctx.moveTo(x, tipY);
      ctx.lineTo(x + halfWidth, tipY + markerHeight);
      ctx.lineTo(x - halfWidth, tipY + markerHeight);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawOverviewHeader(ctx, { headerVisible, progressText }) {
    if (headerVisible) {
      draw.text(ctx, `${settings.sectionNumbers === false ? '' : `0${variation.overviewNumber}   `}TRACK OVERVIEW`, LEFT, .538 * H, { color: state.palette.text, size: 18 });
    }
    draw.text(ctx, progressText, RIGHT, .538 * H, { color: state.palette.text, size: 18, align: 'right' });
  }

  function drawOverviewFooter(ctx, { elapsedText, remainingText }) {
    draw.text(ctx, elapsedText, LEFT, .73 * H, { color: state.palette.text, size: 18 });
    draw.text(ctx, remainingText, RIGHT, .73 * H, { color: state.palette.text, size: 18, align: 'right' });
  }

  function drawLabels(time, hasAudio, duration) {
    const timeOptions = { forceHours: duration >= 3600 };
    const markers = hasAudio ? settings.setlist || [] : [];
    let active = -1;
    for (let i = 0; i < markers.length; i++) if (markers[i].time <= time) active = i;
    labelState = {
      time, duration, hasAudio, markers, activeMarker: active,
      elapsedText: formatTrackTime(hasAudio ? time : 0, timeOptions),
      remainingText: `−${formatTrackTime(hasAudio ? duration - time : 0, timeOptions)}`,
      progressText: hasAudio ? `${(clamp(time / duration) * 100).toFixed(1)}%` : '—',
      markerSize: Math.max(4, Math.min(24, Number.isFinite(settings.markerSize) ? settings.markerSize : 10)),
      headerVisible: settings.headers !== false && (variation.id !== 'zoom' || settings.zoomOverviewHeader !== false),
    };
    labels.update(`${settings.labels}|${settings.headers}|${labelState.headerVisible}|${settings.sectionNumbers}|${settings.gridOpacity}|${state.palette.key}|${hasAudio}`, labelState);
  }

  function updateColors() {
    const next = resolvePalette(settings);
    if (next.key === state.palette.key) return;
    state.palette = next;
    minimap.setColors({ color: next.overview, playedColor: next.played, playheadColor: next.overview });
  }

  function resize(w, h, pixelRatio = Math.max(1, window.devicePixelRatio || 1)) {
    width = Math.max(2, Math.round(w)); height = Math.max(2, Math.round(h)); ratio = Math.max(.1, pixelRatio);
    aspect = width / height;
    renderer.setPixelRatio(ratio); renderer.setSize(width, height, false);
    camera.top = 50 / aspect; camera.bottom = -50 / aspect; camera.updateProjectionMatrix();
    charts.position.set(-50, 50 / aspect, 0);
    charts.scale.set(100 / W, -100 / aspect / H, 1);
    minimap.layout(aspect); minimap.setResolution(width, height, ratio);
    labels.resize(aspect);
  }

  function render({ time = 0, analysis = null } = {}) {
    if (disposed) return;
    lastTime = Math.max(0, Number.isFinite(time) ? time : 0);
    const A = analysis?.model || null, duration = A ? A.duration : 0;
    sampleRate = analysis?.sampleRate || sampleRate;
    updateColors();
    const scale = renderer.domElement.width / W;
    const env = { A, time: A ? Math.min(lastTime, duration) : 0, palette: state.palette, settings, scale };
    frameState = instance.update(env) || { idle: true };
    painter.begin(scale);
    instance.paint(painter, frameState, env);
    painter.end();
    drawLabels(env.time, Boolean(A), duration);
    minimap.update({ progress: duration ? clamp(lastTime / duration) : 0 });
    renderer.setScissorTest(false); renderer.setViewport(0, 0, width, height);
    renderer.setClearColor(BLACK, 1); renderer.clear(true, true, true);
    renderer.setScissorTest(true);
    renderer.setScissor(0, height * .25, width, height * .75);
    renderer.clearDepth(); renderer.render(scene, camera); renderer.setScissorTest(false);
  }

  function dispose() {
    disposed = true;
    instance.dispose?.();
    minimap.dispose();
    painter.dispose();
    labels.dispose();
    renderer.dispose(); renderer.domElement.remove();
  }

  resize(stage.clientWidth || 1920, stage.clientHeight || 1080);
  minimap.setPeaks(new Float32Array(1));
  return {
    renderer, canvas: renderer.domElement, resize, render, dispose,
    // The variations read the whole-track model at the playback time, so there
    // is no scrolling history to feed or clear.
    setHistoryFrames() {}, resetHistory() {},
    setOverview(peaks, rmsPeaks) { minimap.setPeaks(peaks, rmsPeaks); labels.invalidate(); },
    setSampleRate(value) { if (Number.isFinite(value) && value > 0) sampleRate = value; },
    getInfo: () => ({
      canvasWidth: renderer.domElement.width, canvasHeight: renderer.domElement.height, pixelRatio: ratio,
      rectangles: RECTS, reservedTextFraction: .25, background: '#000000', lastTime,
      suite: variation.id, name: variation.name, hasAudio: !frameState.idle,
      colors: { text: state.palette.text, trace: state.palette.trace, guides: state.palette.guides, bands: [...state.palette.bands], overview: state.palette.overview, played: state.palette.played },
      drawCalls: renderer.info.render.calls, painter: painter.getInfo(),
      labelFont: 'Inter', fontLoaded: document.fonts.check('500 11px "Inter"'), labelState,
      labelLayers: labels.getInfo(),
      readouts: instance.info?.() || {},
    }),
  };
}
