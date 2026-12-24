import { createSpectralPlayer } from '../terrain/spectral-player.js';
import { parseSetlist } from '../atlas/signal-atlas-setlist.js';
import { PULSE_DEFAULT_BANDS, PULSE_FFT_SIZE, PULSE_SMOOTHING, validatePulseAnalysisOptions } from '../pulse/pulse-analysis-core.js';
import { PULSE_COLOR_PRESETS, PULSE_TRACE_DEFAULTS, PULSE_CHARTS } from '../pulse/pulse-settings.js';
import { ANALYSES, VARIATIONS, VARIATION_IDS, DEFAULT_VARIATION } from './atlas-variations.js';
import { createAnalysisPool, createAtlasAnalysis } from './atlas-analysis.js';
import { createAtlasScene } from './atlas-scene.js';
import { ZOOM_TIMING_DEFAULTS, zoomTiming } from './zoom-model.js';
import { SEISMIC_DEFAULTS, RINGS_DEFAULTS, BPM_RANGE } from './mix-model.js';

const $ = id => document.getElementById(id);
const COLOR_PRESETS = Object.fromEntries(Object.entries(PULSE_COLOR_PRESETS).map(([id, preset]) => [id, {
  ...preset, colors: { ...preset.colors, colorTrace: preset.colors.colorText },
}]));
const COLORS = COLOR_PRESETS.atlas.colors;
const SCOPE_DEFAULTS = Object.freeze({ scopeWindow: 46, scopeTraces: 10, scopeAutoGain: true, scopeGain: 1, scopeThickness: 1.7, scopeGlow: .16 });
const variationFromHash = () => {
  const id = decodeURIComponent(location.hash.slice(1)).toLowerCase();
  return Object.hasOwn(VARIATIONS, id) ? id : null;
};

// One settings object for every variation. Appearance, setlist and transport are
// shared; the remaining keys belong to the variation named beside them.
const settings = {
  variation: variationFromHash() || DEFAULT_VARIATION,
  ...COLORS, gridOpacity: .24, labels: true, headers: true, sectionNumbers: true, markerSize: 10, setlist: [],
  // Pulse
  ...PULSE_TRACE_DEFAULTS,
  bands: PULSE_DEFAULT_BANDS.map(band => ({ ...band })), fftSize: PULSE_FFT_SIZE, smoothing: PULSE_SMOOTHING,
  historySeconds: 15, energyGain: 1, leftChart: 'rhythm-lanes', rightChart: 'energy-ribbons',
  // Phosphor
  ...SCOPE_DEFAULTS, sparkSeconds: 10, alerts: true, sectionOrder: 'telemetry-scope',
  // Density
  heatColors: 'fire', spectrumRise: 40, spectrumFall: 200, spectrumWidth: 2,
  // Zoom
  zoomOverviewHeader: true, ...ZOOM_TIMING_DEFAULTS,
  // Seismic and Rings
  ...SEISMIC_DEFAULTS, ...RINGS_DEFAULTS, mixBpm: null,
};

const pool = createAnalysisPool(ANALYSES, settings);
let scene = null;
// The variation a running switch is moving to. It takes over the stage only
// once its analysis of the loaded track is ready.
let pendingVariation = null;

function showVariation(id) {
  scene.setVariation(id);
  settings.variation = id;
  updateVariationControls();
}

function updateVariationControls() {
  const id = settings.variation, variation = VARIATIONS[id];
  for (const button of document.querySelectorAll('#variations button')) {
    button.setAttribute('aria-pressed', String(button.dataset.variation === id));
  }
  for (const element of document.querySelectorAll('#panel [data-for]')) {
    element.hidden = !element.dataset.for.split(' ').includes(id);
  }
  $('variationEyebrow').textContent = variation.eyebrow;
  $('variationSummary').textContent = variation.summary;
  $('compositionText').textContent = variation.fullFrame ? 'Fills the whole frame.' : 'Bottom 25% left clear for your titles.';
  $('stage').setAttribute('aria-label', `Atlas · ${variation.title}: ${variation.summary}`);
  document.title = `Atlas · ${variation.name} — Audio Visualiser`;
  if (variationFromHash() !== id) history.replaceState(null, '', `#${id}`);
}

