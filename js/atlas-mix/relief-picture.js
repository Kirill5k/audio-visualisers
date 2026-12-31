// What a 3D visualiser of Atlas Mix needs around its picture: it follows the mix in
// spectra, looks at it through a camera that can be moved, and ends on a view of the
// whole mix.
import { H, W } from '../atlas-suite/suite-draw.js';
import { countLabel, mixOf } from './mix-grid.js';
import { bassAt, smooth } from './mix-model.js';
import { createRelief } from './relief-engine.js';
import { closing, spectraOf, viewOf } from './relief-model.js';

const DEGREES = 180 / Math.PI, BLOOM = .5;
const ROOM = { share: .945, top: 88 };     // how large pictures are above the text, and the height that stays in place

/** `word` is what the picture calls a track. `create(relief, { settings })` gives:
 * - `prepare(spectra, env)`: what the picture builds once for a mix; its `extra`
 *   gives every track four numbers for the shaders;
 * - `camera(state)`: where the picture is seen from (see `look` in the engine);
 * - `draw(state)`: shows the drawings of a moment;
 * - `rest(line)`: draws the empty picture, with lines through points in space. */
export const reliefPicture = ({ id, name, word, create }) => ({
  id, name, names: 'stack', solid: true,
  create({ settings, renderer, scene }) {
    const relief = createRelief({ renderer, scene }), picture = create(relief, { settings });
    let built = null;

    /** Points the camera. The picture is a little smaller, for the text below it. */
    function look(from, view) {
      const { share, top } = ROOM, { x = W / 2, y = H / 2, fov } = from;
      relief.look({ ...from, x: mixOf(W / 2, x, share), y: mixOf(top, y, share), fov: 2 * DEGREES * Math.atan(Math.tan(fov / 2 / DEGREES) / share) }, view);
    }

    function update(env) {
      const { A, time, duration, mix } = env, view = viewOf(settings, id);
      if (!A) {
        relief.unload(); relief.hide(); built = null;
        look(picture.camera({ time: 0, now: 0, index: 0, share: 0, end: 0, count: 20, drift: 0, rest: true }), view);
        return { idle: true };
      }
      const spectra = spectraOf(A, mix);
      if (relief.loaded !== spectra) { built = picture.prepare?.(spectra, env) || {}; relief.load(spectra, built.extra); }
      const now = Math.min(spectra.end, spectra.at(time)), index = spectra.grid.partAt(time), part = spectra.parts[index];
      const since = time - part.start, length = part.end - part.start;
      const state = {
        time, now, index, part, spectra, built, duration, count: spectra.parts.length, share: Math.max(0, Math.min(1, (now - part.g0) / (part.g1 - part.g0))),
        since, end: closing(duration, time), level: bassAt(A, time), glow: env.glow.level, drift: view.drift, rgb: env.palette.rgb,
        // How visible the pen is: it leaves a track just before the next one starts.
        writing: (index ? smooth(since / .8) : 1) * (index < spectra.parts.length - 1 ? smooth((part.end - time) / .8) : 1),
        // Whatever starts with a track is over before the next one, however short it is.
        settled: seconds => index ? smooth(since / Math.max(.01, Math.min(seconds, length * .8))) : 1,
      };
      look(picture.camera(state), view);
      relief.begin(env, now, index - 1 + state.settled(2));
      picture.draw(state);
      relief.render(env, BLOOM);
      return state;
    }

    function paint(painter, state, env) {
      const { palette, settings } = env;
      if (!state.idle) return;
      const alpha = .3 * Math.min(2, (settings.gridOpacity ?? .24) / .24);
      picture.rest((points, share = 1) => {
        const seen = points.map(point => relief.project(...point));
        painter.polyline(seen.map(([x]) => x), seen.map(([, y]) => y), 0, seen.length, 1, palette.rgb.guides, alpha * share);
      });
    }

    return {
      update, paint,
      meta: state => countLabel(word, state.spectra.parts, state.index),
      dispose() { relief.dispose(); },
      info: state => state.idle ? { idle: true } : { part: state.index, parts: state.count, end: state.end, ...relief.getInfo() },
    };
  },
});

const TAU = Math.PI * 2;
/** Points around a circle, or part of one, that `at(angle)` puts into space. */
export const around = (at, from = 0, to = TAU, steps = 96) => Array.from({ length: steps + 1 }, (_, i) => at(from + (to - from) * i / steps));
