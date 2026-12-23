import assert from 'node:assert/strict';
import test from 'node:test';
import { workerCount, planParts, partRange, cutPart, buffersOf, runParts, serveParts } from '../js/parallel-analysis.js';
import { validatePulseAnalysisOptions, pulseMargins, measurePulsePart, joinPulseParts, createPulseFeatureBuilder, createPulseOverviewBuilder } from '../js/pulse/pulse-analysis-core.js';
import { phosphorMargins, measurePhosphorPart, joinPhosphorParts, createPhosphorFeatureBuilder } from '../js/phosphor/phosphor-analysis-core.js';
import { analyseSuite } from '../js/atlas-suite/suite-analysis-core.js';

/** A kick, a bass note, noisy hats and a slow swell, different on each side. */
function music(seconds, rate, extra = 0) {
  const length = Math.round(seconds * rate) + extra, left = new Float32Array(length), right = new Float32Array(length);
  let seed = 7;
  for (let i = 0; i < length; i++) {
    const t = i / rate, beat = t % .48, hat = (t + .24) % .48;
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    const noise = seed / 2 ** 31 * Math.exp(-hat * 60) * .3, kick = Math.sin(2 * Math.PI * (50 * beat + 4 * (1 - Math.exp(-beat * 30)))) * Math.exp(-beat * 9) * .6;
    const bass = Math.sin(2 * Math.PI * 82.4 * t) * .2, pad = Math.sin(2 * Math.PI * (440 + 220 * Math.floor(t % 4)) * t) * .1 * (1 + Math.sin(t / 3));
    left[i] = kick + bass + noise + pad; right[i] = kick + bass - noise * .5 + pad * .4;
  }
  return [left, right];
}
/** The same values, but for rounding. Counts must agree exactly. */
function same(actual, expected, tolerance, name = '') {
  if (ArrayBuffer.isView(expected)) {
    assert.equal(actual.length, expected.length, `${name} length`);
    for (let i = 0; i < expected.length; i++) {
      if (Object.is(actual[i], expected[i]) || Math.abs(actual[i] - expected[i]) <= tolerance * Math.max(1, Math.abs(expected[i]))) continue;
      assert.fail(`${name}[${i}]: ${actual[i]} vs ${expected[i]}`);
    }
  } else if (expected && typeof expected === 'object') {
    for (const key of Object.keys(expected)) same(actual[key], expected[key], tolerance, name ? `${name}.${key}` : key);
  } else if (typeof expected === 'number' && Number.isFinite(expected)) assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${name}: ${actual} vs ${expected}`);
  else assert.deepEqual(actual, expected, name);
}
const cuts = (duration, seconds) => Array.from({ length: Math.floor(duration / seconds) }, (_, i, all) => ({ from: i * seconds, to: i === Math.floor(duration / seconds) - 1 ? Infinity : (i + 1) * seconds }));

test('parts cover every track once, whatever its length and the number of workers', () => {
  for (const [cores, count] of [[undefined, null], [1, 1], [2, 1], [4, 2], [14, 12], [64, 12]]) if (count) assert.equal(workerCount(cores), count);
  for (const rate of [44100, 48000]) for (const length of [1, 5000, rate * 9, rate * 95 + 17, rate * 4321 + 1, rate * 7200]) for (const workers of [1, 3, 12]) for (const shortest of [10, 33.1]) {
    const parts = planParts(length, rate, { workers, shortest });
    assert.equal(parts[0].from, 0);
    assert.equal(parts.at(-1).to, Infinity);
    parts.forEach((part, i) => {
      if (i) assert.equal(part.from, parts[i - 1].to);
      assert.ok(part.from * rate < length);
      if (parts.length > 1) assert.ok(Math.min(part.to, length / rate) - part.from >= shortest / 2);
    });
    for (const clock of [50, 60, rate]) {
      const total = Math.ceil(length / rate * clock);
      let at = 0;
      for (const part of parts) { const [first, last] = partRange(part, clock, total); assert.equal(first, at); assert.ok(last >= first); at = last; }
      assert.equal(at, total);
    }
  }
});

test('a cut copies only the part and its margins', () => {
  const channel = Float32Array.from({ length: 1000 }, (_, i) => i);
  const middle = cutPart([channel, channel], 100, { from: 4, to: 6 }, { before: 50, after: 30 });
  assert.deepEqual([middle.start, middle.length, middle.channels[0].length, middle.channels[1][0], middle.channels[0].at(-1)], [350, 1000, 280, 350, 629]);
  assert.notEqual(middle.channels[0].buffer, channel.buffer);
  const last = cutPart([channel], 100, { from: 8, to: Infinity }, { before: 5000, after: 5000 });
  assert.deepEqual([last.start, last.channels[0].length], [0, 1000]);
  assert.equal(buffersOf({ a: [middle], b: middle.channels[0] }).length, 2);
});

test('Pulse measures the same in one pass and in many parts', () => {
  for (const [rate, extra, options] of [[44100, 123, {}], [48000, 0, { fftSize: 2048, smoothing: .9 }]]) {
    const channels = music(17, rate, extra), config = validatePulseAnalysisOptions(options, rate), track = { length: channels[0].length, sampleRate: rate, channelCount: 2 };
    const builder = createPulseFeatureBuilder(channels, rate, options), overview = createPulseOverviewBuilder(channels, rate);
    while (!builder.done) builder.step(5000);
    while (!overview.done) overview.step();
    const joined = joinPulseParts(cuts(17, 5).map(part => measurePulsePart(cutPart(channels, rate, part, pulseMargins(rate, config)), config)), track, config);
    same(joined.data, builder.timeline.data, 1e-6, 'timeline');
    assert.equal(joined.frames, builder.timeline.frames);
    same(joined.peaks, overview.summary.peaks, 1e-6, 'peaks');
    same(joined.rmsPeaks, overview.summary.rmsPeaks, 1e-6, 'rmsPeaks');
  }
});

test('Phosphor measures the same in one pass and in many parts', () => {
  const rate = 44100, channels = music(19, rate, 77), builder = createPhosphorFeatureBuilder(channels, rate);
  while (!builder.done) builder.step(5000);
  const joined = joinPhosphorParts(cuts(19, 6).map(part => measurePhosphorPart(cutPart(channels, rate, part, phosphorMargins(rate)))), { length: channels[0].length, sampleRate: rate, channelCount: 2 });
  same(joined.data, builder.timeline.data, 1e-5, 'timeline');
  same(joined.bpm, builder.timeline.bpm, 1e-6, 'bpm');
});

test('the Atlas suite measures the same in one pass and in many parts', () => {
  const rate = 44100, channels = music(23, rate, 251), whole = analyseSuite(channels, rate);
  assert.ok(whole.stars.count > 50 && whole.triggers.length > 30 && whole.cycles.time.length > 500);
  for (const seconds of [5, 11]) same(analyseSuite(channels, rate, { parts: cuts(23, seconds) }), whole, 1e-5);
});

test('the Atlas suite measures mono the same in one pass and in many parts', () => {
  const rate = 48000, mono = [music(17, rate)[0]];
  same(analyseSuite(mono, rate, { parts: cuts(17, 8) }), analyseSuite(mono, rate), 1e-5);
});

/** Workers that answer when told to, in any order. */
function fakeWorkers(serve) {
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      this.terminated = false; this.inbox = [];
      this.scope = { postMessage: data => { this.reply = data; } };
      serveParts(this.scope, serve);
      workers.push(this);
    }
    postMessage(data) { assert.equal(this.terminated, false, 'a stopped worker gets no more work'); this.inbox.push(data); }
    terminate() { this.terminated = true; }
    answer() { this.scope.onmessage({ data: this.inbox.shift() }); this.onmessage({ data: this.reply }); }
  };
  return workers;
}
const summing = {
  measure: (part, options) => { const [a, b] = partRange(part, part.sampleRate, part.length); let sum = 0; for (let i = a; i < b; i++) sum += part.channels[0][i - part.start]; return { from: part.from, sum: Float64Array.of(sum * options.gain) }; },
  join: (results, track) => ({ order: results.map(result => result.from), total: results.reduce((sum, result) => sum + result.sum[0], 0), track }),
};
const job = (channel, rest = {}) => runParts({ url: 'x', channels: [channel], sampleRate: 100, options: { gain: 2 }, extra: { note: 'hi' }, before: 20, after: 20, ...rest });

test('the pool joins results in track order once, however the workers finish, and stops them all', async () => {
  const previous = globalThis.Worker;
  try {
    const workers = fakeWorkers(summing), channel = new Float32Array(100 * 400).fill(1), progress = [];
    const run = job(channel, { onProgress: value => progress.push(value) });
    let joins = 0;
    for (let guard = 0; guard < 500; guard++) {
      const busy = workers.filter(worker => !worker.terminated && worker.inbox.length);
      if (!busy.length) break;
      const worker = busy[(guard * 7 + 3) % busy.length];
      if (worker.inbox[0].type === 'join') joins++;
      worker.answer();
    }
    const result = await run.promise;
    assert.equal(joins, 1);
    assert.equal(result.total, 80000);
    assert.deepEqual(result.order, [...result.order].sort((a, b) => a - b));
    assert.deepEqual(result.track, { length: 40000, sampleRate: 100, channelCount: 1, note: 'hi' });
    assert.ok(workers.every(worker => worker.terminated));
    assert.ok(progress.every((value, i) => value <= 1 && (!i || value > progress[i - 1])));
    assert.equal(channel.length, 40000, 'the decoded audio stays with the page');
  } finally { globalThis.Worker = previous; }
});

test('a failed part, a crashed worker and a cancelled job stop every worker and report why', async () => {
  const previous = globalThis.Worker;
  try {
    for (const [stop, message] of [
      [(run, workers) => workers[0].answer(), 'bad part'],
      [(run, workers) => workers[1].onerror({ message: 'out of memory' }), 'out of memory'],
      [(run, workers) => workers[1].onerror({}), 'Audio analysis failed'],
      [run => run.cancel(new Error('replaced')), 'replaced'],
    ]) {
      const workers = fakeWorkers({ measure() { throw new Error('bad part'); }, join: summing.join }), run = job(new Float32Array(100 * 400));
      const rejected = assert.rejects(run.promise, { message });
      stop(run, workers);
      await rejected;
      assert.ok(workers.every(worker => worker.terminated));
      // What was already on its way is ignored.
      workers.at(-1).onmessage({ data: { type: 'part', index: 0, result: {} } });
    }
  } finally { globalThis.Worker = previous; }
});
