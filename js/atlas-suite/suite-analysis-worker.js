import { createPulseOverviewBuilder } from '../pulse/pulse-analysis-core.js';
import { buildSuiteFeatures, suiteTransferables } from './suite-analysis-core.js';

let generation = 0;
const yieldToMessages = () => new Promise(resolve => setTimeout(resolve, 0));
// Timers in a worker are clamped to a few milliseconds each, which adds up over
// a two-hour mix: report and yield a few times a second, not after every block.
const REPORT_MS = 80;

self.onmessage = async ({ data: message }) => {
  if (message.type !== 'load') return;
  const { id, generation: requestGeneration, channels, sampleRate } = message;
  generation = requestGeneration;
  try {
    let reported = performance.now();
    const report = async progress => {
      if (performance.now() - reported < REPORT_MS) return true;
      self.postMessage({ type: 'progress', id, generation: requestGeneration, progress });
      await yieldToMessages();
      reported = performance.now();
      return generation === requestGeneration;
    };
    // The same Track Overview as every other Atlas variation, from all channels.
    const overview = createPulseOverviewBuilder(channels, sampleRate);
    while (!overview.done) {
      if (!await report(overview.step() * .05)) return;
    }
    // The features need a mono mix only; it is written over the first channel.
    const features = buildSuiteFeatures(channels.slice(0, 2), sampleRate);
    let result = features.next();
    while (!result.done) {
      if (!await report(.05 + result.value * .95)) return;
      result = features.next();
    }
    if (generation !== requestGeneration) return;
    self.postMessage({ type: 'progress', id, generation: requestGeneration, progress: 1 });
    const summary = { ...result.value, ...overview.summary };
    self.postMessage({ type: 'loaded', id, generation: requestGeneration, summary },
      [...suiteTransferables(summary), summary.peaks.buffer, summary.rmsPeaks.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', id, generation: requestGeneration, error: error?.message || String(error) });
  }
};
