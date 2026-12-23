import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeAudio, decodePieces, planPieces, readMp3, readWave } from '../js/parallel-decode.js';

/** A 16-bit WAV file whose samples say where they are. */
function wave(seconds, { rate = 8000, channels = 2, extra = 0, chunk = true } = {}) {
  const length = seconds * rate + extra, block = channels * 2, lead = chunk ? 12 : 0, bytes = new Uint8Array(44 + lead + length * block), view = new DataView(bytes.buffer);
  const put = (word, at) => [...word].forEach((letter, i) => { bytes[at + i] = letter.charCodeAt(0); });
  put('RIFF', 0); view.setUint32(4, bytes.length - 8, true); put('WAVEfmt ', 8); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, channels, true); view.setUint32(24, rate, true); view.setUint32(28, rate * block, true); view.setUint16(32, block, true); view.setUint16(34, 16, true);
  if (chunk) { put('LIST', 36); view.setUint32(40, 3, true); }      // an odd size is padded
  put('data', 36 + lead); view.setUint32(40 + lead, length * block, true);
  for (let i = 0; i < length; i++) for (let channel = 0; channel < channels; channel++) view.setInt16(44 + lead + (i * channels + channel) * 2, (i * 7919 + channel * 101) % 60000 - 30000, true);
  return new Blob([bytes]);
}
class Buffer {
  constructor(channels, length, sampleRate) { this.numberOfChannels = channels; this.length = length; this.sampleRate = sampleRate; this.data = Array.from({ length: channels }, () => new Float32Array(length)); }
  getChannelData(channel) { return this.data[channel]; }
  copyToChannel(samples, channel, at) { this.data[channel].set(samples, at); }
}
/** A context that reads 16-bit WAV. Like a browser it converts the rate, here by
 * taking the sample at each position. `spoil` damages a piece it has decoded. */
function context(sampleRate, spoil = null) {
  const calls = [];
  return {
    sampleRate, calls, createBuffer: (channels, length, rate) => new Buffer(channels, length, rate),
    async decodeAudioData(bytes) {
      const view = new DataView(bytes), channels = view.getUint16(22, true), rate = view.getUint32(24, true);
      let at = 36;
      while (view.getUint32(at, false) !== 0x64617461) at += 8 + view.getUint32(at + 4, true) + (view.getUint32(at + 4, true) & 1);
      const length = view.getUint32(at + 4, true) / 2 / channels, count = Math.floor(length * sampleRate / rate), result = new Buffer(channels, count, sampleRate);
      for (let i = 0; i < count; i++) for (let channel = 0; channel < channels; channel++) result.data[channel][i] = view.getInt16(at + 8 + (Math.floor(i * rate / sampleRate + 1e-9) * channels + channel) * 2, true) / 32768;
      const index = calls.push(bytes.byteLength) - 1;
      await new Promise(resolve => setTimeout(resolve, (index * 5) % 7));
      return spoil ? spoil(result, index) ?? result : result;
    },
  };
}
const openWave = async file => readWave(new Uint8Array(await file.slice(0, 65536).arrayBuffer()), file);

test('pieces cover a file once and begin where both sample rates meet', () => {
  for (const [from, to] of [[44100, 48000], [48000, 48000], [44100, 96000], [32000, 48000], [96000, 44100]]) for (const seconds of [61, 417.123, 7200]) {
    const source = { sampleRate: from, length: Math.round(seconds * from) }, { unit, scale, pieces } = planPieces(source, to, 12);
    assert.equal(unit * to, scale * from);
    assert.equal(pieces[0].from, 0);
    assert.equal(pieces.at(-1).to, Infinity);
    assert.ok(pieces.length >= 2 && pieces.at(-1).from < source.length);
    pieces.forEach((piece, i) => {
      assert.equal(piece.from % unit, 0);
      if (i) assert.equal(piece.from, pieces[i - 1].to);
    });
  }
});

test('a WAV file decoded in pieces equals the file decoded whole', async () => {
  for (const [rate, target, channels, extra] of [[8000, 8000, 2, 0], [8000, 12000, 1, 5], [11025, 12000, 2, 3]]) {
    const file = wave(75, { rate, channels, extra }), whole = await context(target).decodeAudioData(await file.arrayBuffer());
    const device = context(target), joined = await decodeAudio(device, file);
    assert.ok(device.calls.length > 2, 'it was cut');
    assert.ok(device.calls.every(size => size < file.size / 2));
    assert.equal(joined.length, whole.length);
    assert.deepEqual(joined.data, whole.data);
  }
});

test('a short or unknown file, or one with a damaged header, is decoded whole', async () => {
  const short = context(8000), file = wave(20);
  await decodeAudio(short, file);
  assert.deepEqual(short.calls, [file.size]);
  const bytes = new Uint8Array(await wave(75).arrayBuffer());
  for (const damage of [
    copy => { copy[0] = 0; },                                        // not RIFF
    copy => { new DataView(copy.buffer).setUint16(20, 85, true); },  // MP3 inside WAV
    copy => { new DataView(copy.buffer).setUint32(52, 0, true); },   // size never written
    copy => { new DataView(copy.buffer).setUint32(52, 0xfffffff0, true); },
  ]) {
    const copy = bytes.slice(); damage(copy);
    assert.equal(await openWave(new Blob([copy])), null);
    let whole = 0;
    await decodeAudio({ sampleRate: 8000, decodeAudioData: async data => { assert.equal(data.byteLength, copy.length); whole++; } }, new Blob([copy]));
    assert.equal(whole, 1);
  }
});

