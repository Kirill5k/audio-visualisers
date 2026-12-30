import { createSpectralPlayer } from '../terrain/spectral-player.js';
import { createAtlasPage, COLORS } from '../atlas-suite/atlas-page.js';
import { connectMixControls } from './mix-controls.js';
import { GLOW_DEFAULTS, textSettings } from './mix-frame.js';
import { POLARIS_DEFAULTS, RINGS_DEFAULTS, SEISMIC_DEFAULTS, SHELL_DEFAULTS } from './mix-model.js';
import { ANALYSES, VARIATIONS } from './mix-variations.js';
import { ISLAND_DEFAULTS, LAYER_DEFAULTS, RELIEF_DEFAULTS, STAR_DEFAULTS, VIEW_DEFAULTS, VIEW_RANGES } from './relief-model.js';

const $ = id => document.getElementById(id);
const VIEW_KEYS = Object.keys(VIEW_DEFAULTS);

// One settings object for every visualiser. The ones that belong to a single
// visualiser are named after it.
const settings = {
  ...COLORS, gridOpacity: .24, labels: true, headers: true, remainingTime: true, markerSize: 10,
  mixTitle: '', mixNumber: '', text: textSettings(), ...GLOW_DEFAULTS, mixBpm: null,
  ...SEISMIC_DEFAULTS, ...RINGS_DEFAULTS, ...SHELL_DEFAULTS, ...POLARIS_DEFAULTS,
  ...RELIEF_DEFAULTS, ...LAYER_DEFAULTS, ...ISLAND_DEFAULTS, ...STAR_DEFAULTS, views: {},
};

let onShow = () => {};
const page = createAtlasPage({ name: 'Atlas Mix', settings, variations: VARIATIONS, analyses: ANALYSES, onShow: () => onShow() });

window.atlasMix = await createSpectralPlayer({
  name: 'Atlas Mix', slug: 'atlas-mix', settings, ...page.playerOptions,
  // Every picture is drawn from the whole-track analysis, so none needs a
  // history of frames to be restored after a seek.
  historySeconds: 1, previewAspect: 16 / 9,
  controls: [...Object.keys(GLOW_DEFAULTS), ...Object.keys(SEISMIC_DEFAULTS), ...Object.keys(RINGS_DEFAULTS), ...Object.keys(SHELL_DEFAULTS), ...Object.keys(POLARIS_DEFAULTS),
    ...Object.keys(RELIEF_DEFAULTS), ...Object.keys(LAYER_DEFAULTS), ...Object.keys(ISLAND_DEFAULTS), ...Object.keys(STAR_DEFAULTS), 'gridOpacity', 'labels', 'headers', 'remainingTime', 'markerSize'],
  quality: () => ({ ...VARIATIONS[settings.variation].quality(), reservedTextFraction: 0 }),
  extend(player) {
    const { bind } = player;
    const { put, syncText, syncTempo, clearMix } = connectMixControls(player, settings, {
      names: () => VARIATIONS[settings.variation].names, readouts: () => page.scene.getInfo().readouts,
    });
    const shared = page.connect(player, { onClear: clearMix });

    function restore(defaults) {
      if (player.locked) return;
      for (const [key, value] of Object.entries(defaults)) { settings[key] = value; put(key, value); }
      syncControls();
      player.invalidate();
    }

    // ── Glow and Seismic ────────────────────────────────────────────────────
    /** Controls that do nothing for now are switched off. */
    function syncControls() {
      for (const [id, on] of [['pulseLevel', settings.glowPulses], ['pulseReach', settings.glowPulses], ['pulseSpeed', settings.glowPulses], ['seismicBars', settings.seismicFixed], ['layerNameSize', settings.layerNames], ['lightsLevel', settings.northernLights]]) {
        $(id).disabled = player.locked || !on;
        $(id).closest('.control').classList.toggle('inactive', !on);
      }
    }

    bind('glowPulses', 'change', syncControls);
    bind('seismicFixed', 'change', syncControls);
    bind('resetGlowBtn', 'click', () => restore(GLOW_DEFAULTS));
    bind('resetSeismicBtn', 'click', () => restore(SEISMIC_DEFAULTS));
    bind('layerNames', 'change', syncControls);
    bind('resetReliefBtn', 'click', () => restore({ ...RELIEF_DEFAULTS, ...{ strata: LAYER_DEFAULTS, archipelago: ISLAND_DEFAULTS }[settings.variation] }));
    bind('resetStarsBtn', 'click', () => restore(STAR_DEFAULTS));
    bind('resetShellBtn', 'click', () => restore(SHELL_DEFAULTS));
    bind('northernLights', 'change', syncControls);
    bind('resetSkyBtn', 'click', () => restore(POLARIS_DEFAULTS));

    // ── Camera ──────────────────────────────────────────────────────────────
    /** Every 3D visualiser remembers its own view. */
    const viewNow = () => ({ ...VIEW_DEFAULTS, ...settings.views[settings.variation] });
    const isSolid = () => VARIATIONS[settings.variation].solid;

    function syncView() {
      const view = viewNow();
      for (const key of VIEW_KEYS) put(`${key}View`, view[key]);
      $('stage').classList.toggle('turns', isSolid());
    }
    function moveCamera(change) {
      if (player.locked) return;
      settings.views[settings.variation] = { ...viewNow(), ...change };
      syncView();
      player.invalidate();
    }

    for (const key of VIEW_KEYS) bind(`${key}View`, 'input', event => moveCamera({ [key]: Number(event.target.value) }));
    bind('resetViewBtn', 'click', () => moveCamera(VIEW_DEFAULTS));

    // Dragging takes hold of the picture itself.
    let held = null;
    bind('stage', 'pointerdown', event => {
      if (event.button || player.locked || !isSolid()) return;
      held = { ...viewNow(), id: event.pointerId, x: event.clientX, y: event.clientY, scale: 220 / $('stage').clientWidth };
      $('stage').setPointerCapture(event.pointerId);
    });
    bind('stage', 'pointermove', event => {
      if (held?.id !== event.pointerId) return;
      const turn = held.turn - (event.clientX - held.x) * held.scale, [low, high] = VIEW_RANGES.tilt;
      moveCamera({ turn: Math.round(turn - 360 * Math.round(turn / 360)), tilt: Math.round(Math.max(low, Math.min(high, held.tilt + (event.clientY - held.y) * held.scale))) });
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) bind('stage', type, () => { held = null; });

    onShow = () => { syncText(); syncView(); };
    return {
      initialize() { page.syncVariation(); syncControls(); syncTempo(); },
      onButtonsUpdated() { syncControls(); syncTempo(); },
      onRender: syncTempo,
      onTrackLoaded: ({ replacingTrack }) => shared.updateSetlist({ clear: replacingTrack }),
      onReset: shared.reset,
      getState: shared.getState,
      api: { setVariation: shared.switchVariation },
    };
  },
});
