// Strata Atlas — the mix as a block of sediment. Every track lays down a layer; the
// one that is playing is a landscape on top, and the cut sides show those below it.
import * as THREE from 'three';
import { FRAME } from '../mix-frame.js';
import { mixOf, oncePerMix } from '../mix-grid.js';
import { smooth } from '../mix-model.js';
import { LAYER, LAYER_DEFAULTS, layersOf, spread, viewOf } from '../relief-model.js';
import { inkOf, reliefPicture, toneOf } from '../relief-picture.js';

const { across, along, thick, relief: RELIEF, keep } = LAYER;
const SINK = 7;                           // seconds a finished landscape takes to become a layer
const YAW = .74, CORNERS = [[1, 1], [1, -1], [-1, 1], [-1, -1]], reachOf = ([x, z], yaw) => x * Math.cos(yaw) - z * Math.sin(yaw);
const LIST = { top: 112, clear: 44, gap: 1.27, least: 9 };   // the track names beside the block
const PLACE = `
  // The surface between layer - 1 and layer, across the block and along it.
  float top(int layer, float f, float z) { return texture(uTops, vec3((f * ${across - 1}. + .5) / ${across}., (z * ${along - 1}. + .5) / ${along}., float(layer))).r; }
  float raised(float v) { return pow(sat(v * 1.6 - .1), 1.6); }
  vec3 spot(float f, float y, float z) { return vec3(1. - 2. * f, y, z * 2. - 1.); }
  // Height of the ground under the playing track's landscape.
  float ground(int i, float f, float z) { float mean = extraOf(i).x; return mean + ${keep} * (top(i, f, z) - mean) + uThin * ${thick}; }
  float standing() { return max(uThin, .8) * uHeight; }
`;

