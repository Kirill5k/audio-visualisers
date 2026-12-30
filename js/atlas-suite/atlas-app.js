import { createSpectralPlayer } from '../terrain/spectral-player.js';
import { PULSE_DEFAULT_BANDS, PULSE_FFT_SIZE, PULSE_SMOOTHING, validatePulseAnalysisOptions } from '../pulse/pulse-analysis-core.js';
import { PULSE_TRACE_DEFAULTS, PULSE_CHARTS } from '../pulse/pulse-settings.js';
import { ANALYSES, VARIATIONS } from './atlas-variations.js';
import { connectMixTitles } from '../atlas-mix/mix-controls.js';
import { createAtlasPage, COLORS } from './atlas-page.js';
import { ZOOM_TIMING_DEFAULTS, zoomTiming } from './zoom-model.js';

const $ = id => document.getElementById(id);
const SCOPE_DEFAULTS = Object.freeze({ scopeWindow: 46, scopeTraces: 10, scopeAutoGain: true, scopeGain: 1, scopeThickness: 1.7, scopeGlow: .16 });

// One settings object for every variation. Appearance, setlist and transport are
// shared; the remaining keys belong to the variation named beside them.
const settings = {
  ...COLORS, gridOpacity: .24, labels: true, headers: true, sectionNumbers: true, markerSize: 10, mixTitle: '', mixNumber: '',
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
};

const page = createAtlasPage({ name: 'Atlas', settings, variations: VARIATIONS, analyses: ANALYSES });

window.atlas = await createSpectralPlayer({
  name: 'Atlas', slug: 'atlas', settings, ...page.playerOptions,
  // The longest window any variation scrolls (Pulse, 60 s) and the longest
  // warm-up (Phosphor's alert lookback), so no setting ever rebuilds history.
  historySeconds: 60, historyPaddingFrames: 150,
  previewAspect: 16 / 9,
  controls: [...Object.keys(PULSE_TRACE_DEFAULTS), 'historySeconds', 'energyGain',
    ...Object.keys(SCOPE_DEFAULTS), 'sparkSeconds', 'alerts',
    'spectrumRise', 'spectrumFall', 'spectrumWidth',
    'gridOpacity', 'labels', 'headers', 'zoomOverviewHeader', 'zoomBpmSync', 'sectionNumbers', 'markerSize'],
  quality: () => ({ ...VARIATIONS[settings.variation].quality?.(settings), reservedTextFraction: .25 }),
  extend(player) {
    const { audio, bind } = player, shared = page.connect(player, { onClear: connectMixTitles(player, settings).clear });
    const bandNames = ['kick', 'snare', 'hats'];
    const analysisIds = [...bandNames.flatMap(name => [name + 'Min', name + 'Max']), 'fftSize', 'smoothing'];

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

    return {
      initialize() { page.syncVariation(); syncScopeControls(); syncZoomControls(); },
      onButtonsUpdated() { syncScopeControls(); syncZoomControls(); },
      onTrackLoaded({ replacingTrack }) { syncAnalysisControls(); shared.updateSetlist({ clear: replacingTrack }); },
      onAnalysisChanged: syncAnalysisControls,
      onReset: shared.reset,
      getState: shared.getState,
      api: { setVariation: shared.switchVariation },
    };
  },
});