window.atlas = await createSpectralPlayer({
  name: 'Atlas', slug: 'atlas', settings,
  createScene: (stage, sceneSettings) => (scene = createAtlasScene(stage, sceneSettings, VARIATIONS, settings.variation)),
  analysisFactory: () => createAtlasAnalysis(pool, {
    currentKind: () => VARIATIONS[settings.variation].analysis,
    begin() {
      const id = pendingVariation || settings.variation;
      return { kind: VARIATIONS[id].analysis, commit() { if (id !== settings.variation) showVariation(id); } };
    },
  }),
  // The longest window any variation scrolls (Pulse, 60 s) and the longest
  // warm-up (Phosphor's alert lookback), so no setting ever rebuilds history.
  historySeconds: 60, historyPaddingFrames: 150,
  previewAspect: 16 / 9,
  controls: [...Object.keys(PULSE_TRACE_DEFAULTS), 'historySeconds', 'energyGain',
    ...Object.keys(SCOPE_DEFAULTS), 'sparkSeconds', 'alerts',
    'spectrumRise', 'spectrumFall', 'spectrumWidth',
    ...Object.keys(SEISMIC_DEFAULTS), ...Object.keys(RINGS_DEFAULTS),
    'gridOpacity', 'labels', 'headers', 'zoomOverviewHeader', 'zoomBpmSync', 'sectionNumbers', 'markerSize'],
  quality: () => ({ ...VARIATIONS[settings.variation].quality?.(settings), reservedTextFraction: VARIATIONS[settings.variation].fullFrame ? 0 : .25 }),
  extend(player) {
    const { audio, bind } = player;
    let setlistResult = parseSetlist('');
    const bandNames = ['kick', 'snare', 'hats'];
    const analysisIds = [...bandNames.flatMap(name => [name + 'Min', name + 'Max']), 'fftSize', 'smoothing'];

    // ── Variations ──────────────────────────────────────────────────────────
    $('variations').replaceChildren(...VARIATION_IDS.map((id, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'action glass';
      button.dataset.variation = id;
      button.textContent = VARIATIONS[id].name;
      button.title = `${VARIATIONS[id].title} · ${(index + 1) % 10}`;
      return button;
    }));

    async function switchVariation(id) {
      if (!Object.hasOwn(VARIATIONS, id)) throw new RangeError(`Unknown Atlas variation: ${id}`);
      if (player.locked) return false;
      if (id === settings.variation) return true;
      if (!audio.hasAudio) {
        showVariation(id);
        player.invalidate();
        return true;
      }
      // Reanalysing keeps the track, position and play state. The stage changes
      // when the new analysis is ready; a failure leaves the current variation.
      pendingVariation = id;
      try {
        return await player.reanalyze();
      } finally {
        pendingVariation = null;
        if (settings.variation !== id) updateVariationControls();
      }
    }

    bind('variations', 'click', event => {
      const button = event.target.closest('button[data-variation]');
      if (button) return switchVariation(button.dataset.variation);
    });
    // Route shortcuts and edited URLs through the buttons, so they respect the
    // same locks and report errors the same way.
    const press = id => document.querySelector(`#variations button[data-variation="${id}"]`)?.click();
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName))) return;
      // 1–9, then 0 for the tenth.
      const index = /^Digit\d$/.test(event.code) ? (Number(event.code.slice(5)) + 9) % 10 : -1;
      if (index < 0 || index >= VARIATION_IDS.length) return;
      event.preventDefault();
      press(VARIATION_IDS[index]);
    });
    window.addEventListener('hashchange', () => {
      const id = variationFromHash();
      if (id && id !== settings.variation) press(id);
    });

    // ── Pulse ───────────────────────────────────────────────────────────────
    function syncAnalysisControls() {
      const info = player.analysis.getInfo();
      if (info.kind === 'pulse' && info.loaded) settings.bands = info.bands.map(band => ({ ...band }));
      settings.bands.forEach((band, index) => {
        $(bandNames[index] + 'Min').value = String(band.min);
        $(bandNames[index] + 'Max').value = String(band.max);
      });
      const maximum = Math.min(22000, (player.analysis.sampleRate || 48000) / 2);
      for (const name of bandNames) {
        $(name + 'Min').max = String(maximum - 1);
        $(name + 'Max').max = String(maximum);
      }
      $('fftSize').value = String(settings.fftSize);
      $('smoothing').value = String(settings.smoothing);
      $('smoothingValue').textContent = settings.smoothing.toFixed(2);
      for (const id of analysisIds) $(id).removeAttribute('aria-invalid');
      $('bandStatus').dataset.invalid = 'false';
      $('bandStatus').textContent = 'Applied to rhythm lanes and energy ribbons · Low, Mid and High ranges.';
      player.invalidate();
    }

    async function applyAnalysisSettings(draft) {
      if (player.locked) return;
      let next;
      try {
        next = validatePulseAnalysisOptions(draft, player.analysis.sampleRate || 48000);
      } catch (error) {
        for (const id of analysisIds) $(id).setAttribute('aria-invalid', 'true');
        $('bandStatus').dataset.invalid = 'true';
        $('bandStatus').textContent = error.message;
        return;
      }
      const previous = { bands: settings.bands, fftSize: settings.fftSize, smoothing: settings.smoothing };
      const changed = JSON.stringify(previous) !== JSON.stringify(next);
      Object.assign(settings, next);
      $('bandStatus').dataset.invalid = 'false';
      $('bandStatus').textContent = audio.hasAudio && changed ? 'Updating audio analysis…' : 'Frequency bands applied.';
      try {
        if (audio.hasAudio && changed) await player.reanalyze();
        syncAnalysisControls();
      } catch (error) {
        Object.assign(settings, previous);
        syncAnalysisControls();
        $('bandStatus').dataset.invalid = 'true';
        $('bandStatus').textContent = `Previous settings retained: ${error.message}`;
        throw error;
      }
    }

    function readAnalysisDraft() {
      return {
        bands: bandNames.map(name => ({ min: Number($(name + 'Min').value), max: Number($(name + 'Max').value) })),
        fftSize: Number($('fftSize').value), smoothing: Number($('smoothing').value),
      };
    }

    for (const key of ['leftChart', 'rightChart']) bind(key, 'change', event => {
      if (player.locked || !Object.hasOwn(PULSE_CHARTS, event.target.value)) return;
      const other = key === 'leftChart' ? 'rightChart' : 'leftChart';
      if (settings[other] === event.target.value) settings[other] = settings[key];
      settings[key] = event.target.value;
      $('leftChart').value = settings.leftChart;
      $('rightChart').value = settings.rightChart;
      $('chartStatus').textContent = `${PULSE_CHARTS[settings.leftChart]} · ${PULSE_CHARTS[settings.rightChart]}`;
      player.invalidate();
    });
    bind('applyBandsBtn', 'click', () => applyAnalysisSettings(readAnalysisDraft()));
    bind('resetBandsBtn', 'click', () => applyAnalysisSettings({ bands: PULSE_DEFAULT_BANDS, fftSize: PULSE_FFT_SIZE, smoothing: PULSE_SMOOTHING }));
    for (const id of analysisIds) {
      bind(id, 'input', () => {
        if (player.locked) return;
        $('smoothingValue').textContent = Number($('smoothing').value).toFixed(2);
        $('bandStatus').dataset.invalid = 'false';
        $('bandStatus').textContent = 'Changes ready · choose Apply bands to update the analysis.';
      });
      bind(id, 'keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        return applyAnalysisSettings(readAnalysisDraft());
      });
    }
    bind('resetTraceBtn', 'click', () => {
      if (player.locked) return;
      for (const [key, value] of Object.entries(PULSE_TRACE_DEFAULTS)) {
        settings[key] = value; $(key).value = String(value); $(key + 'Value').textContent = String(value);
      }
      player.invalidate();
    });

    // ── Phosphor ────────────────────────────────────────────────────────────
    function syncScopeControls() {
      $('scopeGain').disabled = player.locked || settings.scopeAutoGain;
      $('scopeGainRow').classList.toggle('inactive', settings.scopeAutoGain);
    }

    bind('sectionOrder', 'change', event => {
      if (player.locked) return;
      settings.sectionOrder = event.target.value;
      player.invalidate();
    });
    bind('scopeAutoGain', 'change', syncScopeControls);
    bind('resetScopeBtn', 'click', () => {
      if (player.locked) return;
      for (const [key, value] of Object.entries(SCOPE_DEFAULTS)) {
        settings[key] = value;
        if (typeof value === 'boolean') $(key).checked = value;
        else { $(key).value = String(value); if ($(key + 'Value')) $(key + 'Value').textContent = String(value); }
      }
      syncScopeControls();
      player.invalidate();
    });

    // ── Density ─────────────────────────────────────────────────────────────
    bind('heatColors', 'change', event => {
      if (player.locked || !['fire', 'palette'].includes(event.target.value)) return;
      settings.heatColors = event.target.value;
      player.invalidate();
    });

    // ── Zoom ────────────────────────────────────────────────────────────────
    function syncZoomControls() {
      for (const key of ['zoomBpm', 'zoomBeatOffset']) $(key).disabled = player.locked || !settings.zoomBpmSync;
      const invalid = ['zoomBpm', 'zoomBeatOffset'].find(key => $(key).getAttribute('aria-invalid') === 'true');
      const timing = zoomTiming(settings);
      $('zoomTimingStatus').textContent = !timing.synced ? 'Enable sync to align all three windows to the track’s BPM.'
        : invalid === 'zoomBpm' ? 'Enter a BPM between 20 and 400. The previous value is still applied.'
        : invalid ? 'Enter a first-beat time of zero or more seconds. The previous value is still applied.'
        : `${timing.bpm} BPM · one beat ${(timing.beatSpan * 1000).toFixed(2)} ms · phrase ${+timing.phraseSpan.toFixed(3)} s.`;
    }

    bind('zoomBpmSync', 'change', syncZoomControls);
    for (const key of ['zoomBpm', 'zoomBeatOffset']) bind(key, 'input', event => {
      if (player.locked) return;
      const input = event.target;
      const valid = input.validity.valid && Number.isFinite(input.valueAsNumber);
      input.setAttribute('aria-invalid', String(!valid));
      if (valid) { settings[key] = input.valueAsNumber; player.invalidate(); }
      syncZoomControls();
    });

    // ── Seismic and Rings ───────────────────────────────────────────────────
    /** Says which tempo the bars follow: the one entered, or the one detected
     * for the track that is playing. */
    function syncTempo() {
      if (!VARIATIONS[settings.variation].fullFrame) return;
      const { bpm, timed, track } = scene.getInfo().readouts;
      const status = $('mixBpm').getAttribute('aria-invalid') === 'true'
        ? `Enter a BPM between ${BPM_RANGE.min} and ${BPM_RANGE.max}, or clear the box to detect it. ${settings.mixBpm ? `${settings.mixBpm} BPM` : 'The detected BPM'} is still applied.`
        : settings.mixBpm ? `${settings.mixBpm} BPM for the whole mix. Clear the box to detect it instead.`
        : !bpm ? 'Detected from the audio, track by track.'
        : timed ? `Detected ${bpm.toFixed(1)} BPM${track ? ` for track ${track}` : ''}.` : 'No steady beat found. Enter the BPM to count in bars.';
      if (status !== $('mixBpmStatus').textContent) $('mixBpmStatus').textContent = status;
    }

    bind('mixBpm', 'input', event => {
      if (player.locked) return;
      const input = event.target, empty = !input.value && !input.validity.badInput;
      const valid = empty || (input.validity.valid && Number.isFinite(input.valueAsNumber));
      input.setAttribute('aria-invalid', String(!valid));
      if (valid) { settings.mixBpm = empty ? null : input.valueAsNumber; player.invalidate(); }
      syncTempo();
    });
    function syncLineControls() {
      $('seismicBars').disabled = player.locked || !settings.seismicFixed;
      $('seismicBarsRow').classList.toggle('inactive', !settings.seismicFixed);
    }

    bind('seismicFixed', 'change', syncLineControls);
    bind('resetSeismicBtn', 'click', () => {
      if (player.locked) return;
      for (const [key, value] of Object.entries(SEISMIC_DEFAULTS)) {
        settings[key] = value;
        if (typeof value === 'boolean') $(key).checked = value;
        else { $(key).value = String(value); $(key + 'Value').textContent = value + ($(key).dataset.suffix || ''); }
      }
      syncLineControls();
      player.invalidate();
    });

    // ── Shared appearance and setlist ───────────────────────────────────────
    function applyColors(colors) {
      for (const [key, value] of Object.entries(colors)) { settings[key] = value; $(key).value = value; }
      $('colorPreset').value = Object.entries(COLOR_PRESETS).find(([, preset]) =>
        Object.entries(preset.colors).every(([key, value]) => String(settings[key]).toLowerCase() === value.toLowerCase()))?.[0] || 'custom';
      document.body.style.setProperty('--accent', settings.colorLow);
      player.invalidate();
    }

    function updateSetlist({ clear = false } = {}) {
      const input = $('setlistInput');
      if (clear) {
        // The setlist and the tempo belong to the audio file that is leaving.
        input.value = '';
        settings.mixBpm = null;
        $('mixBpm').value = '';
        $('mixBpm').setAttribute('aria-invalid', 'false');
      }
      setlistResult = parseSetlist(input.value, { duration: audio.hasAudio ? audio.duration : Infinity });
      settings.setlist = setlistResult.entries;
      const count = settings.setlist.length;
      const ignored = setlistResult.errors.length + setlistResult.outOfRange.length;
      const lines = [];
      if (!input.value.trim()) lines.push('Paste a setlist to mark track starts.');
      else {
        lines.push(`${count} track ${count === 1 ? 'marker' : 'markers'}${audio.hasAudio ? '' : ' ready for an audio file'}.${ignored ? ` ${ignored} ${ignored === 1 ? 'row' : 'rows'} ignored.` : ''}`);
        for (const error of setlistResult.errors.slice(0, 3)) lines.push(`Line ${error.line}: ${error.message}`);
        if (setlistResult.errors.length > 3) lines.push(`${setlistResult.errors.length - 3} more invalid rows.`);
        if (setlistResult.outOfRange.length) lines.push('Starts at or beyond the audio duration are ignored.');
      }
      $('setlistStatus').textContent = lines.join('\n');
      player.invalidate();
    }

    bind('setlistInput', 'input', () => { if (!player.locked) updateSetlist(); });
    bind('colorPreset', 'change', event => {
      if (!player.locked && COLOR_PRESETS[event.target.value]) applyColors(COLOR_PRESETS[event.target.value].colors);
    });
    for (const key of Object.keys(COLORS)) bind(key, 'input', event => {
      if (!player.locked) applyColors({ [key]: event.target.value });
    });
    bind('resetColorsBtn', 'click', () => {
      if (player.locked) return;
      applyColors(COLORS);
    });

    return {
      initialize() { updateVariationControls(); syncScopeControls(); syncZoomControls(); syncTempo(); syncLineControls(); },
      onButtonsUpdated() { syncScopeControls(); syncZoomControls(); syncTempo(); syncLineControls(); },
      onRender: syncTempo,
      onTrackLoaded({ replacingTrack }) { syncAnalysisControls(); updateSetlist({ clear: replacingTrack }); },
      onAnalysisChanged: syncAnalysisControls,
      // The track is gone: so are the analyses made from it.
      onReset(options) { pool.clear(); updateSetlist(options); },
      getState: () => ({
        variation: settings.variation,
        variations: VARIATION_IDS.map(id => ({ id, name: VARIATIONS[id].name, title: VARIATIONS[id].title, analysis: VARIATIONS[id].analysis })),
        analyses: pool.getInfo(),
        setlist: {
          entries: setlistResult.entries.map(entry => ({ ...entry })),
          errors: setlistResult.errors.map(entry => ({ ...entry })),
          outOfRange: setlistResult.outOfRange.map(entry => ({ ...entry })),
        },
      }),
      api: { setVariation: switchVariation },
    };
  },
});
