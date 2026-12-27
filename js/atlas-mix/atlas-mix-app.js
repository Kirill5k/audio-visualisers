import { createSpectralPlayer } from '../terrain/spectral-player.js';
import { createAtlasPage, COLORS } from '../atlas-suite/atlas-page.js';
import { GLOW_DEFAULTS, TEXT_DEFAULTS, textSettings } from './mix-frame.js';
import { BPM_RANGE, RINGS_DEFAULTS, SEISMIC_DEFAULTS, SHELL_DEFAULTS } from './mix-model.js';
import { ANALYSES, VARIATIONS } from './mix-variations.js';
import { LAYER_DEFAULTS, RELIEF_DEFAULTS, STAR_DEFAULTS, VIEW_DEFAULTS, VIEW_RANGES } from './relief-model.js';

const $ = id => document.getElementById(id);
const TEXT_KEYS = ['durationSize', 'durationShift', 'numberSize', 'numberShift', 'nameSize', 'nameShift'];
const VIEW_KEYS = Object.keys(VIEW_DEFAULTS);
const AUTO_SIZE = 22;                     // where a slider stands while the size follows the setlist

// One settings object for every visualiser. The ones that belong to a single
// visualiser are named after it.
const settings = {
  ...COLORS, gridOpacity: .24, labels: true, headers: true, markerSize: 10,
  mixTitle: '', mixNumber: '', text: textSettings(), ...GLOW_DEFAULTS, mixBpm: null,
  ...SEISMIC_DEFAULTS, ...RINGS_DEFAULTS, ...SHELL_DEFAULTS,
  ...RELIEF_DEFAULTS, ...LAYER_DEFAULTS, ...STAR_DEFAULTS, views: {},
};

let onShow = () => {};
const page = createAtlasPage({ name: 'Atlas Mix', settings, variations: VARIATIONS, analyses: ANALYSES, onShow: () => onShow() });

window.atlasMix = await createSpectralPlayer({
  name: 'Atlas Mix', slug: 'atlas-mix', settings, ...page.playerOptions,
  // Every picture is drawn from the whole-track analysis, so none needs a
  // history of frames to be restored after a seek.
  historySeconds: 1, previewAspect: 16 / 9,
  controls: [...Object.keys(GLOW_DEFAULTS), ...Object.keys(SEISMIC_DEFAULTS), ...Object.keys(RINGS_DEFAULTS), ...Object.keys(SHELL_DEFAULTS),
    ...Object.keys(RELIEF_DEFAULTS), ...Object.keys(LAYER_DEFAULTS), ...Object.keys(STAR_DEFAULTS), 'gridOpacity', 'labels', 'headers', 'markerSize'],
  quality: () => ({ ...VARIATIONS[settings.variation].quality(), reservedTextFraction: 0 }),
  extend(player) {
    const { bind } = player, shared = page.connect(player, { onClear: clearMix });

    /** Shows a setting's value in its control. */
    function put(key, value) {
      const input = $(key);
      if (input.type === 'checkbox') { input.checked = value; return; }
      input.value = String(value);
      if ($(key + 'Value')) $(key + 'Value').textContent = value + (input.dataset.suffix || '');
    }
    function restore(defaults) {
      if (player.locked) return;
      for (const [key, value] of Object.entries(defaults)) { settings[key] = value; put(key, value); }
      syncControls();
      player.invalidate();
    }

    // ── Mix title and number ────────────────────────────────────────────────
    for (const key of ['mixTitle', 'mixNumber']) bind(key, 'input', event => {
      if (player.locked) return;
      settings[key] = event.target.value;
      player.invalidate();
    });

    // ── Examples ────────────────────────────────────────────────────────────
    /** Puts the example a field shows while it is empty into that field. It is typed
     * in rather than set, so that undo brings back what it replaces. The field then
     * lets go of the keyboard, which the page's shortcuts need. */
    function useExample(input) {
      input.focus(); input.select();
      if (!document.execCommand('insertText', false, input.placeholder)) {
        input.value = input.placeholder;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      input.blur();
    }

    for (const id of ['mixTitle', 'mixNumber', 'setlistInput']) bind(`${id}Example`, 'click', () => { if (!player.locked) useExample($(id)); });

    // ── Text ────────────────────────────────────────────────────────────────
    /** Times look the same in every visualiser. Track numbers and names stand in
     * different places, so each place keeps its own. */
    const placeOf = key => key.startsWith('duration') ? 'duration' : VARIATIONS[settings.variation].names;
    const shiftText = value => value ? `${value > 0 ? '↑' : '↓'} ${Math.abs(value)} px` : '0 px';

    function syncText() {
      for (const key of TEXT_KEYS) {
        const value = settings.text[placeOf(key)][key];
        $(key).value = String(value ?? AUTO_SIZE);
        $(key + 'Value').textContent = value === null ? 'Auto' : key.endsWith('Shift') ? shiftText(value) : `${value} px`;
      }
    }

    for (const key of TEXT_KEYS) bind(key, 'input', event => {
      if (player.locked) return;
      settings.text[placeOf(key)][key] = Number(event.target.value);
      syncText();
      player.invalidate();
    });
    bind('resetTextBtn', 'click', () => {
      if (player.locked) return;
      for (const key of TEXT_KEYS) settings.text[placeOf(key)][key] = TEXT_DEFAULTS[placeOf(key)][key];
      syncText();
      player.invalidate();
    });

    // ── Glow and Seismic ────────────────────────────────────────────────────
    /** Controls that do nothing for now are switched off. */
    function syncControls() {
      for (const [id, on] of [['pulseLevel', settings.glowPulses], ['pulseReach', settings.glowPulses], ['pulseSpeed', settings.glowPulses], ['seismicBars', settings.seismicFixed], ['layerNameSize', settings.layerNames]]) {
        $(id).disabled = player.locked || !on;
        $(id).closest('.control').classList.toggle('inactive', !on);
      }
    }

    bind('glowPulses', 'change', syncControls);
    bind('seismicFixed', 'change', syncControls);
    bind('resetGlowBtn', 'click', () => restore(GLOW_DEFAULTS));
    bind('resetSeismicBtn', 'click', () => restore(SEISMIC_DEFAULTS));
    bind('layerNames', 'change', syncControls);
    bind('resetReliefBtn', 'click', () => restore(settings.variation === 'strata' ? { ...RELIEF_DEFAULTS, ...LAYER_DEFAULTS } : RELIEF_DEFAULTS));
    bind('resetStarsBtn', 'click', () => restore(STAR_DEFAULTS));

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

    // ── Tempo ───────────────────────────────────────────────────────────────
    /** Says which tempo the bars follow: the one entered, or the one detected
     * for the track that is playing. */
    function syncTempo() {
      const { bpm, timed, track } = page.scene.getInfo().readouts;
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

    /** The title, number and tempo describe the audio file that is leaving. */
    function clearMix() {
      settings.mixTitle = settings.mixNumber = ''; settings.mixBpm = null;
      for (const id of ['mixTitle', 'mixNumber', 'mixBpm']) $(id).value = '';
      $('mixBpm').setAttribute('aria-invalid', 'false');
    }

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
