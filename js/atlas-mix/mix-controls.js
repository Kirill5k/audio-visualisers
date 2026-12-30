// The controls that every page about a whole mix has: its title and number with
// their examples, the size and position of the text, and the tempo.
import { TEXT_DEFAULTS } from './mix-frame.js';
import { BPM_RANGE } from './mix-model.js';

const $ = id => document.getElementById(id);
const TEXT_KEYS = ['durationSize', 'durationShift', 'numberSize', 'numberShift', 'nameSize', 'nameShift'];
const AUTO_SIZE = 22;                     // where a slider stands while the size follows the setlist

/** Wires the mix's title and number, and the buttons that fill a field with its
 * example. `clear` empties both, for when the audio file they describe leaves. */
export function connectMixTitles(player, settings) {
  const { bind } = player, keys = ['mixTitle', 'mixNumber'];
  for (const key of keys) bind(key, 'input', event => {
    if (player.locked) return;
    settings[key] = event.target.value;
    player.invalidate();
  });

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

  for (const id of [...keys, 'setlistInput']) bind(`${id}Example`, 'click', () => { if (!player.locked) useExample($(id)); });
  return { clear() { for (const key of keys) settings[key] = $(key).value = ''; } };
}

/** `names()` says where the playing track's number and name stand now (see textOf in
 * mix-frame.js), `readouts()` what the scene knows about the tempo. */
export function connectMixControls(player, settings, { names, readouts }) {
  const { bind } = player, titles = connectMixTitles(player, settings);

  /** Shows a setting's value in its control. */
  function put(key, value) {
    const input = $(key);
    if (input.type === 'checkbox') { input.checked = value; return; }
    input.value = String(value);
    if ($(key + 'Value')) $(key + 'Value').textContent = value + (input.dataset.suffix || '');
  }

  // ── Text ──────────────────────────────────────────────────────────────────
  /** Times look the same in every visualiser. Track numbers and names stand in
   * different places, so each place keeps its own. */
  const placeOf = key => key.startsWith('duration') ? 'duration' : names();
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

  // ── Tempo ─────────────────────────────────────────────────────────────────
  /** Says which tempo the bars follow: the one entered, or the one detected
   * for the track that is playing. */
  function syncTempo() {
    const { bpm, timed, track } = readouts();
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
    titles.clear();
    settings.mixBpm = null; $('mixBpm').value = '';
    $('mixBpm').setAttribute('aria-invalid', 'false');
  }

  return { put, syncText, syncTempo, clearMix };
}
