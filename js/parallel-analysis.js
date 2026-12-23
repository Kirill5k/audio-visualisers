// Whole-track analysis on several processor cores. The track is cut into parts,
// workers measure the parts independently, and the last worker to finish joins
// the results. A part comes with some audio from before and after it, so filters
// have settled and windows are full by the time its own results begin; the joined
// result then equals one pass over the whole track.

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** Workers to use: two cores stay free for the page and its audio. */
export function workerCount(cores = globalThis.navigator?.hardwareConcurrency) {
  return clamp(Math.floor(cores || 4) - 2, 1, 12);
}

/** Cuts a track at whole seconds. `to` of the last part is Infinity. Parts are
 * short enough to keep every worker busy to the end, and long enough that the
 * audio they share with their neighbours costs little. */
export function planParts(length, sampleRate, { workers = workerCount(), shortest = 10, longest = 60 } = {}) {
  const duration = length / sampleRate, low = Math.ceil(shortest);
  const seconds = clamp(Math.ceil(duration / (workers * 4)), low, Math.max(low, longest));
  const count = Math.max(1, Math.round(duration / seconds));
  return Array.from({ length: count }, (_, i) => ({ from: i * seconds, to: i === count - 1 ? Infinity : (i + 1) * seconds }));
}

/** First and last (exclusive) of a part's results on a clock of `rate` per
 * second that has `total` of them. */
export function partRange(part, rate, total) {
  return [Math.min(total, Math.round(part.from * rate)), part.to === Infinity ? total : Math.min(total, Math.round(part.to * rate))];
}

/** A part with the samples it needs: `before` and `after` reach past its edges.
 * `start` is where the cut begins in the track, `length` the whole track's. */
export function cutPart(channels, sampleRate, part, { before, after }) {
  const length = channels[0].length;
  const start = Math.max(0, Math.floor(part.from * sampleRate) - Math.ceil(before));
  const end = part.to === Infinity ? length : Math.min(length, Math.ceil(part.to * sampleRate) + Math.ceil(after));
  return { ...part, start, length, sampleRate, channels: channels.map(channel => channel.slice(start, end)) };
}

/** Every buffer behind the typed arrays of a result, for transferring it. */
export function buffersOf(value, found = new Set()) {
  if (ArrayBuffer.isView(value)) found.add(value.buffer);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) buffersOf(item, found);
  return [...found];
}

/** Worker side: answers `measure(part, options)` and `join(results, track, options)`. */
export function serveParts(scope, { measure, join }) {
  scope.onmessage = ({ data: message }) => {
    try {
      const result = message.type === 'part' ? measure(message.part, message.options) : join(message.results, message.track, message.options);
      scope.postMessage({ type: message.type === 'part' ? 'part' : 'joined', index: message.index, result }, buffersOf(result));
    } catch (error) {
      scope.postMessage({ type: 'error', error: error?.message || String(error) });
    }
  };
}

/** Page side. Only the parts being measured are copied, so a two-hour mix is
 * never in memory twice. `extra` travels to `join` with the track's details.
 * Returns the joined result as `promise`; `cancel(error)` stops everything. */
export function runParts({ url, channels, sampleRate, options, extra, before, after, shortest, onProgress, failure = 'Audio analysis failed' }) {
  const parts = planParts(channels[0].length, sampleRate, { shortest });
  const results = new Array(parts.length), workers = [];
  let next = 0, measured = 0, settled = false, settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });

  function finish(outcome, value) {
    if (settled) return;
    settled = true;
    for (const worker of workers) worker.terminate();
    settle[outcome](value);
  }

  function feed(worker) {
    if (next < parts.length) {
      const index = next++, part = cutPart(channels, sampleRate, parts[index], { before, after });
      worker.postMessage({ type: 'part', index, part, options }, buffersOf(part));
    } else if (measured === parts.length) {
      const track = { length: channels[0].length, sampleRate, channelCount: channels.length, ...extra };
      worker.postMessage({ type: 'join', results, track, options }, [...new Set([...buffersOf(results), ...buffersOf(extra)])]);
    } else worker.terminate();
  }

  function receive(worker, message) {
    if (settled) return;
    if (message.type === 'error') { finish('reject', new Error(message.error)); return; }
    if (message.type === 'joined') { finish('resolve', message.result); return; }
    results[message.index] = message.result;
    measured++;
    onProgress?.(measured / parts.length * .97);
    try { feed(worker); } catch (error) { finish('reject', error); }
  }

  try {
    for (let i = 0; i < Math.min(workerCount(), parts.length); i++) {
      const worker = new Worker(url, { type: 'module' });
      workers.push(worker);
      worker.onmessage = ({ data }) => receive(worker, data);
      worker.onerror = event => finish('reject', new Error(event.message || failure));
      worker.onmessageerror = () => finish('reject', new Error(`${failure}: a worker returned unreadable data`));
      feed(worker);
    }
  } catch (error) { finish('reject', error); }
  return { promise, cancel: error => finish('reject', error) };
}
