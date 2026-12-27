// Polaris Atlas — the mix as a long exposure of the night sky. Every star is a
// note; its trail is how loud that note was, all through the mix.
import { clamp } from '../../atlas-suite/suite-dsp.js';
import { once } from '../../atlas-suite/suite-model.js';
import { GRID_ROWS } from '../../atlas-suite/suite-analysis-core.js';
import { createInk } from '../gpu-lines.js';
import { FRAME, paintPen } from '../mix-frame.js';
import { blur, gridOf, fewestBars, mixOf, oncePerMix, randomFrom, stretchesOf } from '../mix-grid.js';
import { levelAt, smooth } from '../mix-model.js';

const TAU = Math.PI * 2;
const POLE = [1130, 452], REACH = 1420, STARS = 620, SWEEP = 1.75;   // farthest corner, and radians the sky turns in a mix
const PART_BARS = [1, 2, 4, 8, 16, 32], MOST_PARTS = 256;
// The notes, 40 Hz to 14 kHz: four rows of the analysis make one note a star
// flares on, and two of them one of the finer notes its trail follows.
const FIRST_ROW = 24, NOTES = 51, FINE = NOTES * 2, POOL = 4;
const BASE = 956, RISE = 128, HILL = 481, BLINK = 6;                 // the hills, and seconds the shutter is closed between tracks

/** Bass turns close to the pole, hats at the rim. */
const pitchAt = radius => clamp((radius / REACH) ** .72 * 1.06 - .02);
/** A note's colour as shares of the low, mid and high colours; `white` is the
 * share of starlight in it. */
function colourAt(pitch, white) {
  const t = smooth(pitch < .3 ? (pitch - .16) / .22 : (pitch - .46) / .24);
  return (pitch < .3 ? [1 - t, t, 0] : [0, 1 - t, t]).map(share => share * (1 - white));
}

/** How loud a note usually is and gets, as bytes: its 12 % and 99.5 % quantiles. */
function measureNotes(A) {
  const counts = new Uint32Array(NOTES * 256), blocks = Math.max(1, Math.floor(A.frames / POOL));
  for (let block = 0; block < blocks; block++) for (let note = 0; note < NOTES; note++) counts[note * 256 + noteByte(A, block, note)]++;
  const quantile = (note, share) => { let value = 0; for (let left = share * blocks; value < 255 && (left -= counts[note * 256 + value]) > 0;) value++; return value; };
  return Array.from({ length: NOTES }, (_, note) => { const low = quantile(note, .12); return { low, range: Math.max(6, quantile(note, .995) - low) }; });
}
/** Loudest of a note's rows in a block of four frames. */
function noteByte(A, block, note) {
  let most = 0;
  for (let frame = block * POOL; frame < (block + 1) * POOL && frame < A.frames; frame++) {
    const at = frame * GRID_ROWS + FIRST_ROW + note * 4;
    for (let row = at; row < at + 4; row++) if (A.grid[row] > most) most = A.grid[row];
  }
  return most;
}

/** Average spectrum of each stretch on the finer notes, measured in deviations
 * from the note's own average through the mix. */
function measureTrails(A, stretches) {
  const power = Float32Array.from({ length: 256 }, (_, value) => 10 ** (value / 25.5 - 10)), out = stretches.map(() => new Float32Array(FINE)), mean = new Float32Array(FINE), deviation = new Float32Array(FINE);
  stretches.forEach(({ start, end }, k) => {
    const from = Math.min(A.frames - 1, Math.round(start * A.frameRate)), to = Math.max(from + 1, Math.min(A.frames, Math.round(end * A.frameRate))), sums = out[k];
    for (let frame = from; frame < to; frame++) for (let fine = 0, row = frame * GRID_ROWS + FIRST_ROW; fine < FINE; fine++, row += 2) sums[fine] += power[A.grid[row]] + power[A.grid[row + 1]];
    for (let fine = 0; fine < FINE; fine++) { sums[fine] = 10 * Math.log10(sums[fine] / (to - from) / 2 + 1e-10); mean[fine] += sums[fine] / stretches.length; }
  });
  for (const sums of out) for (let fine = 0; fine < FINE; fine++) deviation[fine] += (sums[fine] - mean[fine]) ** 2 / stretches.length;
  for (const sums of out) for (let fine = 0; fine < FINE; fine++) sums[fine] = (sums[fine] - mean[fine]) / Math.max(1.5, Math.sqrt(deviation[fine]));
  return out;
}

