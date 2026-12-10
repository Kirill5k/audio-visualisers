const abortError = () => new DOMException('Audio analysis was replaced or reset', 'AbortError');

/** Whole-track analyses of the loaded audio, one per kind. A variation that has
 * been shown once for this track comes back without analysing again.
 * `kinds[kind]` supplies `create(settings)` and `key(settings, sampleRate)`;
 * a kind whose key changes (Pulse bands, for example) is analysed afresh. */
export function createAnalysisPool(kinds, settings) {
  let buffer = null;
  const loaded = new Map(), retired = new Set(), idle = new Map();

  function clear() {
    for (const entry of [...loaded.values(), ...retired]) entry.analysis.dispose();
    loaded.clear();
    retired.clear();
    buffer = null;
  }

  return {
    /** An unloaded analysis of this kind, for the page before any audio is chosen. */
    idle(kind) {
      const key = kinds[kind].key(settings);
      const current = idle.get(kind);
      if (current?.key === key) return current.analysis;
      current?.analysis.dispose();
      const analysis = kinds[kind].create(settings);
      idle.set(kind, { key, analysis });
      return analysis;
    },
    async load(kind, input, options = {}) {
      if (input !== buffer) { clear(); buffer = input; }
      const key = kinds[kind].key(settings, input?.sampleRate);
      const hit = loaded.get(kind);
      if (hit?.key === key) { options.onProgress?.(1); return hit; }
      const analysis = kinds[kind].create(settings);
      try {
        await analysis.load(input, options);
      } catch (error) {
        analysis.dispose();
        throw error;
      }
      if (buffer !== input) { analysis.dispose(); throw abortError(); }
      // The entry this one replaces may still be on screen; it is disposed when
      // the analysis showing it lets go, or when the track changes.
      if (hit) retired.add(hit);
      const entry = { kind, key, analysis };
      loaded.set(kind, entry);
      return entry;
    },
    release(entry) {
      if (!retired.delete(entry)) return;
      entry.analysis.dispose();
    },
    clear,
    getInfo: () => ({ kinds: [...loaded.keys()], retired: retired.size }),
  };
}

/** The analysis object the shared player owns. It presents whichever pooled
 * analysis the active variation needs, so the player's load, seek, reanalyse
 * and export paths work unchanged for every variation.
 *
 * `begin()` is called at the start of each load and returns the `kind` to load
 * and a `commit()` to run once it is ready (this is where a pending variation
 * takes over the stage). `currentKind()` names the kind shown before any load. */
export function createAtlasAnalysis(pool, { begin, currentKind }) {
  let entry = null, disposed = false;
  const inner = () => entry?.analysis || pool.idle(currentKind());

  function release() {
    if (entry) pool.release(entry);
    entry = null;
  }

  return {
    get kind() { return entry?.kind || currentKind(); },
    get inner() { return inner(); },
    async load(input, options) {
      if (disposed) throw new Error('Audio analysis has been disposed');
      const request = begin();
      release();
      const next = await pool.load(request.kind, input, options);
      if (disposed) { pool.release(next); throw abortError(); }
      entry = next;
      request.commit();
      return next.analysis.getInfo();
    },
    getRange: (...args) => inner().getRange(...args),
    getFrame: (...args) => inner().getFrame(...args),
    getCachedFrame: (...args) => inner().getCachedFrame(...args),
    prefetch: (...args) => inner().prefetch(...args),
    sampleAt: (...args) => inner().sampleAt(...args),
    getLevels: (...args) => inner().getLevels(...args),
    reset: () => inner().reset(),
    getInfo: () => ({ ...inner().getInfo(), kind: entry?.kind || currentKind() }),
    dispose() { disposed = true; release(); },
    get buffer() { return entry ? entry.analysis.buffer : null; },
    get peaks() { return entry ? entry.analysis.peaks : null; },
    get rmsPeaks() { return entry ? entry.analysis.rmsPeaks : null; },
    get duration() { return entry ? entry.analysis.duration : 0; },
    get sampleRate() { return entry ? entry.analysis.sampleRate : 0; },
  };
}
