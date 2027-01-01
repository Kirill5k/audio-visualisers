import { createSpectralPlayer } from '../terrain/spectral-player.js';
import { createAtlasPage, COLORS } from '../atlas-suite/atlas-page.js';
import { connectMixControls } from './mix-controls.js';
import { GLOW_DEFAULTS, textSettings } from './mix-frame.js';
import {
  GARDEN_DEFAULTS, PLUME_DEFAULTS, POLARIS_DEFAULTS, POOL_DEFAULTS, RINGS_DEFAULTS, ROTO_DEFAULTS, SAND_DEFAULTS, SEED_DEFAULTS, SEISMIC_DEFAULTS, SILK_DEFAULTS, ZODIAC_DEFAULTS,
} from './mix-model.js';
import { ANALYSES, VARIATIONS } from './mix-variations.js';
import { ISLAND_DEFAULTS, RELIEF_DEFAULTS, VIEW_DEFAULTS, VIEW_RANGES } from './relief-model.js';

const $ = id => document.getElementById(id);
const VIEW_KEYS = Object.keys(VIEW_DEFAULTS);
// The settings of a single visualiser are named after it.
const OWN_DEFAULTS = {
  ...SEISMIC_DEFAULTS, ...RINGS_DEFAULTS, ...POLARIS_DEFAULTS, ...GARDEN_DEFAULTS, ...PLUME_DEFAULTS, ...SEED_DEFAULTS,
  ...SAND_DEFAULTS, ...ZODIAC_DEFAULTS, ...RELIEF_DEFAULTS, ...ISLAND_DEFAULTS, ...POOL_DEFAULTS, ...ROTO_DEFAULTS, ...SILK_DEFAULTS,
};

// One settings object for every visualiser.
const settings = {
  ...COLORS, gridOpacity: .24, labels: true, headers: true, remainingTime: true, markerSize: 10,
  mixTitle: '', mixNumber: '', text: textSettings(), ...GLOW_DEFAULTS, mixBpm: null,
  ...OWN_DEFAULTS, views: {},
};

let onShow = () => {};
const page = createAtlasPage({ name: 'Atlas Mix', settings, variations: VARIATIONS, analyses: ANALYSES, onShow: () => onShow() });

window.atlasMix = await createSpectralPlayer({
  name: 'Atlas Mix', slug: 'atlas-mix', settings, ...page.playerOptions,
  // Every picture is drawn from the whole-track analysis, so none needs a
  // history of frames to be restored after a seek.
  historySeconds: 1, previewAspect: 16 / 9,
  controls: [...Object.keys(GLOW_DEFAULTS), ...Object.keys(OWN_DEFAULTS), 'gridOpacity', 'labels', 'headers', 'remainingTime', 'markerSize'],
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

    // ── Glow and each picture's own ─────────────────────────────────────────
    /** Controls that do nothing for now are switched off. */
    function syncControls() {
      for (const [id, on] of [['pulseLevel', settings.glowPulses], ['pulseReach', settings.glowPulses], ['pulseSpeed', settings.glowPulses], ['seismicBars', settings.seismicFixed], ['lightsLevel', settings.northernLights], ['silkWaveHeight', settings.silkWaves]]) {
        $(id).disabled = player.locked || !on;
        $(id).closest('.control').classList.toggle('inactive', !on);
      }
    }

    bind('glowPulses', 'change', syncControls);
    bind('seismicFixed', 'change', syncControls);
    bind('northernLights', 'change', syncControls);
    bind('silkWaves', 'change', syncControls);
    for (const [id, defaults] of Object.entries({
      resetGlowBtn: GLOW_DEFAULTS, resetSeismicBtn: SEISMIC_DEFAULTS, resetSkyBtn: POLARIS_DEFAULTS, resetGardenBtn: GARDEN_DEFAULTS, resetPlumeBtn: PLUME_DEFAULTS,
      resetSeedBtn: SEED_DEFAULTS, resetSandBtn: SAND_DEFAULTS, resetZodiacBtn: ZODIAC_DEFAULTS, resetReliefBtn: { ...RELIEF_DEFAULTS, ...ISLAND_DEFAULTS },
      resetPoolBtn: POOL_DEFAULTS, resetRotoBtn: ROTO_DEFAULTS, resetSilkBtn: SILK_DEFAULTS,
    })) bind(id, 'click', () => restore(defaults));

    // ── Camera ──────────────────────────────────────────────────────────────
    /** The view of a 3D visualiser. */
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