function makeSky(A, mix) {
  const grid = gridOf(A, mix), stretches = stretchesOf(grid, fewestBars(grid, PART_BARS, MOST_PARTS)), louder = measureTrails(A, stretches);
  const brightness = (k, pitch) => { const at = pitch * (FINE - 1), i = Math.min(FINE - 2, Math.floor(at)); return clamp(.56 + .3 * mixOf(louder[k][i], louder[k][i + 1], at - i)); };
  // Where a trail changes. The shutter closes for a moment between two tracks.
  const knots = [], blink = Math.min(BLINK, A.duration / 800);
  stretches.forEach((stretch, k) => {
    if (k && stretch.first) knots.push({ time: stretch.start - blink, k: k - 1, open: 1 }, { time: stretch.start, k, open: .1 }, { time: stretch.start + blink, k, open: 1 });
    else knots.push({ time: stretch.start, k, open: 1 });
  });
  knots.push({ time: A.duration, k: stretches.length - 1, open: 1 });
  knots.sort((a, b) => a.time - b.time);

  const random = randomFrom(11), trails = createInk(STARS * knots.length), heads = createInk(STARS);
  for (let star = 0; star < STARS; star++) {
    const radius = 16 + (REACH - 16) * Math.sqrt((star + random() * .9) / STARS), angle = star * 2.399963 + random() * .5, pitch = pitchAt(radius), big = random() ** 3.2, shares = colourAt(pitch, .1 + .55 * random());
    knots.forEach(({ time, k, open }, i) => {
      const loud = brightness(k, pitch);
      trails.add(radius, angle, 0, time, shares, (.26 + .5 * big + .5 * loud) * (.42 + .62 * loud) * open, 1 + 1.9 * big + .8 * loud, i < knots.length - 1);
    });
    heads.add(radius, angle, pitch, 0, shares, .42 + .58 * big, 0, true, .3 + .7 * big);
  }

  // The hills are the mix itself, from the left margin to the right.
  const calm = blur(Float32Array.from({ length: 240 }, (_, i) => grid.energy((i + .5) / 240 * A.duration)), 3), xs = new Float32Array(HILL), ys = new Float32Array(HILL);
  for (let i = 0; i < HILL; i++) {
    const x = xs[i] = i / (HILL - 1) * 1920, share = (x - FRAME.left) / (FRAME.right - FRAME.left), at = clamp(share) * 240 - .5, slot = Math.max(0, Math.min(238, Math.floor(at)));
    const beyond = share < 0 ? 1 + share * 3 : share > 1 ? 1 - (share - 1) * 3 : 1;
    ys[i] = BASE - 22 - RISE * mixOf(calm[slot], calm[slot + 1], clamp(at - slot)) * beyond ** 1.2 - 4 * Math.sin(x * .019 + 1) - 2 * Math.sin(x * .053);
  }
  const meteors = grid.parts.slice(1).map((part, i) => {
    const random = randomFrom(300 + i), slope = .35 + 1.1 * random(), length = 230 + 200 * random(), side = random() > .5 ? 1 : -1;
    return { start: part.start, x: 260 + 1400 * random(), y: 110 + 340 * random(), dx: Math.cos(slope) * length * side, dy: Math.sin(slope) * length };
  });
  return { grid, knots: knots.length, xs, ys, meteors, trails: trails.finish(), heads: heads.finish() };
}

