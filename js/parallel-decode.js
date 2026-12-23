// Decodes long MP3 and WAV files on several processor cores. The browser gives a
// file one core, but decodes several at once, so the file is handed to it as
// pieces that are each a small file of their own. Pieces overlap, every join is
// compared, and on any doubt the file is decoded whole, as it always was.
import { workerCount } from './parallel-analysis.js';

const SHORTEST = 60;                      // seconds; shorter files aren't worth cutting
const PIECE = { shortest: 15, longest: 60 };
const OVERLAP = 1024;                     // samples compared at every join
const SETTLE = 64;                        // samples the browser's rate converter looks around
const TOLERANCE = 2e-4;

/** Decodes a file for `context`, at its sample rate. */
export async function decodeAudio(context, file) {
  try {
    const source = await openSource(file);
    const buffer = source && await decodePieces(context, source);
    if (buffer) return buffer;
  } catch (_) { /* Decoding it whole works, or says what is wrong with the file. */ }
  return context.decodeAudioData(await file.arrayBuffer());
}

async function openSource(file) {
  if (typeof file?.slice !== 'function' || typeof file.arrayBuffer !== 'function') return null;
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const source = readWave(head, file) || (looksLikeMp3(head) ? readMp3(new Uint8Array(await file.arrayBuffer())) : null);
  return source && source.length >= SHORTEST * source.sampleRate ? source : null;
}

const divisor = (a, b) => b ? divisor(b, a % b) : a;

/** Where a file is cut, in its own samples. Positions are multiples of `unit`:
 * there, a sample of the file falls exactly on one of the converted rate, so a
 * piece converts to the very samples it has in the whole. */
export function planPieces(source, sampleRate, workers = workerCount()) {
  const common = divisor(source.sampleRate, sampleRate), unit = source.sampleRate / common, scale = sampleRate / common;
  const seconds = Math.max(PIECE.shortest, Math.min(PIECE.longest, source.length / source.sampleRate / (workers * 3)));
  const step = Math.ceil(seconds * source.sampleRate / unit) * unit, count = Math.max(1, Math.round(source.length / step));
  return { unit, scale, pieces: Array.from({ length: count }, (_, i) => ({ from: i * step, to: i === count - 1 ? Infinity : (i + 1) * step })) };
}

/** Returns the decoded file, or null where the pieces don't fit together. */
export async function decodePieces(context, source, workers = workerCount()) {
  const { sampleRate } = context, { unit, scale, pieces } = planPieces(source, sampleRate, workers);
  if (pieces.length < 2) return null;
  const convert = position => position / unit * scale, reach = Math.ceil(OVERLAP * unit / scale) + SETTLE;
  const heads = [], tails = [];
  let whole = null, failed = false;

  async function decode(index) {
    const { from, to } = pieces[index], last = index === pieces.length - 1;
    const cut = await source.cut(from, to, { unit, before: SETTLE, after: reach });
    const decoded = await context.decodeAudioData(cut.bytes), first = convert(cut.start), begin = convert(from) - first;
    const end = last ? decoded.length : convert(to) - first;
    // A piece of the wrong length would shift everything after it.
    if (decoded.numberOfChannels !== source.channels || Math.abs(decoded.length - cut.length * scale / unit) > 2) return false;
    // The last piece goes first: only it knows how long the result is.
    if (last) whole = context.createBuffer(source.channels, first + decoded.length, sampleRate);
    const channels = Array.from({ length: source.channels }, (_, channel) => decoded.getChannelData(channel));
    heads[index] = channels.map(samples => samples.slice(begin, begin + OVERLAP));
    tails[index] = channels.map(samples => samples.slice(end, end + OVERLAP));
    return () => channels.forEach((samples, channel) => whole.copyToChannel(samples.subarray(begin, end), channel, first + begin));
  }

  const queue = [pieces.length - 1, ...Array.from({ length: pieces.length - 1 }, (_, i) => i)], waiting = [];
  async function work() {
    while (queue.length && !failed) {
      const place = await decode(queue.shift()).catch(() => false);
      if (!place) { failed = true; return; }
      waiting.push(place);
      if (whole) while (waiting.length) waiting.pop()();
    }
  }
  await Promise.all(Array.from({ length: Math.min(workers, pieces.length) }, work));
  if (failed) return null;
  for (let index = 1; index < pieces.length; index++) if (!agree(tails[index - 1], heads[index])) return null;
  return whole;
}

