import * as THREE from 'three';
import { createWaveformMinimap, rectToWorld } from '../monitor-charts.js';
import { formatTrackTime } from '../atlas/signal-atlas-setlist.js';
import { createPainter } from './suite-painter.js';
import { createDraw, resolvePalette, spaced, shortTime, W, H, LEFT, RIGHT, FULL } from './suite-draw.js';

const BLACK = new THREE.Color('#000000');
const RECTS = Object.freeze({
  charts: { x: .05, y: .086, w: .9, h: .4 },
  overview: { x: .06, y: .56, w: .88, h: .14 },
  textReserve: { x: 0, y: .75, w: 1, h: .25 },
});
const FULL_RECTS = Object.freeze({ charts: { x: 0, y: .08, w: 1, h: .92 }, textReserve: { x: 0, y: 1, w: 1, h: 0 } });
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
 * hard scissor. A variation marked `fullFrame` gets the whole frame instead: no
 * Track Overview, no reserved quarter, only the header and the two clocks. */
export function createSuiteScene(stage, settings, variation) {
  const full = variation.fullFrame === true;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setClearColor(BLACK, 1);
  renderer.autoClear = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', full ? `${variation.name}: the whole mix, filling the frame`
    : `${variation.name}: audio charts above track overview; lower quarter reserved for titles`);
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
  const minimap = full ? null : createWaveformMinimap(scene, RECTS.overview, {
    color: state.palette.overview, playedColor: state.palette.played, playheadColor: state.palette.overview,
    style: 'reflected-bars', barWidth: 2.3, barGap: .55,
  });
  const instance = variation.create({ settings, draw, charts, renderer });

  // Text and guides live on canvas layers that are redrawn only when what they
  // show changes; "under" layers sit beneath the painted geometry, "over" above.
  const px = (x, y, w, h) => ({ x: x / W, y: y / H, w: w / W, h: h / H });
  const layers = [
    makeLabelLayer('chrome', full ? px(FULL.left - 4, 30, FULL.right - FULL.left + 8, 54) : { x: .05, y: .032, w: .9, h: .05 }, 'under'),
    ...instance.layers.map(layer => makeLabelLayer(layer.name, px(...layer.rect), layer.order, layer)),
  ];
  if (full) layers.push(makeLabelLayer('clocks', px(FULL.left - 4, FULL.foot - 22, FULL.right - FULL.left + 8, 30), 'over'));
  else layers.push(
    makeLabelLayer('overviewHeader', { x: .06, y: .51, w: .88, h: .04 }, 'over'),
    // Room for the largest carets at both track edges, above the time labels.
    makeLabelLayer('overviewMarkers', { x: .05, y: .69, w: .9, h: .025 }, 'over'),
    makeLabelLayer('overviewFooter', { x: .055, y: .704, w: .89, h: .037 }, 'over'),
  );

  function makeLabelLayer(name, rect, order, source = null) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.renderOrder = order === 'under' ? 5 : 100;
    scene.add(mesh);
    return { name, rect, order, source, canvas, ctx, material, mesh, texture: null, key: '', uploads: 0, left: 0, top: 0, box: null };
  }

  function resizeLabels() {
    const deviceWidth = renderer.domElement.width, deviceHeight = renderer.domElement.height;
    for (const layer of layers) {
      const { canvas, rect, mesh, material } = layer;
      // Snap to whole device pixels so text is as sharp as on a 2D canvas.
      const left = Math.floor(rect.x * deviceWidth), top = Math.floor(rect.y * deviceHeight);
      const w = Math.max(1, Math.ceil((rect.x + rect.w) * deviceWidth) - left), h = Math.max(1, Math.ceil((rect.y + rect.h) * deviceHeight) - top);
      if (w !== canvas.width || h !== canvas.height || !layer.texture) {
        canvas.width = w; canvas.height = h;
        layer.texture?.dispose();
        layer.texture = new THREE.CanvasTexture(canvas);
        layer.texture.colorSpace = THREE.SRGBColorSpace;
        layer.texture.minFilter = THREE.LinearFilter;
        layer.texture.generateMipmaps = false;
        material.map = layer.texture;
        material.needsUpdate = true;
      }
      layer.left = left; layer.top = top;
      const box = rectToWorld({ x: left / deviceWidth, y: top / deviceHeight, w: w / deviceWidth, h: h / deviceHeight }, aspect, 0);
      layer.box = box;
      mesh.scale.set(box.width, box.height, 1);
      mesh.position.set(box.cx, box.cy, 0);
      layer.key = '';
    }
  }

  /** Moves, scales or fades a finished layer without redrawing it. `place` gives
   * `{ dx, dy, scale, x, y, alpha }` in design units; (x, y) is what `scale` keeps
   * in place. `snap` rounds the move to whole device pixels, for text that stays. */
  function placeLayers() {
    const unit = 100 / W;
    for (const { source, mesh, material, box } of layers) {
      if (!source?.place) continue;
      const { dx = 0, dy = 0, scale = 1, x = 0, y = 0, alpha = 1, snap = false } = source.place(frameState) || {};
      const pixels = renderer.domElement.width / W, moved = value => (snap ? Math.round(value * pixels) / pixels : value) * unit;
      const originX = x * unit - 50, originY = 50 / aspect - y * unit;
      mesh.scale.set(box.width * scale, box.height * scale, 1);
      mesh.position.set(originX + (box.cx - originX) * scale + moved(dx), originY + (box.cy - originY) * scale - moved(dy), 0);
      material.opacity = clamp(alpha);
      mesh.visible = alpha > 0;
    }
  }

  const metaText = hasAudio => hasAudio ? instance.meta?.(frameState) || `${variation.meta}  /  ${(sampleRate / 1000).toFixed(1)} kHz` : 'AN AUDIOVISUAL INSTRUMENT';

  function drawChrome(ctx, hasAudio) {
    if (full) {
      draw.rule(ctx, FULL.left, FULL.rule, FULL.right, FULL.rule);
      draw.text(ctx, spaced(variation.name), FULL.left, FULL.header, { color: state.palette.text, size: 21 });
      draw.text(ctx, metaText(hasAudio), FULL.right, FULL.header, { align: 'right', size: 18 });
      return;
    }
    draw.rule(ctx, LEFT, .073 * H, RIGHT, .073 * H);
    draw.text(ctx, spaced(variation.name), LEFT, .052 * H, { color: state.palette.text, size: 18 });
    draw.text(ctx, metaText(hasAudio), RIGHT, .051 * H, { align: 'right', size: 10 });
  }

  function drawMarkers(ctx, { markers, active, duration, time, markerSize }) {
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

  function drawLabels(time, hasAudio, duration) {
    const palette = state.palette;
    const timeOptions = { forceHours: duration >= 3600 };
    const clock = full ? shortTime : formatTrackTime;
    const elapsedText = clock(hasAudio ? time : 0, timeOptions);
    const remainingText = `−${clock(hasAudio ? duration - time : 0, timeOptions)}`;
    const progressText = hasAudio ? `${(clamp(time / duration) * 100).toFixed(1)}%` : '—';
    const markers = hasAudio ? settings.setlist || [] : [];
    let active = -1;
    for (let i = 0; i < markers.length; i++) if (markers[i].time <= time) active = i;
    const markerSize = Math.max(4, Math.min(24, Number.isFinite(settings.markerSize) ? settings.markerSize : 10));
    const overviewHeaderVisible = settings.headers !== false && (variation.id !== 'zoom' || settings.zoomOverviewHeader !== false);
    const settingsKey = `${settings.labels}|${settings.headers}|${overviewHeaderVisible}|${settings.sectionNumbers}|${settings.gridOpacity}|${palette.key}|${hasAudio}`;
    labelState = { time, duration, hasAudio, elapsedText, remainingText, markerCount: markers.length, activeMarker: active, markerSize };
    for (const layer of layers) {
      const key = `${settingsKey}|${layer.source ? layer.source.key(frameState)
        : layer.name === 'chrome' ? metaText(hasAudio)
        : layer.name === 'clocks' ? `${elapsedText}|${remainingText}`
        : layer.name === 'overviewHeader' ? progressText
        : layer.name === 'overviewFooter' ? `${elapsedText}|${remainingText}`
        : `${duration}|${markers.map(marker => marker.time).join(',')}|${active}|${markerSize}`}`;
      if (key === layer.key) continue;
      layer.key = key;
      const { ctx, canvas } = layer;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(renderer.domElement.width / W, 0, 0, renderer.domElement.height / H, -layer.left, -layer.top);
      ctx.globalAlpha = 1;
      if (layer.source) layer.source.draw(ctx, frameState);
      else if (layer.name === 'chrome') drawChrome(ctx, hasAudio);
      else if (layer.name === 'clocks') {
        draw.text(ctx, elapsedText, FULL.left, FULL.foot, { color: palette.text, size: 21 });
        draw.text(ctx, remainingText, FULL.right, FULL.foot, { color: palette.text, size: 21, align: 'right' });
      }
      else if (layer.name === 'overviewHeader') {
        if (overviewHeaderVisible) {
          draw.text(ctx, `${settings.sectionNumbers === false ? '' : `0${variation.overviewNumber}   `}TRACK OVERVIEW`, LEFT, .538 * H, { color: palette.text, size: 18 });
        }
        draw.text(ctx, progressText, RIGHT, .538 * H, { color: palette.text, size: 18, align: 'right' });
      } else if (layer.name === 'overviewFooter') {
        draw.text(ctx, elapsedText, LEFT, .73 * H, { color: palette.text, size: 18 });
        draw.text(ctx, remainingText, RIGHT, .73 * H, { color: palette.text, size: 18, align: 'right' });
      } else drawMarkers(ctx, { markers, active, duration, time, markerSize });
      layer.texture.needsUpdate = true;
      layer.uploads++;
    }
  }

  function updateColors() {
    const next = resolvePalette(settings);
    if (next.key === state.palette.key) return;
    state.palette = next;
    minimap?.setColors({ color: next.overview, playedColor: next.played, playheadColor: next.overview });
  }

  function resize(w, h, pixelRatio = Math.max(1, window.devicePixelRatio || 1)) {
    width = Math.max(2, Math.round(w)); height = Math.max(2, Math.round(h)); ratio = Math.max(.1, pixelRatio);
    aspect = width / height;
    renderer.setPixelRatio(ratio); renderer.setSize(width, height, false);
    camera.top = 50 / aspect; camera.bottom = -50 / aspect; camera.updateProjectionMatrix();
    charts.position.set(-50, 50 / aspect, 0);
    charts.scale.set(100 / W, -100 / aspect / H, 1);
    minimap?.layout(aspect); minimap?.setResolution(width, height, ratio);
    resizeLabels();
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
    placeLayers();
    minimap?.update({ progress: duration ? clamp(lastTime / duration) : 0 });
    renderer.setScissorTest(false); renderer.setViewport(0, 0, width, height);
    renderer.setClearColor(BLACK, 1); renderer.clear(true, true, true);
    if (!full) { renderer.setScissorTest(true); renderer.setScissor(0, height * .25, width, height * .75); }
    renderer.clearDepth(); renderer.render(scene, camera); renderer.setScissorTest(false);
  }

  function dispose() {
    disposed = true;
    instance.dispose?.();
    minimap?.dispose();
    painter.dispose();
    for (const layer of layers) { layer.mesh.geometry.dispose(); layer.material.dispose(); layer.texture?.dispose(); }
    renderer.dispose(); renderer.domElement.remove();
  }

  resize(stage.clientWidth || 1920, stage.clientHeight || 1080);
  minimap?.setPeaks(new Float32Array(1));
  return {
    canvas: renderer.domElement, resize, render, dispose,
    // The variations read the whole-track model at the playback time, so there
    // is no scrolling history to feed or clear.
    setHistoryFrames() {}, resetHistory() {},
    setOverview(peaks, rmsPeaks) { minimap?.setPeaks(peaks, rmsPeaks); for (const layer of layers) layer.key = ''; },
    setSampleRate(value) { if (Number.isFinite(value) && value > 0) sampleRate = value; },
    getInfo: () => ({
      canvasWidth: renderer.domElement.width, canvasHeight: renderer.domElement.height, pixelRatio: ratio,
      rectangles: full ? FULL_RECTS : RECTS, reservedTextFraction: full ? 0 : .25, background: '#000000', lastTime,
      suite: variation.id, name: variation.name, hasAudio: !frameState.idle,
      colors: { text: state.palette.text, trace: state.palette.trace, guides: state.palette.guides, bands: [...state.palette.bands], overview: state.palette.overview, played: state.palette.played },
      drawCalls: renderer.info.render.calls, painter: painter.getInfo(),
      labelFont: 'Inter', fontLoaded: document.fonts.check('500 11px "Inter"'), labelState,
      labelLayers: layers.map(layer => ({ name: layer.name, order: layer.order, width: layer.canvas.width, height: layer.canvas.height, uploads: layer.uploads })),
      readouts: instance.info?.() || {},
    }),
  };
}