export default {
  id: 'polaris', name: 'Polaris Atlas', names: 'row', patch: .85, floor: BASE - 15, shade: { top: 110, bottom: 0, strength: .85 },
  create({ lines }) {
    const turning = 'uniform float uRate;', pole = `vec2(${POLE.map(value => value.toFixed(1))})`;
    const trails = lines.strokes({
      // The band colours are pale; a night sky takes deeper ones.
      defines: { DEEP: '1.35' }, declare: turning, values: { uRate: 0 },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float w) {
        float a = p.y - p.w * uRate;
        c.a *= mix(.8, 1., smoothstep(240., 0., uNow - p.w));
        return ${pole} + p.x * vec2(cos(a), sin(a));
      }`,
    });
    const heads = lines.lights({
      defines: { DEEP: '1.35' }, declare: `${turning} uniform float uNotes[${NOTES}], uReach;`, values: { uRate: 0, uNotes: new Float32Array(NOTES), uReach: 1 },
      place: `vec2 place(vec4 p, vec4 e, inout vec4 c, inout float core, inout float halo) {
        float at = p.z * ${NOTES - 1}., loud = mix(uNotes[int(at)], uNotes[min(${NOTES - 1}, int(at) + 1)], fract(at)), a = p.y - uNow * uRate;
        float flare = loud * loud * min(uPulse, 1.5), young = exp(-uNow * uRate / .2);
        // While there are no trails yet, the stars themselves are the picture.
        float size = (e.z * (7. + 26. * flare) + 4.2) * (1. + .55 * young);
        core = .2 * size;
        halo = uPulse > 0. ? size * uReach : 0.;
        c.a = min(1., c.a * (.62 + .9 * flare + .5 * young));
        return ${pole} + p.x * vec2(cos(a), sin(a));
      }`,
    });
    const notes = new Float32Array(NOTES);
    let sky = null, pictures = [];

    function clear() { for (const picture of pictures) picture.dispose(); pictures = []; sky = null; }

    /** How loud each note is right now, 0 at its quiet end and 1 at its loudest. */
    function listen(A, time) {
      const usual = once(A, 'polaris:notes', () => measureNotes(A)), at = clamp(time * A.frameRate / POOL - .5, 0, Math.max(0, Math.floor(A.frames / POOL) - 1.001)), block = Math.floor(at);
      for (let note = 0; note < NOTES; note++) notes[note] = clamp((mixOf(noteByte(A, block, note), noteByte(A, block + 1, note), at - block) - usual[note].low) / usual[note].range, 0, 1.2);
    }

    function update({ A, time, mix, glow }) {
      if (!A) { trails.hide(); heads.hide(); return { idle: true }; }
      const next = oncePerMix(A, mix, 'polaris', () => makeSky(A, mix));
      if (next !== sky) { clear(); sky = next; pictures = [lines.load(sky.trails), lines.load(sky.heads)]; trails.show(pictures[0]); heads.show(pictures[1]); }
      listen(A, time);
      const uRate = SWEEP / A.duration;
      trails.set({ uRate }); heads.set({ uRate, uNotes: notes, uReach: glow.reach });
      return { part: sky.grid.partAt(time) };
    }

    /** A meteor for every new track. Like any long exposure, the sky keeps its
     * streak for a while. */
    function paintMeteors(p, time, c, glow) {
      const steps = 12, xs = new Float32Array(steps + 1), ys = new Float32Array(steps + 1), fades = new Float32Array(steps + 1);
      for (const { start, x, y, dx, dy } of sky.meteors) {
        const age = (time - start) / 1.1, fresh = clamp(1 - (age - 1) / 3), left = .55 * fresh + .3 * clamp(1 - (time - start) / 100), head = clamp(age);
        if (age < 0 || left <= 0) continue;
        for (let i = 0; i <= steps; i++) { const at = i / steps; xs[i] = x + dx * at * head; ys[i] = y + dy * at * head; fades[i] = at * head < .75 ? at * head / .75 : 1 - .7 * (at * head - .75) / .25; }
        p.polyline(xs, ys, 0, steps + 1, 1.4 + fresh, c.text, left, fades);
        if (age < 1) paintPen(p, x + dx * head, y + dy * head, glow, c.text, .8, { size: glow.dot * .43 });
      }
    }

    function paint(p, s, { A, time, duration, palette, glow }) {
      const c = palette.rgb;
      if (s.idle) {
        for (let radius = 60; radius < REACH; radius += 90) p.ring(...POLE, radius, 1, c.guides, .16);
        p.rect(0, BASE - 20, 1920, 1080 - BASE + 20, [0, 0, 0]); p.line(0, BASE - 20, 1920, BASE - 20, 1, c.guides, .4);
        return;
      }
      if (glow.level > 0) { p.glow(true); p.bloom(...POLE, 26, c.text, .5 * Math.min(1, glow.level)); p.glow(false); }
      p.disk(...POLE, 2.6, [1, 1, 1], .95);
      paintMeteors(p, time, c, glow);
      const { xs, ys } = sky, x = mixOf(FRAME.left, FRAME.right, time / duration), at = x / 1920 * (HILL - 1), slot = Math.min(HILL - 2, Math.floor(at)), y = mixOf(ys[slot], ys[slot + 1], at - slot);
      p.area(xs, ys, 0, HILL, 1080, [0, 0, 0]);
      p.polyline(xs, ys, 0, HILL, 1.6, c.guides, .6);
      p.clip(0, 0, x, 1080); p.polyline(xs, ys, 0, HILL, 2.2, c.low); p.unclip();
      paintPen(p, x, y - 3, glow, c.low, levelAt(A, 0, time));
    }

    return {
      update, paint, dispose: clear,
      meta: () => `${STARS} STARS  ·  ONE NOTE EACH`,
      info: s => s.idle ? { idle: true } : { stars: STARS, knots: sky.knots, points: sky.trails.count, meteors: sky.meteors.length },
    };
  },
};