/** Whether two pieces decoded their shared samples alike. */
function agree(tail, head) {
  return tail.every((samples, channel) => {
    const others = head[channel];
    if (samples.length < OVERLAP || others.length < OVERLAP) return false;
    for (let i = 0; i < OVERLAP; i++) if (!(Math.abs(samples[i] - others[i]) <= TOLERANCE)) return false;
    return true;
  });
}

const text = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// ── WAV ──────────────────────────────────────────────────────────────────────

/** A WAV file by its header. Only the pieces being decoded are read from disk. */
export function readWave(head, file) {
  if (head.length < 44 || text(head, 0, 4) !== 'RIFF' || text(head, 8, 4) !== 'WAVE') return null;
  const view = viewOf(head);
  let format = null;
  for (let at = 12; at + 8 <= head.length;) {
    const name = text(head, at, 4), size = view.getUint32(at + 4, true), body = at + 8;
    if (name === 'fmt ' && size >= 16 && body + size <= head.length) format = head.slice(body, body + size);
    if (name === 'data') {
      if (!format) return null;
      const details = viewOf(format), kind = details.getUint16(0, true), channels = details.getUint16(2, true), sampleRate = details.getUint32(4, true), block = details.getUint16(12, true);
      // PCM, floating point, or either of them in the extensible form.
      if (![1, 3, 0xfffe].includes(kind) || !channels || !sampleRate || block !== channels * details.getUint16(14, true) / 8) return null;
      // A recorder that was cut off leaves a size that isn't true.
      if (!size || body + size > file.size) return null;
      const length = Math.floor(size / block);
      return {
        channels, sampleRate, length,
        async cut(from, to, { unit, before, after }) {
          const start = Math.max(0, Math.floor((from - before) / unit) * unit), end = Math.min(length, to + after);
          const samples = new Uint8Array(await file.slice(body + start * block, body + end * block).arrayBuffer());
          const bytes = new Uint8Array(28 + format.length + samples.length), out = viewOf(bytes);
          const write = (word, position) => { for (let i = 0; i < 4; i++) bytes[position + i] = word.charCodeAt(i); };
          write('RIFF', 0); out.setUint32(4, bytes.length - 8, true); write('WAVE', 8);
          write('fmt ', 12); out.setUint32(16, format.length, true); bytes.set(format, 20);
          write('data', 20 + format.length); out.setUint32(24 + format.length, samples.length, true); bytes.set(samples, 28 + format.length);
          return { bytes: bytes.buffer, start, length: end - start };
        },
      };
    }
    at = body + size + (size & 1);
  }
  return null;
}

// ── MP3 ──────────────────────────────────────────────────────────────────────

const FRAME = 1152;                       // samples
const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const RATES = [44100, 48000, 32000];
const DECODER_DELAY = 529;                // samples every decoder adds, trimmed with the encoder's own
// Frames borrow bits from up to 511 bytes before them and overlap the last one.
const WARM_UP = 12;

/** An MPEG-1 Layer III frame header, or null. */
function frameAt(bytes, at) {
  if (at + 4 > bytes.length || bytes[at] !== 0xff || (bytes[at + 1] & 0xfe) !== 0xfa) return null;
  const bitrate = BITRATES[bytes[at + 2] >> 4], sampleRate = RATES[bytes[at + 2] >> 2 & 3];
  if (!bitrate || !sampleRate) return null;
  return { size: Math.floor(144000 * bitrate / sampleRate) + (bytes[at + 2] >> 1 & 1), sampleRate, channels: bytes[at + 3] >> 6 === 3 ? 1 : 2 };
}

/** Length of the ID3 tag a file begins with. */
function tagLength(bytes) {
  if (text(bytes, 0, 3) !== 'ID3') return 0;
  return 10 + (bytes[6] << 21 | bytes[7] << 14 | bytes[8] << 7 | bytes[9]) + (bytes[5] & 16 ? 10 : 0);
}

const looksLikeMp3 = head => text(head, 0, 3) === 'ID3' || Boolean(frameAt(head, 0));

/** The information frame an encoder may write first: how many frames follow and
 * how many samples to trim from either end. */
