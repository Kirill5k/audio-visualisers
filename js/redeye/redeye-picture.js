// Redeye as a picture for the frame that the Atlas Mix visualisers share (see
// mix-scene.js): the night flight, the route along the top with a stop for every
// track, and the name of the next city above its lights.
import { clamp } from '../atlas-suite/suite-dsp.js';
import { H } from '../atlas-suite/suite-draw.js';
import { FRAME, shortTime } from '../atlas-mix/mix-frame.js';
import { blend, cssOf, levelAt, pagesOf, smooth } from '../atlas-mix/mix-model.js';
import { journeyOf } from './journey.js';
import { createNight, SHOW_TIME } from './night-engine.js';
import { FIELD_OF_VIEW, flightAt, viewOf } from './route.js';

const ROUTE = 84;                         // baseline of the route in the 1920 × 1080 frame
const DARK = .42;                         // how bright the sky stays behind the header
const REST = 200;                         // the moment shown before any audio is loaded, in seconds

/** A quiet city to look at until there is a mix. */
function restingMix() {
  const duration = 600, levelRate = 4, levels = new Uint8Array(duration * levelRate * 3).map((_, i) => [205, 150, 120][i % 3]);
  return { duration, levelRate, levels, store: new Map() };
}

export default {
  id: 'redeye', name: 'Redeye', names: 'row',
  create({ settings, renderer, scene, board }) {
    const night = createNight({ renderer, scene });
    let rest = null;

    function update(env) {
      const { A, palette, textTop } = env, view = viewOf(settings), labels = settings.labels !== false, headers = settings.headers !== false;
      const idle = !A, sound = A || (rest ||= restingMix()), route = journeyOf(sound, idle ? pagesOf(sound, []) : env.mix), time = idle ? REST : env.time;
      const at = flightAt(route, time, view), dawn = smooth((time / route.duration - .90) / .10) ** 1.3;
      // The sky behind the header is darkened, and more so where the city or the
      // light of the morning reaches up to it.
      const horizon = H / 2 * (1 - Math.tan(at.down) / Math.tan(FIELD_OF_VIEW * Math.PI / 360));
      const crowded = Math.max(smooth((430 - at.altitude) / 90) * smooth((at.climb - .8) / .2), smooth((170 - horizon) / 90), .86 * dawn);
      const head = headers && (labels || view.line) ? DARK * (1 - crowded) : 1;
      night.draw({
        route, at, time, rgb: palette.rgb, glow: idle ? { ...env.glow, level: 0 } : env.glow, lamps: view.lamps, beams: view.beams,
        level: idle ? () => 0 : (band, moment) => levelAt(A, band, moment), head, foot: labels ? [(textTop - 6) / H - .10, 0] : [2, 1],
      });
      return { idle, route, at, time, view, sign: !idle && labels && view.next ? signOf(route, at, time, view, env) : null };
    }

    const colorOf = (city, rgb) => blend(city.shares, [rgb.low, rgb.mid, rgb.high]);

    /** The whole flight as a line, with a stop per track and a light where the
     * plane is. */
    function paint(painter, { idle, route, view, sign }, { palette: { rgb }, time, duration }) {
      if (sign) painter.line(sign.x, sign.y + 12, sign.x, sign.foot, 1.3, colorOf(sign.city, rgb), sign.seen * .75);
      if (idle || !view.line || settings.headers === false) return;
      const guide = clamp((settings.gridOpacity ?? .24) / .24, 0, 2), across = moment => FRAME.left + (FRAME.right - FRAME.left) * moment / duration, now = across(time);
      painter.line(now, ROUTE, FRAME.right, ROUTE, 1.2, rgb.guides, .4 * guide);
      painter.line(FRAME.left, ROUTE, now, ROUTE, 1.2, rgb.text, .6 * guide);
      for (const city of route.cities) {
        const reached = city.start <= time;
        painter.disk(across(city.start), ROUTE, reached ? 3.4 : 2.4, reached ? colorOf(city, rgb) : rgb.guides, reached ? 1 : .6);
      }
      painter.disk(FRAME.right, ROUTE, 2.4, rgb.guides, .6);
      painter.disk(now, ROUTE, 5, [1, 1, 1]);
    }

    /** Where the next city's name stands: in the clear sky above its lights. It is
     * gone while the plane is too low for a clear sky, while a light show fills it,
     * and once the city is so close that it lies far below. */
    function signOf(route, at, time, view, { mix }) {
      const next = route.cities.find(city => city.start > time);
      if (!next?.number) return null;
      const left = next.start - time, seen = smooth((370 - left) / 14) * smooth((left - 26) / 12) * at.climb * smooth((at.altitude - 370) / 60);
      const spot = night.project(next.from + 4400);
      if (!(seen > .003) || spot.ahead <= 0 || spot.x < FRAME.left || spot.x > FRAME.right) return null;
      const y = Math.min(spot.y - 62, night.horizonAt(spot.x) - 26), clear = smooth((y - 125) / 25) * (1 - smooth((spot.y - y - 150) / 60));
      const shown = seen * clear * route.drops.reduce((left, drop) => left * (view.beams ? 1 - smooth((time - drop.time + 1.6) / 1.4) * smooth((drop.time + SHOW_TIME - time) / 2) : 1), 1);
      if (!(shown > .003)) return null;
      return { city: next, seen: shown, x: spot.x, foot: spot.y - 6, y, label: `${String(next.number).padStart(2, '0')}   ${mix.chapters[next.chapter].title}` };
    }
    function write({ sign }, { palette }) {
      if (!sign) return;
      const style = { size: 18, color: palette.text }, label = board.fit(sign.label, 1100, style), half = board.measure(label, style) / 2;
      board.text(label, clamp(sign.x, FRAME.left + half, FRAME.right - half), sign.y, { ...style, align: 'center', alpha: sign.seen * .95, moves: true });
    }

    return {
      update, paint, write,
      numberColor: ({ route, time }, { palette }) => cssOf(colorOf(route.cities.findLast(city => city.start <= time), palette.rgb)),
      meta: ({ route }, { mix, duration }) => [mix.titled && `${mix.tracks} ${mix.tracks === 1 ? 'TRACK' : 'TRACKS'}`, shortTime(duration, { forceHours: duration >= 3600 })].filter(Boolean).join('  ·  '),
      info: ({ idle, route, at }) => ({
        idle, cities: route.cities.length, drops: route.drops.map(({ time }) => time), kilometres: route.end / 1000, altitude: at.altitude, climb: at.climb, ...night.getInfo(),
      }),
      dispose: night.dispose,
    };
  },
};
