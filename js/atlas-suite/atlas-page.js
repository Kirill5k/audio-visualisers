// What the Atlas pages share: the variation switcher with its keys and links, the
// colour controls, the setlist, and the pool of whole-track analyses behind them.
import { parseSetlist } from '../atlas/signal-atlas-setlist.js';
import { PULSE_COLOR_PRESETS } from '../pulse/pulse-settings.js';
import { createAnalysisPool, createAtlasAnalysis } from './atlas-analysis.js';
import { createAtlasScene } from './atlas-scene.js';

const $ = id => document.getElementById(id);
// Bright traces, the mix title and the artist have pickers of their own, but every
// preset gives them the colour of its labels.
const COLOR_PRESETS = Object.fromEntries(Object.entries(PULSE_COLOR_PRESETS).map(([id, { name, colors }]) => [id, {
  name, colors: { ...colors, colorTrace: colors.colorText, colorTitle: colors.colorText, colorArtist: colors.colorText },
}]));
export const COLORS = COLOR_PRESETS.atlas.colors;
// The number row, from left to right, and then the keys beside P pick the variations
// in switcher order.
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '−', '=', '[', ']', '\\'];
const CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash'];

/** `settings` is the page's one settings object; its `variation` and `setlist`
 * are kept here. `variations` are listed in switcher order, the first one shown
 * unless the link names another. `onShow` runs whenever one takes the stage. */
export function createAtlasPage({ name, settings, variations, analyses, onShow = () => {} }) {
  const ids = Object.keys(variations), pool = createAnalysisPool(analyses, settings);
  const kinds = new Set(ids.map(id => variations[id].analysis));
  const fromHash = () => {
    const id = decodeURIComponent(location.hash.slice(1)).toLowerCase();
    return Object.hasOwn(variations, id) ? id : null;
  };
  let scene = null;
  // The variation a running switch is moving to. It takes over the stage only
  // once its analysis of the loaded track is ready.
  let pending = null;
  settings.variation = fromHash() || ids[0];
  settings.setlist = [];

  function show(id) {
    scene.setVariation(id);
    settings.variation = id;
    syncVariation();
  }

  function syncVariation() {
    const id = settings.variation, variation = variations[id];
    for (const button of document.querySelectorAll('#variations button')) {
      button.setAttribute('aria-pressed', String(button.dataset.variation === id));
    }
    for (const element of document.querySelectorAll('#panel [data-for]')) {
      element.hidden = !element.dataset.for.split(' ').includes(id);
    }
    $('variationEyebrow').textContent = variation.eyebrow;
    $('variationSummary').textContent = variation.summary;
    $('stage').setAttribute('aria-label', `${name} · ${variation.title}: ${variation.summary}`);
    document.title = `${name} · ${variation.name} — Audio Visualiser`;
    if (fromHash() !== id) history.replaceState(null, '', `#${id}`);
    onShow(id);
  }

  /** Wires the shared controls to the running player. `onClear` runs when the
   * audio file they were filled in for leaves. */
  function connect(player, { onClear = () => {} } = {}) {
    const { audio, bind } = player;

    // ── Variations ──────────────────────────────────────────────────────────
    $('variations').replaceChildren(...ids.map((id, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'action glass';
      button.dataset.variation = id;
      button.textContent = variations[id].name;
      button.title = `${variations[id].title}${KEYS[index] ? ` · ${KEYS[index]}` : ''}`;
      return button;
    }));

    async function switchVariation(id) {
      if (!Object.hasOwn(variations, id)) throw new RangeError(`Unknown ${name} variation: ${id}`);
      if (player.locked) return false;
      if (id === settings.variation) return true;
      // With one analysis behind every variation there is nothing to wait for.
      if (!audio.hasAudio || kinds.size === 1) {
        show(id);
        player.invalidate();
        return true;
      }
      // Reanalysing keeps the track, position and play state. The stage changes
      // when the new analysis is ready; a failure leaves the current variation.
      pending = id;
      try {
        return await player.reanalyze();
      } finally {
        pending = null;
        if (settings.variation !== id) syncVariation();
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
      const index = CODES.indexOf(event.code);
      if (index < 0 || index >= ids.length) return;
      event.preventDefault();
      press(ids[index]);
    });
    window.addEventListener('hashchange', () => {
      const id = fromHash();
      if (id && id !== settings.variation) press(id);
    });

    connectColors(player, settings);
    const { updateSetlist, getSetlist } = connectSetlist(player, settings, { onClear });

    return {
      switchVariation, updateSetlist,
      /** The track is gone: so are the analyses made from it. */
      reset(options) { pool.clear(); updateSetlist(options); },
      getState: () => ({
        variation: settings.variation,
        variations: ids.map(id => ({ id, name: variations[id].name, title: variations[id].title, analysis: variations[id].analysis })),
        analyses: pool.getInfo(),
        setlist: getSetlist(),
      }),
    };
  }

  return {
    /** The stage and the analysis behind it, for the shared player. */
    playerOptions: {
      createScene: (stage, sceneSettings) => (scene = createAtlasScene(stage, sceneSettings, variations, settings.variation)),
      analysisFactory: () => createAtlasAnalysis(pool, {
        currentKind: () => variations[settings.variation].analysis,
        begin() {
          const id = pending || settings.variation;
          return { kind: variations[id].analysis, commit() { if (id !== settings.variation) show(id); } };
        },
      }),
    },
    connect, syncVariation,
    get scene() { return scene; },
  };
}

