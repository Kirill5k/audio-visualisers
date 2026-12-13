// Star Atlas — spectral landmarks as a scrolling sky, plus a pitch spiral.
import { SUITE_FPS, hzRow, rowHz } from '../suite-analysis-core.js';
import { clamp, lowerBound, noteOf, noteName, formatHz } from '../suite-dsp.js';
import { powerAt, rowsAt, liveTime, readTime } from '../suite-model.js';
import { WHITE } from '../suite-painter.js';
import { LEFT, RIGHT } from '../suite-draw.js';

const SECONDS = 12;
const SKY = { x: 175, y: 140, w: 1020, h: 350 };
const LOW_ROW = hzRow(45), HIGH_ROW = hzRow(15000), FIRST_ROW = Math.ceil(LOW_ROW), ROWS = Math.floor(HIGH_ROW) - FIRST_ROW + 1;
const SPIRAL = { cx: 1478, cy: 322, inner: 26, outer: 168, turns: 7, base: 32.703, steps: 48 };
const TOTAL = SPIRAL.turns * SPIRAL.steps, SIZE = 16384;
const TICKS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const CATALOGUE = { x: 1690, y: 192, pitch: 62 };

const rowY = row => SKY.y + SKY.h * (1 - (row - LOW_ROW) / (HIGH_ROW - LOW_ROW));
const bandOf = hz => hz < 160 ? 'low' : hz < 2500 ? 'mid' : 'high';
// The spectrum falls about 3 dB per octave; this keeps high stars comparable.
const tilted = (db, hz) => db + 3 * Math.log2(hz / 1000);
const spiralHz = k => SPIRAL.base * 2 ** (k / SPIRAL.steps);
const noteAngle = note => -Math.PI / 2 + note / 12 * Math.PI * 2;