test('pieces that don’t fit together are thrown away and the file is decoded whole', async () => {
  const file = wave(75), expected = await context(8000).decodeAudioData(await file.arrayBuffer());
  const shifted = buffer => { for (const samples of buffer.data) samples.copyWithin(1, 0); };
  for (const spoil of [
    (buffer, index) => { if (index === 2) shifted(buffer); },
    (buffer, index) => index === 1 ? new Buffer(2, buffer.length - 50, 8000) : null,
    (buffer, index) => index === 1 ? new Buffer(1, buffer.length, 8000) : null,
    (buffer, index) => { if (index === 1) throw new Error('unreadable piece'); },
  ]) {
    assert.equal(await decodePieces(context(8000, (buffer, index) => spoil(buffer, index)), await openWave(file)), null);
    const device = context(8000, (buffer, index) => buffer.length === expected.length ? null : spoil(buffer, index));
    assert.deepEqual((await decodeAudio(device, file)).data, expected.data);
    assert.equal(device.calls.at(-1), file.size);
  }
  // What is wrong with a file itself still reaches the page.
  await assert.rejects(decodeAudio({ sampleRate: 8000, async decodeAudioData() { throw new Error('Unable to decode audio data'); } }, new Blob(['no audio here'])), /Unable to decode/);
});

const SIZES = { 9: 417, 14: 1044 };
/** An MP3 file with empty frames, numbered in their last bytes. */
function mp3(count, { info = null, tag = 0, tail = '', mono = false, change = null } = {}) {
  const parts = [];
  if (tag) { const id3 = new Uint8Array(10 + tag); id3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, tag >> 7, tag & 127]); id3.fill(0xff, 10); parts.push(id3); }
  const frame = index => {
    const rate = index % 3 ? 9 : 14, padded = index % 2, bytes = new Uint8Array(SIZES[rate] + padded);
    bytes.set([0xff, 0xfb, rate << 4 | padded << 1, mono ? 0xc0 : 0x40]);
    new DataView(bytes.buffer).setUint32(bytes.length - 4, index);
    change?.(bytes, index);
    return bytes;
  };
  if (info) {
    const bytes = new Uint8Array(1044), view = new DataView(bytes.buffer), at = mono ? 21 : 36;
    bytes.set([0xff, 0xfb, 0xe0, mono ? 0xc0 : 0x40]);
    bytes.set(new TextEncoder().encode('Xing'), at); view.setUint32(at + 4, 15); view.setUint32(at + 8, info.frames ?? count);
    bytes.set(new TextEncoder().encode('LAME3.100'), at + 120);
    const delays = info.delay << 12 | info.padding;
    bytes.set([delays >> 16, delays >> 8 & 255, delays & 255], at + 120 + 21);
    parts.push(bytes);
  }
  for (let i = 0; i < count; i++) parts.push(frame(i));
  parts.push(new TextEncoder().encode(tail));
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.length; }
  return bytes;
}

test('MP3 frames are found between tags, with what the encoder asks to trim', () => {
  const plain = readMp3(mp3(300));
  assert.deepEqual([plain.frames, plain.length, plain.channels, plain.sampleRate], [300, 300 * 1152, 2, 44100]);
  const tagged = readMp3(mp3(300, { tag: 5000, tail: 'TAG' + ' '.repeat(125), info: { delay: 576, padding: 1000 }, mono: true }));
  assert.deepEqual([tagged.frames, tagged.length, tagged.channels, tagged.trimmed.start, tagged.trimmed.end], [300, 300 * 1152 - 1105 - 471, 1, 1105, 471]);
  // Anything but one plain run of frames is left to the browser.
  assert.equal(readMp3(mp3(300, { change: (bytes, i) => { if (i === 200) bytes[3] = 0xc0; } })), null, 'changes to mono');
  assert.equal(readMp3(mp3(300, { change: (bytes, i) => { if (i === 200) bytes[2] |= 4; } })), null, 'changes its rate');
  assert.equal(readMp3(mp3(300, { change: (bytes, i) => { if (i === 200) bytes[0] = 0; } })), null, 'has a gap');
  assert.equal(readMp3(mp3(300, { info: { delay: 576, padding: 1000, frames: 299 } })), null, 'has a wrong frame count');
  assert.equal(readMp3(new Uint8Array(5000)), null);
});

test('every MP3 piece begins on its exact sample, with frames before it to settle the decoder', () => {
  const count = 4000, unit = 147;
  for (const info of [null, { delay: 576, padding: 1000 }, { delay: 1105, padding: 0 }]) {
    const source = readMp3(mp3(count, { info, tag: 300 })), { pieces } = planPieces(source, 48000, 12);
    assert.ok(pieces.length > 4);
    pieces.forEach(({ from, to }, i) => {
      const cut = source.cut(from, to, { unit, before: 64, after: 1005 }), piece = readMp3(new Uint8Array(cut.bytes));
      assert.equal(cut.start % unit, 0);
      assert.equal(piece.length, cut.length, 'the piece says how long it is');
      assert.ok(i ? cut.start <= from - 64 : cut.start === 0);
      assert.ok(i === pieces.length - 1 ? cut.start + cut.length === source.length : cut.start + cut.length >= to + 1005);
      // The number in its last frame tells which one it begins with.
      const opening = new DataView(cut.bytes).getUint32(cut.bytes.byteLength - 4) - piece.frames + 1;
      assert.equal(opening * 1152 + piece.trimmed.start - source.trimmed.start, cut.start);
      if (i) assert.ok(from - (opening * 1152 - source.trimmed.start) >= 12 * 1152);
    });
  }
});
