/** The scene the shared player draws: a thin host that keeps exactly one
 * variation's scene alive and forwards the player's calls to it. Switching
 * builds the next scene before retiring the previous one, so the stage is never
 * empty, and hands each scene the analysis kind it was written for. */
export function createAtlasScene(stage, settings, variations, initial) {
  let inner = null, active = null, viewport = null, sampleRate = 0, switches = 0;

  // Renderers are replaced on every switch. Releasing the context straight away
  // keeps the page well below the browser's limit on live WebGL contexts.
  function retire(scene) {
    const context = scene.canvas.getContext('webgl2');
    scene.dispose();
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  function setVariation(id) {
    if (id === active) return;
    const variation = variations[id];
    if (!variation) throw new Error(`Unknown Atlas variation: ${id}`);
    const next = variation.createScene(stage, settings);
    const previous = inner;
    inner = next;
    active = id;
    switches++;
    if (previous) retire(previous);
    if (viewport) inner.resize(viewport.width, viewport.height, viewport.pixelRatio);
    if (sampleRate) inner.setSampleRate?.(sampleRate);
  }

  setVariation(initial);

  return {
    get canvas() { return inner.canvas; },
    get variation() { return active; },
    setVariation,
    resize(width, height, pixelRatio) {
      viewport = { width, height, pixelRatio };
      inner.resize(width, height, pixelRatio);
    },
    render(state = {}) {
      const analysis = state.analysis;
      const matches = analysis?.kind === variations[active].analysis;
      inner.render({ ...state, analysis: matches ? analysis.inner : null });
    },
    setHistoryFrames(rows) { inner.setHistoryFrames(rows); },
    resetHistory() { inner.resetHistory(); },
    setOverview(peaks, rmsPeaks) { inner.setOverview?.(peaks, rmsPeaks); },
    setSampleRate(value) {
      if (Number.isFinite(value) && value > 0) sampleRate = value;
      inner.setSampleRate?.(value);
    },
    getInfo: () => ({ variation: active, switches, ...inner.getInfo() }),
    dispose() { retire(inner); },
  };
}