export default {
  id: 'star', name: 'Star Atlas', meta: 'LANDMARK STUDY', overviewNumber: 3,
  create({ draw: d }) {
    // Where each step of the spiral sits: one turn per octave, C at the top.
    const sx = new Float32Array(TOTAL + 1), sy = new Float32Array(TOTAL + 1);
    for (let k = 0; k <= TOTAL; k++) {
      const octaves = k / SPIRAL.steps, angle = -Math.PI / 2 + octaves * Math.PI * 2;
      const radius = SPIRAL.inner + (SPIRAL.outer - SPIRAL.inner) * octaves / SPIRAL.turns;
      sx[k] = SPIRAL.cx + Math.cos(angle) * radius; sy[k] = SPIRAL.cy + Math.sin(angle) * radius;
    }
    const amount = new Float32Array(TOTAL + 1), slowAmount = new Float32Array(TOTAL + 1);
    const liveX = new Float32Array(ROWS), liveY = new Float32Array(ROWS);
    for (let i = 0; i < ROWS; i++) liveY[i] = rowY(FIRST_ROW + i);
    let slow = { key: '', lit: 0, chosen: [] }, info = {};

    /** Level of every spiral step (0–1) from a long-window spectrum, which
     * gives the pitch resolution the inner turns need. */
    function spiralLevels(A, power, out) {
      const binHz = A.sampleRate / SIZE, offset = 20 * Math.log10(4 / SIZE), half = SPIRAL.steps * 2, last = SIZE / 2;
      for (let k = 0; k <= TOTAL; k++) {
        const hz = spiralHz(k), a = hz * 2 ** (-1 / half) / binHz, b = hz * 2 ** (1 / half) / binHz;
        let value = 0;
        if (Math.floor(b) > Math.ceil(a)) for (let bin = Math.ceil(a), end = Math.min(last, Math.floor(b)); bin <= end; bin++) value = Math.max(value, power[bin]);
        else { const bin = Math.min(last - 1, Math.floor(hz / binHz)), t = hz / binHz - bin; value = power[bin] + (power[bin + 1] - power[bin]) * t; }
        out[k] = clamp((tilted(10 * Math.log10(value + 1e-30) + offset, hz) + 60) / 46);
      }
      return out;
    }
    /** Brightest partials: local maxima along the spiral, strongest first. */
    function spiralPeaks(levels) {
      const peaks = [];
      for (let k = 2; k < TOTAL - 1; k++) {
        if (levels[k] > .5 && levels[k] >= levels[k - 1] && levels[k] > levels[k + 1] && levels[k] >= levels[k - 2] && levels[k] >= levels[k + 2]) peaks.push(k);
      }
      return peaks.sort((a, b) => levels[b] - levels[a]).slice(0, 9);
    }

    /** Note names to light and the five brightest partials, five times a second. */
    function catalogue(A, time) {
      const at = Math.floor(time * 5 + 1e-6) / 5, key = `${at}`;
      if (slow.key === key && slow.A === A) return slow;
      const power = powerAt(A, at, SIZE), binHz = A.sampleRate / SIZE, offset = 20 * Math.log10(4 / SIZE);
      let lit = 0;
      for (const k of spiralPeaks(spiralLevels(A, power, slowAmount))) lit |= 1 << (((noteOf(spiralHz(k)).midi % 12) + 12) % 12);
      const listed = [];
      for (let bin = Math.ceil(SPIRAL.base / binHz), end = Math.min(SIZE / 2 - 1, Math.floor(spiralHz(TOTAL) / binHz)); bin < end; bin++) {
        if (power[bin] > power[bin - 1] && power[bin] >= power[bin + 1]) {
          const hz = bin * binHz, db = 10 * Math.log10(power[bin] + 1e-30) + offset;
          listed.push({ hz, db, score: tilted(db, hz) });
        }
      }
      listed.sort((a, b) => b.score - a.score);
      const chosen = [];
      for (const peak of listed) {
        if (chosen.every(other => Math.abs(Math.log2(other.hz / peak.hz)) > 1 / 12)) chosen.push(peak);
        if (chosen.length === 5) break;
      }
      return slow = { A, key, lit, chosen };
    }

    function update({ A, time }) {
      if (!A) return info = { idle: true, lit: 0, chosen: [] };
      const stars = A.stars, start = time - SECONDS;
      const first = lowerBound(stars.frame, start * SUITE_FPS, stars.count), last = lowerBound(stars.frame, time * SUITE_FPS + 1e-7, stars.count);
      const read = readTime(time);
      const visible = lowerBound(stars.frame, read * SUITE_FPS + 1e-7, stars.count) - lowerBound(stars.frame, (read - SECONDS) * SUITE_FPS, stars.count);
      const { lit, chosen } = catalogue(A, time);
      info = { stars: visible, lit, brightest: chosen.map(peak => ({ hz: peak.hz, db: peak.db })) };
      return { A, time, start, first, last, visible, lit, chosen, catalogueKey: slow.key };
    }

    function drawGuides(ctx, s) {
      const p = d.palette, { cx, cy, inner, outer } = SPIRAL;
      d.header(ctx, 1, 'CONSTELLATION MAP', LEFT, 1245, s.idle ? 'SPECTRAL LANDMARKS  ·  12-SECOND SKY' : '');
      d.timeAxis(ctx, SKY, SECONDS, { ticks: 4 });
      for (const hz of TICKS) {
        const y = rowY(hzRow(hz));
        d.rule(ctx, SKY.x, y, SKY.x + SKY.w, y, { alpha: .13 });
        d.text(ctx, hz >= 1000 ? `${hz / 1000}k` : `${hz}`, SKY.x - 12, y + 4, { size: 10, align: 'right' });
      }
      d.text(ctx, 'Hz', SKY.x - 12, SKY.y - 8, { size: 9, align: 'right' });
      // The live spectrum stands on the NOW edge, where stars are born from its peaks.
      const edge = SKY.x + SKY.w;
      d.rule(ctx, edge, SKY.y, edge, SKY.y + SKY.h, { color: p.trace, alpha: .32 });
      d.text(ctx, 'LIVE', edge + 50, SKY.y - 8, { size: 9, align: 'right' });

      d.header(ctx, 2, 'PITCH SPIRAL', 1305, RIGHT, 'C1–C8  ·  ONE TURN PER OCTAVE');
      for (let note = 0; note < 12; note++) {
        const c = Math.cos(noteAngle(note)), sn = Math.sin(noteAngle(note));
        d.rule(ctx, cx + c * (inner - 8), cy + sn * (inner - 8), cx + c * (outer + 5), cy + sn * (outer + 5), { alpha: .1 });
      }
      d.curve(ctx, sx, sy, TOTAL + 1, { alpha: .2 });
      d.ring(ctx, cx, cy, 2, { alpha: .5 });
      d.text(ctx, 'BRIGHTEST', CATALOGUE.x, 158, { size: 9 });
      d.text(ctx, 'dBFS', RIGHT, 158, { size: 9, align: 'right' });
      for (let i = 0; i < 5; i++) d.rule(ctx, CATALOGUE.x, CATALOGUE.y + i * CATALOGUE.pitch - 24, RIGHT, CATALOGUE.y + i * CATALOGUE.pitch - 24, { alpha: .2 });
    }

    const layers = [
      { name: 'guides', rect: [96, 92, 1728, 428], order: 'under', key: s => s.idle ? 'idle' : '', draw: drawGuides },
      {
        name: 'count', rect: [840, 102, 407, 18], order: 'over', key: s => s.idle ? '' : `${s.visible}`,
        draw(ctx, s) { if (!s.idle) d.text(ctx, `SPECTRAL LANDMARKS  ·  12-SECOND SKY  ·  ${s.visible} STARS`, 1245, .106 * 1080, { size: 10, align: 'right' }); },
      },
      {
        name: 'notes', rect: [SPIRAL.cx - 204, SPIRAL.cy - 198, 408, 400], order: 'over', key: s => `${s.lit}`,
        draw(ctx, s) {
          for (let note = 0; note < 12; note++) {
            const lit = Boolean(s.lit & (1 << note)), radius = SPIRAL.outer + 19;
            d.text(ctx, noteName(note), SPIRAL.cx + Math.cos(noteAngle(note)) * radius, SPIRAL.cy + Math.sin(noteAngle(note)) * radius + 4, {
              size: 11, align: 'center', color: lit ? d.palette.text : d.palette.guides, alpha: lit ? 1 : .7,
            });
          }
        },
      },
      {
        name: 'catalogue', rect: [CATALOGUE.x - 4, 166, RIGHT - CATALOGUE.x + 8, 5 * CATALOGUE.pitch - 14], order: 'over',
        key: s => s.idle ? '' : s.catalogueKey,
        draw(ctx, s) {
          s.chosen.forEach((peak, i) => {
            const y = CATALOGUE.y + i * CATALOGUE.pitch, note = noteOf(peak.hz);
            d.text(ctx, `${note.name}${note.octave}`, CATALOGUE.x, y, { size: 22, color: d.palette[bandOf(peak.hz)] });
            d.text(ctx, `${formatHz(peak.hz)} Hz`, CATALOGUE.x, y + 18, { size: 10 });
            d.text(ctx, peak.db.toFixed(0).replace('-', '−'), RIGHT, y, { size: 18, align: 'right', color: d.palette.text });
            d.text(ctx, `${note.cents >= 0 ? '+' : '−'}${Math.abs(note.cents)} ¢`, RIGHT, y + 18, { size: 10, align: 'right' });
          });
        },
      },
    ];

    function paint(p, s, { palette }) {
      if (s.idle) return;
      const { A, time, start, first, last } = s, stars = A.stars, c = palette.rgb;
      const xOf = frame => SKY.x + (frame / SUITE_FPS - start) / SECONDS * SKY.w;
      const fade = index => .36 + .64 * (1 - (time - stars.frame[index] / SUITE_FPS) / SECONDS) ** 1.5;
      p.clip(SKY.x, SKY.y - 6, SKY.w + 8, SKY.h + 12);
      // Lines: each landmark reaches for the nearest ones born after it.
      const links = stars.links, pairs = links.length / 2;
      let low = 0, high = pairs;
      while (low < high) { const mid = (low + high) >> 1; if (links[mid * 2] < first) low = mid + 1; else high = mid; }
      for (let k = low; k < pairs && links[k * 2] < last; k++) {
        const a = links[k * 2], b = links[k * 2 + 1];
        if (b >= last) continue;
        const grow = clamp((time - stars.frame[b] / SUITE_FPS) / .22);
        const ax = xOf(stars.frame[a]), ay = rowY(stars.row[a]), bx = xOf(stars.frame[b]), by = rowY(stars.row[b]);
        p.line(ax, ay, ax + (bx - ax) * grow, ay + (by - ay) * grow, .8, grow < 1 ? c.trace : c.guides, (.5 + .4 * (1 - grow)) * fade(a));
      }
      for (let i = first; i < last; i++) {
        const hz = rowHz(stars.row[i]), x = xOf(stars.frame[i]), y = rowY(stars.row[i]);
        const size = clamp((tilted(stars.level[i], hz) + 52) / 40), radius = 1.2 + 3.3 * size * size;
        const color = c[bandOf(hz)], age = time - stars.frame[i] / SUITE_FPS;
        if (age < .45) {
          const flare = 1 - age / .45;
          p.disk(x, y, radius + 11 * flare * flare, color, .3 * flare);
          p.disk(x, y, radius + 1.5 * flare, WHITE, flare);
        }
        p.disk(x, y, radius, color, fade(i));
      }
      p.unclip();

      const edge = SKY.x + SKY.w, live = rowsAt(A, liveTime(time));
      for (let i = 0; i < ROWS; i++) liveX[i] = edge + 2 + clamp((tilted(live[FIRST_ROW + i], rowHz(FIRST_ROW + i)) + 68) / 52) * 46;
      p.polyline(liveX, liveY, 0, ROWS, 1.1, c.trace, .85);

      spiralLevels(A, powerAt(A, liveTime(time), SIZE), amount);
      for (let k = 0; k < TOTAL; k++) {
        const level = Math.max(amount[k], amount[k + 1]);
        if (level < .12) continue;
        p.line(sx[k], sy[k], sx[k + 1], sy[k + 1], .8 + 7.5 * level ** 3, c[bandOf(spiralHz(k))], .1 + .9 * level * level, true);
      }
      for (const k of spiralPeaks(amount)) p.disk(sx[k], sy[k], 2 + 3 * amount[k], WHITE, .55 + .45 * amount[k]);
    }

    return { layers, update, paint, info: () => info };
  },
};