/** Wires the colour pickers and presets. */
export function connectColors(player, settings) {
  const { bind } = player;
  function applyColors(colors) {
    for (const [key, value] of Object.entries(colors)) {
      settings[key] = value;
      if ($(key)) $(key).value = value;   // not every page shows every colour
    }
    $('colorPreset').value = Object.entries(COLOR_PRESETS).find(([, preset]) =>
      Object.entries(preset.colors).every(([key, value]) => String(settings[key]).toLowerCase() === value.toLowerCase()))?.[0] || 'custom';
    document.body.style.setProperty('--accent', settings.colorLow);
    player.invalidate();
  }

  $('colorPreset').prepend(...Object.entries(COLOR_PRESETS).map(([id, { name }]) => new Option(name, id)));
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
}

/** Wires the setlist, whose track starts are kept in `settings.setlist`. `onClear`
 * runs when the audio file it was filled in for leaves. */
export function connectSetlist(player, settings, { onClear = () => {} } = {}) {
  const { audio, bind } = player;
  let setlist = parseSetlist('');
  function updateSetlist({ clear = false } = {}) {
    const input = $('setlistInput');
    if (clear) { input.value = ''; onClear(); }
    setlist = parseSetlist(input.value, { duration: audio.hasAudio ? audio.duration : Infinity });
    settings.setlist = setlist.entries;
    const count = settings.setlist.length;
    const ignored = setlist.errors.length + setlist.outOfRange.length;
    const lines = [];
    if (!input.value.trim()) lines.push('Paste a setlist to mark track starts.');
    else {
      lines.push(`${count} track ${count === 1 ? 'marker' : 'markers'}${audio.hasAudio ? '' : ' ready for an audio file'}.${ignored ? ` ${ignored} ${ignored === 1 ? 'row' : 'rows'} ignored.` : ''}`);
      for (const error of setlist.errors.slice(0, 3)) lines.push(`Line ${error.line}: ${error.message}`);
      if (setlist.errors.length > 3) lines.push(`${setlist.errors.length - 3} more invalid rows.`);
      if (setlist.outOfRange.length) lines.push('Starts at or beyond the audio duration are ignored.');
    }
    $('setlistStatus').textContent = lines.join('\n');
    player.invalidate();
  }
  bind('setlistInput', 'input', () => { if (!player.locked) updateSetlist(); });
  return {
    updateSetlist,
    getSetlist: () => ({
      entries: setlist.entries.map(entry => ({ ...entry })),
      errors: setlist.errors.map(entry => ({ ...entry })),
      outOfRange: setlist.outOfRange.map(entry => ({ ...entry })),
    }),
  };
}
