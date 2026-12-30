import { connectColors, connectSetlist, COLORS } from '../atlas-suite/atlas-page.js';
import { createSuiteAnalysis } from '../atlas-suite/suite-analysis.js';
import { SUITE_FFT_SIZE, SUITE_FPS } from '../atlas-suite/suite-analysis-core.js';
import { connectMixControls } from '../atlas-mix/mix-controls.js';
import { GLOW_DEFAULTS, textSettings } from '../atlas-mix/mix-frame.js';
import { createMixScene } from '../atlas-mix/mix-scene.js';
import { createSpectralPlayer } from '../terrain/spectral-player.js';
import redeye from './redeye-picture.js';
import { FLIGHT_DEFAULTS, FLIGHT_RANGES, heightAt, stepOf } from './route.js';

const $ = id => document.getElementById(id);
const pickFrom = (defaults, keys) => Object.fromEntries(keys.map(key => [key, defaults[key]]));
const LIGHT = { ...pickFrom(GLOW_DEFAULTS, ['glowPulses', 'pulseLevel', 'pulseReach', 'pulseSpeed']), ...pickFrom(FLIGHT_DEFAULTS, ['lampGlow', 'dropBeams']) };
const CAMERA = pickFrom(FLIGHT_DEFAULTS, ['flightHeight', 'lookDown', 'lookAside']);
const VIEW_WIDTH = 68;                    // degrees the camera sees from left to right

const settings = {
  ...COLORS, gridOpacity: .24, labels: true, headers: true, mixTitle: '', mixNumber: '', text: textSettings(), mixBpm: null, setlist: [],
  ...GLOW_DEFAULTS, ...FLIGHT_DEFAULTS,
};
let scene = null;

window.redeye = await createSpectralPlayer({
  name: 'Redeye', slug: 'redeye', settings,
  createScene: stage => (scene = createMixScene(stage, settings, redeye)),
  analysisFactory: () => createSuiteAnalysis(),
  // Any moment is drawn from the whole-track analysis, so there is no history of
  // frames to restore after a seek.
  historySeconds: 1, previewAspect: 16 / 9,
  controls: [...Object.keys(LIGHT), 'lookDown', 'lookAside', 'routeLine', 'nextCity', 'gridOpacity', 'labels', 'headers'],
  quality: { fftSize: SUITE_FFT_SIZE, frequencyBins: SUITE_FFT_SIZE / 2, rtaFftSize: 0, featureFps: SUITE_FPS, reservedTextFraction: 0 },
  extend(player) {
    const { bind } = player;
    const mix = connectMixControls(player, settings, { names: () => redeye.names, readouts: () => scene.getInfo().readouts });
    connectColors(player, settings);
    const { updateSetlist, getSetlist } = connectSetlist(player, settings, { onClear: mix.clearMix });

    /** Changes settings and shows them in their controls. */
    function change(values) {
      if (player.locked) return;
      for (const [key, value] of Object.entries(values)) { settings[key] = value; if (key !== 'flightHeight') mix.put(key, value); }
      syncHeight(); syncLight();
      player.invalidate();
    }

    // ── Camera ──────────────────────────────────────────────────────────────
    function syncHeight() {
      const text = `${settings.flightHeight.toLocaleString('en')} m`;
      $('flightHeight').value = String(stepOf(settings.flightHeight));
      $('flightHeight').setAttribute('aria-valuetext', text);
      $('flightHeightValue').textContent = text;
    }
    bind('flightHeight', 'input', event => {
      if (player.locked) return;
      settings.flightHeight = heightAt(Number(event.target.value));
      syncHeight();
      player.invalidate();
    });
    bind('resetCameraBtn', 'click', () => change(CAMERA));

    // Dragging takes hold of the picture itself.
    let held = null;
    bind('stage', 'pointerdown', event => {
      if (event.button || player.locked) return;
      held = { id: event.pointerId, x: event.clientX, y: event.clientY, aside: settings.lookAside, down: settings.lookDown, scale: VIEW_WIDTH / $('stage').clientWidth };
      $('stage').setPointerCapture(event.pointerId);
    });
    bind('stage', 'pointermove', event => {
      if (held?.id !== event.pointerId) return;
      const turn = (key, degrees) => { const [low, high] = FLIGHT_RANGES[key]; return Math.round(Math.max(low, Math.min(high, degrees))); };
      change({ lookAside: turn('lookAside', held.aside - (event.clientX - held.x) * held.scale), lookDown: turn('lookDown', held.down + (event.clientY - held.y) * held.scale) });
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) bind('stage', type, () => { held = null; });

    // ── Light ───────────────────────────────────────────────────────────────
    /** Sliders that do nothing for now are switched off. */
    function syncLight() {
      for (const key of ['pulseLevel', 'pulseReach', 'pulseSpeed']) {
        $(key).disabled = player.locked || !settings.glowPulses;
        $(key).closest('.control').classList.toggle('inactive', !settings.glowPulses);
      }
    }
    bind('glowPulses', 'change', syncLight);
    bind('resetLightBtn', 'click', () => change(LIGHT));

    return {
      initialize() { mix.syncText(); mix.syncTempo(); syncHeight(); syncLight(); },
      onButtonsUpdated() { syncLight(); mix.syncTempo(); },
      onRender: mix.syncTempo,
      onTrackLoaded: ({ replacingTrack }) => updateSetlist({ clear: replacingTrack }),
      onReset: updateSetlist,
      getState: () => ({ setlist: getSetlist() }),
    };
  },
});