function readInfo(bytes, at, frame) {
  const tag = at + (frame.channels === 1 ? 21 : 36), view = viewOf(bytes);
  if (text(bytes, at + 36, 4) === 'VBRI') return { frames: 0, start: 0, end: 0 };
  if (tag + 120 + 36 > bytes.length || !['Xing', 'Info'].includes(text(bytes, tag, 4))) return null;
  const flags = view.getUint32(tag + 4), frames = flags & 1 ? view.getUint32(tag + 8) : 0;
  const encoder = tag + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (!['LAME', 'Lavf', 'Lavc'].includes(text(bytes, encoder, 4))) return { frames, start: 0, end: 0 };
  const delays = bytes[encoder + 21] << 16 | bytes[encoder + 22] << 8 | bytes[encoder + 23];
  return { frames, start: (delays >> 12) + DECODER_DELAY, end: frames ? Math.max(0, (delays & 4095) - DECODER_DELAY) : 0 };
}

/** An information frame of our own, which trims `start` samples off a piece. */
function writeInfo(like, frames, start, end) {
  const header = [0xff, 0xfb, 0x90 | like[2] & 0x0c, like[3]], bytes = new Uint8Array(frameAt(Uint8Array.from(header), 0).size), view = viewOf(bytes);
  bytes.set(header);
  const tag = like[3] >> 6 === 3 ? 21 : 36, put = (word, at) => { for (let i = 0; i < word.length; i++) bytes[at + i] = word.charCodeAt(i); };
  put('Info', tag); view.setUint32(tag + 4, 1); view.setUint32(tag + 8, frames);
  put('LAME3.100', tag + 12);
  const delays = (start - DECODER_DELAY) << 12 | (end ? end + DECODER_DELAY : 0);
  bytes[tag + 33] = delays >> 16; bytes[tag + 34] = delays >> 8; bytes[tag + 35] = delays;
  return bytes;
}

/** An MP3 file by its frames, or null if it isn't a plain run of them. */
export function readMp3(bytes) {
  let at = tagLength(bytes);
  const first = frameAt(bytes, at);
  if (!first) return null;
  const info = readInfo(bytes, at, first);
  if (info) at += first.size;
  const offsets = [];
  for (let frame; (frame = frameAt(bytes, at)) && at + frame.size <= bytes.length; at += frame.size) {
    if (frame.sampleRate !== first.sampleRate || frame.channels !== first.channels) return null;
    offsets.push(at);
  }
  // Only other tags may follow the last frame.
  const rest = bytes.length - at;
  if (rest > 0 && !['TAG', 'APE', 'LYR', 'ID3'].includes(text(bytes, at, Math.min(3, rest))) && rest > first.size) return null;
  const count = offsets.length, trimmed = info || { frames: 0, start: 0, end: 0 };
  if (!count || (trimmed.end && trimmed.frames !== count)) return null;
  offsets.push(at);
  return {
    channels: first.channels, sampleRate: first.sampleRate, length: count * FRAME - trimmed.start - trimmed.end, frames: count, trimmed,
    cut(from, to, { unit, before, after }) {
      // Counted from the first frame, a sample of the file is `trimmed.start` later.
      const opening = Math.max(0, Math.floor((from - before - unit + trimmed.start - DECODER_DELAY) / FRAME) - WARM_UP);
      const closing = Math.min(count, Math.ceil((to + after + trimmed.start) / FRAME) + 1), frames = closing - opening;
      const origin = opening * FRAME - trimmed.start;
      // Trimmed so that the piece, too, begins on a multiple of `unit`.
      const trim = from === 0 ? trimmed.start : DECODER_DELAY + ((-(origin + DECODER_DELAY) % unit) + unit) % unit;
      const end = closing === count ? trimmed.end : 0, body = bytes.subarray(offsets[opening], offsets[closing]);
      const lead = trim || end ? writeInfo(bytes.subarray(offsets[opening], offsets[opening] + 4), frames, trim, end) : new Uint8Array(0);
      const piece = new Uint8Array(lead.length + body.length);
      piece.set(lead); piece.set(body, lead.length);
      return { bytes: piece.buffer, start: origin + trim, length: frames * FRAME - trim - end };
    },
  };
}