export default reliefPicture({
  id: 'strata', name: 'Strata Atlas', names: 'row', word: 'LAYER', bloom: .45,
  create(relief, { settings, board }) {
    const declare = 'uniform sampler2DArray uTops; uniform float uPen, uFirst, uThin, uRise; uniform int uPart;', place = PLACE, now = relief.settling(.16), before = relief.settling(.16);
    const values = { uTops: null, uPen: 0, uFirst: 0, uThin: 1, uRise: 1, uPart: 0 };
    const landscape = warp => relief.sheet({
      nx: 150, ny: 420, declare: `${declare} uniform float uLate, uSink, uUnder; uniform vec3 uBed;`, place, values: { ...values, uWarp: warp.texture, uLate: 0, uSink: 0, uUnder: -1, uBed: new THREE.Vector3() },
      shape: `vec3 shape(vec2 uv, int i) {
        vec2 q = warp(uv.y);
        float f = uv.x, z = mix(uFirst, uPen, uv.y), age = q.x + uLate, lod = log2(max(q.y / 420. * 1.5, 1.)), old = smoothstep(160., 900., age), v = calm(f, age, settle(age, lod));
        float y = ground(uPart, f, z) + ${RELIEF} * mix(standing() * pow(v, 2.2) * 1.7, uThin * raised(v), old);
        vAge = age; vAmp = mix(pow(v, 2.) * 1.2, raised(v), old); vGap = q.y / ((uPen - uFirst) * 620.); vX = vec4(f, z, 0., 0.);
        if (uUnder >= 0.) y = mix(y, top(uPart + 1, f, z), uSink);
        else y = mix(top(uPart, f, z), y, uv.y > .9985 ? 0. : uRise);
        return spot(f, y, z);
      }`,
      shade: `vec3 shade() {
        if (vX.y < uUnder - .002) discard;
        vec3 t = tintAt(vAge);
        // The front edge is a cut, down to the layer below.
        if (uUnder < 0. && vUV.y > .9978) { float up = smoothstep(1., .9978, vUV.y); return t * (.10 + .55 * up * up); }
        float a = sat(vAmp), light = lit(vP), wave = pulse((uPen - vX.y) * 2.4);
        vec3 c = t * (.04 + .30 * light * (a * .8 + .12)) + ramp(t, a) * ruled(vAge, 7., 1.3) * uLines * (.14 + .86 * smoothstep(.02, .45, a)) * (1. + 1.8 * wave);
        return uUnder < 0. ? c : mix(c, uBed * (.05 + .10 * light + line(vX.y * 48., 1.) * .22), uSink);
      }`,
    });
    const fresh = landscape(now), sinking = landscape(before);
    const bed = relief.sheet({
      nx: across, ny: along, declare: `${declare} uniform vec3 uBed;`, place, values: { ...values, uBed: new THREE.Vector3() }, order: 1,
      shape: 'vec3 shape(vec2 uv, int i) { float z = mix(uPen, 1., uv.y); vX.y = z; return spot(uv.x, top(uPart, uv.x, z), z); }',
      shade: 'vec3 shade() { return uBed * (.05 + .10 * lit(vP) + line(vX.y * 48., 1.) * .22); }',
    });
    // The cut sides: two along the tracks, one across their starts and one across their ends.
    const side = (along, at, light) => relief.sheet({
      nx: 160, ny: 6, declare, place, values: { ...values }, order: 2,
      shape: `vec3 shape(vec2 uv, int i) {
        float s = uv.x, f = ${along ? at : 's'}, z = ${along ? 's' : at};
        ${along ? 'if (i == uPart) z *= uPen;' : ''}
        float low = top(i, f, z), high = top(i + 1, f, z);
        if (i == uPart) high = mix(low, high, ${along ? 'max(smoothstep(uPen, uPen - .02, z), smoothstep(.97, 1., uPen))' : 'smoothstep(0., .02, uPen)'});
        vX = vec4(s, uv.y, high - low, z);
        return spot(f, mix(low, high, uv.y), z);
      }`,
      shade: `vec3 shade() {
        float n = float(vI), v = vX.y, p = max(fwidth(v), 1e-4), grain = 0., size = sat(vX.z * 6. / uThin);
        for (int j = 0; j < 4; j++) {
          float at = .2 + .2 * float(j) + .05 * sin(vX.x * 9. + n + float(j) * 2.);
          grain = max(grain, (1. - smoothstep(.5 * uScale, 1.3 * uScale, abs(v - at) / p)) * (.30 + .5 * random(n * 7. + float(j))));
        }
        // Layers a few pixels thin show their colour instead of their grain.
        grain *= smoothstep(.16, .07, p);
        vec3 t = toneOf(vI), c = t * (.10 + .26 * size) + ramp(t, .35 + .5 * size) * grain * .62 * uLines;
        c = mix(c, uText * .85, (1. - smoothstep(uScale, 2. * uScale, v / p)) * .75);
        return (c + t * pulse(ageOfTrack(vI) * .09) * .38) * ${light};
      }`,
    });
    const sides = [side(true, '0.', '1.'), side(true, '1.', '.874'), side(false, '0.', '.8')], front = side(false, '1.', '.874');
    const curve = `vec3 curve(float s, int i, inout float alpha, inout vec3 c) {
      float v = calm(s, 0., 0.);
      c = mix(tintAt(0.), uText, sat(v * v * 1.3)); alpha = .5 + .5 * v;
      return spot(s, mix(top(uPart, s, uPen), ground(uPart, s, uPen) + ${RELIEF} * standing() * pow(v, 2.2) * 1.7, uRise) + .004, uPen);
    }`;
    const halo = relief.wire({ pieces: 160, wide: 30, soft: true, declare, place, curve, values: { ...values }, order: 3 }), pen = relief.wire({ pieces: 160, wide: 3, declare, place, curve, values: { ...values }, order: 4 });
    let texture = null;

    function clear() { texture?.dispose(); texture = null; }

    /** Where the names of the layers stand beside the cut, like the log of a drill core. */
    function namesOf({ index, settled, built: { layers }, spectra: { parts } }, { textTop }) {
      // Where there is no room for all names, the oldest one leaves as a new one comes.
      const bottom = textTop - 30, most = Math.max(2, Math.floor((bottom - LIST.top) / (LIST.least * LIST.gap))), listed = parts.slice(0, index + 1).reverse().filter(part => part.number).slice(0, most + 1);
      if (settings.layerNames === false || !listed.length) return [];
      const come = settled(1.2), full = listed.length > most, there = i => i === 0 ? come : full && i === most ? 1 - come : 1, rows = listed.length - 2 + (full ? 0 : come);
      const wanted = settings.layerNameSize ?? LAYER_DEFAULTS.layerNameSize, gap = Math.min(wanted * LIST.gap, (bottom - LIST.top) / Math.max(1, rows)), size = Math.max(LIST.least, Math.min(wanted, gap / 1.12));
      // The names belong to the corner of the block that is furthest right, and stand
      // clear of the others. Drifting never moves them to another corner.
      const { turn } = viewOf(settings, 'strata'), right = CORNERS.reduce((best, corner) => reachOf(corner, YAW + turn) > reachOf(best, YAW + turn) ? corner : best);
      const seen = ([x, z], i) => { const f = x > 0 ? 0 : across - 1, row = z > 0 ? along - 1 : 0; return relief.project(x, (layers.topAt(i, row, f) + layers.topAt(i + 1, row, f)) / 2, z); };
      const corners = listed.map(({ index: i }) => seen(right, i)), clear = listed.map(({ index: i }) => Math.max(...CORNERS.map(corner => seen(corner, i)[0])) + LIST.clear);
      const ys = spread(corners.map(([, y]) => y), listed.map((part, i) => gap * (i === 1 ? come : i === most ? there(i) : 1)), LIST.top, bottom, listed.map((part, i) => there(i)));
      return listed.map((part, i) => ({ part, corner: corners[i], from: clear[i], middle: ys[i], size, alpha: there(i) }));
    }

    return {
      prepare(spectra, { A, mix }) {
        clear();
        const layers = oncePerMix(A, mix, 'strata', () => layersOf(spectra)), data = Uint16Array.from(layers.tops, THREE.DataUtils.toHalfFloat);
        texture = new THREE.DataArrayTexture(data, across, along, layers.layers);
        Object.assign(texture, { format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, unpackAlignment: 1, needsUpdate: true });
        for (const it of [fresh, sinking, bed, ...sides, front, halo, pen]) it.set({ uTops: texture, uThin: layers.scale });
        return { layers, extra: (part, i) => [layers.means[i], 0, 0, 0] };
      },
      camera({ time, index, share, built, end, drift }) {
        const means = built?.layers.means || [0, 1.6], all = means.at(-1), high = built ? mixOf(means[index], means[index + 1], share) : all * .6;
        return {
          at: [0, mixOf(high * .62 - .16, all * .5, end), 0], distance: mixOf(7.9, 10.2, Math.max(end, .9 * smooth((high / 1.6 * 20 - 11) / 9))),
          yaw: YAW + .1 * drift * Math.sin(time / 57) + end * .25, pitch: mixOf(.5, .4, end), fov: 23, x: 850, y: 474,
        };
      },
      draw(s) {
        const { index, part, spectra: { parts }, now: g, writing, end, level, glow, rgb } = s, old = parts[index - 1], sink = s.settled(SINK);
        const { pen: at, first } = now.into(part, g), values = { uPart: index, uPen: at, uFirst: first, uRise: s.settled(1.6) }, uBed = old ? toneOf(old, rgb) : rgb.guides;
        fresh.show(values);
        // The finished landscape sinks into its layer while the next one starts on it.
        if (sink < 1) {
          const ends = before.into(old, old.g1);
          sinking.show({ uPart: index - 1, uPen: ends.pen, uFirst: ends.first, uLate: g - old.g1, uSink: sink, uUnder: at, uRise: 1, uBed });
        } else sinking.hide();
        if (sink >= 1 && at < .999) bed.show({ ...values, uBed }); else bed.hide();
        for (const it of sides) it.show(values, index + 1);
        front.show(values, index + (at > .999 ? 1 : 0));
        const seen = (1 - end) * writing;
        halo.show((.1 + .32 * level) * Math.min(1, glow) * seen, values); pen.show(seen, values);
      },
      paint(painter, state, env) {
        if (settings.labels === false) return;
        for (const { corner: [x, y], from, middle, alpha } of state.names = namesOf(state, env)) painter.line(x + 8, y, from - 10, middle, 1, env.palette.rgb.guides, .3 * alpha);
      },
      write({ names, index, spectra: { parts } }, { palette }) {
        const room = names.length && board.measure('0'.repeat(Math.max(2, String(parts.length).length)), { size: names[0].size, weight: 600 }) + names[0].size * .8;
        for (const { part, from, middle, size, alpha } of names) {
          if (from + room > FRAME.right - 60) continue;
          const y = middle + size * .36, playing = part.index === index, style = { size, weight: playing ? 600 : 500, color: playing ? palette.text : palette.guides };
          board.text(String(part.number).padStart(2, '0'), from, y, { size, weight: 600, color: inkOf(part, palette.rgb), alpha, moves: true });
          board.text(board.fit(part.title, FRAME.right - from - room, style), from + room, y, { ...style, alpha, moves: true });
        }
      },
      rest(line) {
        const high = 1;
        for (const y of [0, .25, .5, .75, high]) line([[-1, y, 1], [1, y, 1], [1, y, -1]], y % 1 ? .5 : 1);
        line([[-1, high, 1], [-1, high, -1], [1, high, -1]]);
        for (const [x, z] of [[-1, 1], [1, 1], [1, -1]]) line([[x, 0, z], [x, high, z]]);
      },
      dispose: clear,
    };
  },
});
