import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker as NodeWorker } from 'node:worker_threads';
import {
  analyseSuite, buildSuiteFeatures, suiteTransferables, findLandmarks, digitise, orbitAt, rowMapper, hzRow, rowHz, byteToDb,
  GRID_ROWS, GRID_FLOOR_DB, SUITE_FPS, SUITE_FFT_SIZE, HISTOGRAM_BINS, ORBIT_BANDS,
} from '../js/atlas-suite/suite-analysis-core.js';
import { createSuiteAnalysis } from '../js/atlas-suite/suite-analysis.js';
import { createSuiteModel, powerAt, rowsAt, once } from '../js/atlas-suite/suite-model.js';
import { createFFT, lowerBound, noteOf } from '../js/atlas-suite/suite-dsp.js';

const rate = 48000;
const close = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} vs ${expected}`);
const tone = (frequency, seconds, amplitude = .5, from = 0) => Float32Array.from({ length: Math.round(rate * seconds) },
  (_, i) => i / rate >= from ? amplitude * Math.sin(2 * Math.PI * frequency * i / rate) : 0);
const mix = (...signals) => Float32Array.from(signals[0], (_, i) => signals.reduce((sum, signal) => sum + signal[i], 0));
const buffer = channels => ({
  numberOfChannels: channels.length, length: channels[0].length, sampleRate: rate,
  duration: channels[0].length / rate, getChannelData: channel => channels[channel],
});

const KICKS = [.5, 1, 1.5, 2, 2.5, 3, 3.5];
/** 60 Hz bursts with a click on the front, twice a second. */
function kicks(seconds) {
  const pcm = new Float32Array(Math.round(rate * seconds));
  for (const start of KICKS) {
    const first = Math.round(start * rate);
    for (let i = 0; i < rate * .3 && first + i < pcm.length; i++) {
      pcm[first + i] += .7 * Math.sin(2 * Math.PI * 60 * i / rate) * Math.exp(-i / rate * 14)
        + .2 * Math.sin(2 * Math.PI * 3000 * i / rate) * Math.exp(-i / rate * 400);
    }
  }
  return pcm;
}
const study = () => mix(kicks(4), tone(1000, 4, .05), tone(5000, 4, .1, 2));

test('the FFT reads a full-scale sine as 1.0 and the row mapper puts it on its 1/24-octave row', () => {
  const fft = createFFT(4096), re = new Float64Array(4096), im = new Float64Array(4096);
  const frequency = 1000 * rate / 4096 * Math.round(4096 * 1000 / rate) / 1000;   // bin-centred
  for (let i = 0; i < 4096; i++) re[i] = Math.sin(2 * Math.PI * frequency * i / rate) * fft.window[i];
  fft.forward(re, im);
  const power = Float64Array.from({ length: 2049 }, (_, bin) => re[bin] ** 2 + im[bin] ** 2);
  close(Math.sqrt(Math.max(...power)) * fft.magnitudeScale, 1, 1e-6, 'peak magnitude');
  const rows = rowMapper(4096, rate)(power, new Float32Array(GRID_ROWS));
  const loudest = rows.indexOf(Math.max(...rows));
  close(loudest, hzRow(frequency), .6, 'row of the tone');
  close(rows[loudest], 0, .1, 'level of the tone in dBFS');
  close(rowHz(hzRow(440)), 440, 1e-9, 'row and frequency are inverses');
  assert.equal(byteToDb(0), GRID_FLOOR_DB);
  assert.equal(byteToDb(255), 0);
  assert.equal(lowerBound(Float64Array.of(1, 2, 2, 5), 2), 1);
  assert.deepEqual(noteOf(440), { name: 'A', octave: 4, cents: 0, midi: 69 });
});

test('the summary follows kicks, tones and the level of a synthetic mix', () => {
  const left = study(), right = left.slice();
  const summary = analyseSuite([left, right], rate);
  assert.equal(summary.frames, 4 * SUITE_FPS + 1);
  assert.equal(summary.frameRate, SUITE_FPS);
  assert.equal(summary.grid.length, summary.frames * GRID_ROWS);
  close(summary.duration, 4, 1e-9, 'duration');
  assert.ok(summary.peak > .6 && summary.peak < 1.1, `peak ${summary.peak}`);

  // The steady 1 kHz tone at −26 dBFS sits on its row; the 5 kHz tone only after 2 s.
  const at = (seconds, hz) => byteToDb(summary.grid[Math.round(seconds * SUITE_FPS) * GRID_ROWS + Math.round(hzRow(hz))]);
  close(at(1.3, 1000), -26, 1.5, '1 kHz level');
  assert.ok(at(1.3, 5000) < -70, `5 kHz before it starts: ${at(1.3, 5000)}`);
  close(at(3.3, 5000), -20, 1.5, '5 kHz level');

  // D0 (40–80 Hz) rises once per kick and the triggers land on the transients.
  const rises = [...summary.edges[0]].filter((_, index) => index % 2 === 0);
  assert.equal(rises.length, KICKS.length);
  rises.forEach((time, index) => close(time, KICKS[index], .03, `D0 rise ${index}`));
  assert.ok([...summary.edges[0]].every((time, index, all) => index === 0 || time > all[index - 1]), 'edges ascend');
  assert.equal(summary.triggers.length, KICKS.length);
  summary.triggers.forEach((time, index) => close(time, KICKS[index], .004, `trigger ${index}`));
  assert.ok(summary.edges.every(edges => edges instanceof Float64Array && edges.length % 2 === 0));
  assert.equal(summary.edges.length, 8);

  // Low-band cycles read the kick's pitch.
  const loud = [...summary.cycles.frequency].filter((_, index) => summary.cycles.amplitude[index] > .2);
  assert.ok(loud.length > 20, `${loud.length} loud cycles`);
  close(loud.sort((a, b) => a - b)[loud.length >> 1], 60, 2, 'median cycle frequency');
  assert.ok(summary.cycles.time instanceof Float64Array);

  // Landmarks: the 5 kHz tone's entry is one, and every link points forward.
  const { stars } = summary;
  assert.ok(stars.count > 5, `${stars.count} landmarks`);
  assert.ok([...stars.row].some((row, index) => Math.abs(row - hzRow(5000)) < 1 && Math.abs(stars.frame[index] / SUITE_FPS - 2) < .3),
    'a landmark where the 5 kHz tone starts');
  for (let i = 0; i < stars.links.length; i += 2) assert.ok(stars.links[i + 1] > stars.links[i]);
  assert.ok([...stars.frame].every((frame, index, all) => index === 0 || frame >= all[index - 1]), 'landmarks are in time order');

  // Level, onsets and distribution.
  assert.ok(summary.rms[Math.round(.52 * SUITE_FPS)] > summary.rms[Math.round(.4 * SUITE_FPS)] + 12, 'RMS rises on a kick');
  assert.ok(summary.flux[Math.round(.5 * SUITE_FPS) + 1] > summary.flux[Math.round(.9 * SUITE_FPS)] * 4, 'flux peaks on a kick');
  assert.ok(summary.bandDb[0][Math.round(.56 * SUITE_FPS)] > summary.bandDb[0][Math.round(.45 * SUITE_FPS)] + 20, 'low band follows the kick');
  assert.equal(summary.shape.length, HISTOGRAM_BINS);
  close(summary.shape.reduce((sum, value) => sum + value, 0), 1, 1e-4, 'distribution sums to one');
  assert.ok(summary.shape[65] > summary.shape[10], 'most samples are near zero');
  assert.ok([...summary.orbitDb].every(db => Number.isFinite(db) && db % 3 === 0), `orbit references ${[...summary.orbitDb]}`);
  assert.ok(summary.orbitDb[0] > summary.orbitDb[2], 'the low band is the loudest');
  assert.ok(Number.isFinite(summary.bassDb));

  // The first channel now holds the mono mix; every buffer can be transferred once.
  assert.deepEqual(left, right);
  const buffers = suiteTransferables(summary);
  assert.equal(new Set(buffers).size, buffers.length);
  assert.ok(buffers.every(item => item instanceof ArrayBuffer));
});

test('the mono mix is the mean of the first two channels and progress only moves forward', () => {
  const a = tone(220, 1, .5), b = tone(220, 1, -.5);
  const cancelled = analyseSuite([a, b], rate);
  assert.ok(cancelled.rms.every(value => value < -100), 'opposite channels cancel');
  assert.ok(a.every(value => value === 0));
  const builder = buildSuiteFeatures([tone(220, 2, .5)], rate), progress = [];
  let step = builder.next();
  while (!step.done) { progress.push(step.value); step = builder.next(); }
  assert.ok(progress.length > 5);
  assert.ok(progress.every((value, index) => value >= 0 && value <= 1 && (index === 0 || value >= progress[index - 1])));
  assert.equal(progress.at(-1), 1);
  close(step.value.rms[50], 20 * Math.log10(.5 / Math.SQRT2), .1, 'RMS of a sine in dBFS');
  assert.throws(() => analyseSuite([], rate), /channels/);
  assert.throws(() => analyseSuite([new Float32Array(4), new Float32Array(5)], rate), /equal length/);
});

test('very short and silent clips produce empty, finite results', () => {
  const short = analyseSuite([new Float32Array(100)], rate);
  assert.equal(short.frames, 1);
  assert.equal(short.stars.count, 0);
  assert.equal(short.triggers.length, 0);
  assert.ok(short.edges.every(edges => edges.length === 0));
  const silent = analyseSuite([new Float32Array(rate)], rate);
  assert.equal(silent.stars.count, 0);
  assert.ok(silent.grid.every(value => value === 0));
  assert.ok(silent.rms.every(value => value === -120));
  assert.ok([...silent.orbitDb].every(Number.isFinite));
});

/** The whole-grid form of the landmark search the streaming one must match. */
function referenceLandmarks(grid, frames) {
  const RT = 5, RF = 9, total = frames * GRID_ROWS;
  const ranked = new Uint16Array(total), acrossRows = new Uint16Array(total), local = new Uint16Array(total);
  for (let i = 0; i < total; i++) ranked[i] = grid[i] << 8 | (Math.imul(i, 2654435761) >>> 24);
  for (let f = 0; f < frames; f++) for (let r = 0; r < GRID_ROWS; r++) {
    let best = 0;
    for (let k = Math.max(0, r - RF); k <= Math.min(GRID_ROWS - 1, r + RF); k++) best = Math.max(best, ranked[f * GRID_ROWS + k]);
    acrossRows[f * GRID_ROWS + r] = best;
  }
  for (let f = 0; f < frames; f++) for (let r = 0; r < GRID_ROWS; r++) {
    let best = 0;
    for (let k = Math.max(0, f - RT); k <= Math.min(frames - 1, f + RT); k++) best = Math.max(best, acrossRows[k * GRID_ROWS + r]);
    local[f * GRID_ROWS + r] = best;
  }
  const loudest = grid.reduce((a, b) => Math.max(a, b), 0), perDb = 255 / -GRID_FLOOR_DB, found = [];
  for (let f = 1; f < frames - 1; f++) for (let r = Math.ceil(hzRow(45)); r <= Math.floor(hzRow(15000)); r++) {
    const i = f * GRID_ROWS + r;
    if (ranked[i] !== local[i]) continue;
    if (grid[i] + 3 * Math.log2(rowHz(r) / 1000) * perDb < loudest - 50 * perDb) continue;
    let around = 0, count = 0;
    for (let k = Math.max(0, r - 16); k <= Math.min(GRID_ROWS - 1, r + 16); k++) if (Math.abs(k - r) >= 3) { around += grid[f * GRID_ROWS + k]; count++; }
    if (grid[i] - around / count >= 7 * perDb) found.push(f * GRID_ROWS + r);
  }
  return found;
}

test('the streaming landmark search matches a whole-grid search', () => {
  const frames = 90, grid = new Uint8Array(frames * GRID_ROWS);
  let seed = 12345;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  for (let i = 0; i < grid.length; i++) grid[i] = 90 + Math.floor(random() * 40);
  for (let n = 0; n < 160; n++) grid[Math.floor(random() * grid.length)] = 170 + Math.floor(random() * 80);
  const stars = findLandmarks(grid, frames), expected = referenceLandmarks(grid, frames);
  assert.ok(expected.length > 20, `${expected.length} reference landmarks`);
  assert.deepEqual(Array.from(stars.frame, (frame, index) => frame * GRID_ROWS + Math.round(stars.row[index])), expected);
});

test('the Schmitt trigger debounces chatter and short pulses', () => {
  const envelope = new Float32Array(1500).fill(.01);
  const pulse = (from, to, level = 1) => envelope.fill(level, from, to);
  pulse(100, 160); pulse(163, 200);          // a 6 ms gap is closed
  pulse(600, 603);                            // a 6 ms pulse is dropped
  pulse(1000, 1100);
  const edges = digitise(envelope, 500);
  assert.equal(edges.length, 4);
  close(edges[0], .2, .004, 'first rise');
  close(edges[1], .4, .004, 'first fall, across the closed gap');
  close(edges[2], 2, .004, 'second rise');
  assert.equal(digitise(new Float32Array(100), 500).length, 0);
});

test('a band orbit turns at the frequency of the tone inside it', () => {
  const pcm = mix(tone(80, 1, .5), tone(600, 1, .1), tone(9000, 1, .02));
  for (const [band, hz, level] of [[ORBIT_BANDS[0], 80, .5], [ORBIT_BANDS[1], 600, .1], [ORBIT_BANDS[2], 9000, .02]]) {
    const orbit = orbitAt(pcm, pcm, rate, .5, band);
    close(orbit.hz, hz, hz * .01, `${band.name} rotation`);
    close(orbit.level, level, level * .03, `${band.name} radius`);
    close(orbit.largest, level, level * .03, `${band.name} largest radius`);
    assert.equal(orbit.x.length, orbit.count);
    assert.equal(orbit.count, Math.round(band.trail * rate) * band.up + 1);
  }
  const edge = orbitAt(pcm, pcm, rate, 0, ORBIT_BANDS[0]);
  assert.ok(Number.isFinite(edge.hz) && Number.isFinite(edge.level), 'the track start is zero-padded');
});

test('the model measures spectra from the decoded channels without copying them', () => {
  const left = study(), right = left.slice();
  const summary = analyseSuite([left.slice(), right.slice()], rate);
  const A = createSuiteModel(summary, [left, right]);
  assert.equal(A.left, left);
  assert.equal(A.right, right);
  assert.equal(A.frameAt(1), SUITE_FPS);
  assert.equal(A.frameAt(99), summary.frames - 1);
  assert.equal(A.frameAt(-1), 0);
  const power = powerAt(A, 3.3, 16384);
  assert.equal(power.length, 8193);
  assert.equal(powerAt(A, 3.3, 16384), power, 'the same instant is served from the cache');
  const peakBin = power.indexOf(Math.max(...power.subarray(1000)));
  close(peakBin * rate / 16384, 5000, 3, 'spectral peak');
  const rows = rowsAt(A, 1.3);
  close(rows[Math.round(hzRow(1000))], -26, 1.5, 'live 1 kHz level');
  assert.equal(rows.length, GRID_ROWS);
  for (let i = 0; i < 40; i++) powerAt(A, i / 20, SUITE_FFT_SIZE);
  assert.ok(A.spectra.size <= 12, 'spectra are bounded');
  let made = 0;
  assert.equal(once(A, 'value', () => ++made), 1);
  assert.equal(once(A, 'value', () => ++made), 1);
  const mono = createSuiteModel(summary, [left]);
  assert.equal(mono.right, left);
});

class BrowserWorker {
  constructor(url) {
    const source = `import { parentPort } from 'node:worker_threads';
      globalThis.self = { postMessage: (message, transfer) => parentPort.postMessage(message, transfer) };
      await import(${JSON.stringify(url.href)});
      parentPort.on('message', data => self.onmessage({ data }));`;
    this.worker = new NodeWorker(new URL(`data:text/javascript,${encodeURIComponent(source)}`));
    this.worker.on('message', data => this.onmessage?.({ data }));
    this.worker.on('error', error => this.onerror?.({ message: error.message }));
  }
  postMessage(message, transfer) { this.worker.postMessage(message, transfer); }
  terminate() { this.worker.terminate(); }
}

test('the worker analyses a copy, keeps PCM on the main thread and serves clock rows', async () => {
  globalThis.Worker = BrowserWorker;
  const analysis = createSuiteAnalysis();
  try {
    assert.equal(analysis.model, null);
    const left = study(), right = left.map(value => value * .5);
    const input = buffer([left, right]);
    const original = left.slice(), progress = [];
    const info = await analysis.load(input, { onProgress: value => progress.push(value) });
    assert.deepEqual(left, original, 'the decoded channel is untouched');
    assert.equal(info.loaded, true);
    assert.equal(info.fps, 60);
    assert.equal(info.frameCount, 241);
    assert.equal(info.featureFrames, 201);
    assert.equal(info.workerActive, false);
    assert.equal(info.triggers, KICKS.length);
    assert.equal(analysis.buffer, input);
    assert.equal(analysis.duration, 4);
    assert.equal(analysis.sampleRate, rate);
    assert.equal(progress[0], 0);
    assert.equal(progress.at(-1), 1);
    assert.ok(progress.every((value, i) => i === 0 || value >= progress[i - 1]));
    assert.equal(analysis.peaks.length, 16384);
    assert.equal(analysis.rmsPeaks.length, 16384);
    const expected = analyseSuite([Float32Array.from(left, (value, i) => value), right.slice()], rate);
    const A = analysis.model;
    assert.equal(A.left, left);
    assert.equal(A.right, right);
    assert.deepEqual(A.grid, expected.grid);
    assert.deepEqual(A.triggers, expected.triggers);
    assert.deepEqual(A.stars.row, expected.stars.row);
    assert.deepEqual(await analysis.getFrame(90), { frame: 90, time: 1.5 });
    assert.deepEqual(analysis.getCachedFrame(240), { frame: 240, time: 4 });
    assert.equal((await analysis.getRange(0, 240)).length, 241);
    const stale = analysis.getRange(0, 120);
    const rejected = assert.rejects(stale, error => error.name === 'AbortError');
    analysis.reset();
    await rejected;
    assert.equal(analysis.model, A, 'a reset keeps the loaded track');
    assert.ok(analysis.sampleAt(.6, createSignalFrameLike()).lPeak > .1);
    assert.equal(analysis.getLevels(1), null);
  } finally { analysis.dispose(); }
  assert.equal(analysis.getInfo().loaded, false);
  assert.equal(analysis.buffer, null);
  assert.equal(analysis.model, null);
});

function createSignalFrameLike(count = 4096) {
  return { left: new Float32Array(count), right: new Float32Array(count), startSample: 0, lRms: 0, rRms: 0, lPeak: 0, rPeak: 0, correlation: 0 };
}

test('replacing or disposing aborts pending loads; stale worker errors cannot clear the replacement', async () => {
  const workers = [];
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage(message) { this.request = message; }
    terminate() { this.terminated = true; }
  };
  const analysis = createSuiteAnalysis();
  const input = buffer([tone(1000, 1)]);
  const first = analysis.load(input);
  const firstRejected = assert.rejects(first, error => error.name === 'AbortError');
  const second = analysis.load(input);
  const secondRejected = assert.rejects(second, error => error.name === 'AbortError');
  workers[0].onerror({ message: 'late failure' });
  assert.equal(analysis.buffer, input);
  assert.equal(workers[1].terminated, undefined);
  assert.equal(workers[1].request.channels[0].length, input.length);
  assert.notEqual(workers[1].request.channels[0], input.getChannelData(0), 'the worker receives a copy');
  analysis.dispose();
  await Promise.all([firstRejected, secondRejected]);
  assert.ok(workers.every(worker => worker.terminated));
  await assert.rejects(analysis.load(input), /disposed/);
  await assert.rejects(createSuiteAnalysis().load({ numberOfChannels: 0 }), /decoded audio buffer/);
});
