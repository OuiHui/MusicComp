import { describe, expect, it } from 'vitest';
import {
  centibelsToGain,
  centsToHz,
  findSf2Preset,
  parseSf2ArrayBuffer,
  parseSf2Blob,
  readSf2SampleSlice,
  resolveSf2Zones,
  timecentsToSec,
} from '../src/audio/sf2Parser';

function strBytes(str: string, padLen?: number): Uint8Array {
  const len = padLen ?? str.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < Math.min(str.length, len); i++) out[i] = str.charCodeAt(i);
  return out;
}

function u32le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function u16le(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}

function i16le(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setInt16(0, n, true);
  return b;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

function makeChunk(id: string, data: Uint8Array): Uint8Array {
  const pad = data.length % 2 === 1 ? [new Uint8Array([0])] : [];
  return concatBytes([strBytes(id, 4), u32le(data.length), data, ...pad]);
}

function makeList(type: string, children: Uint8Array[]): Uint8Array {
  return makeChunk('LIST', concatBytes([strBytes(type, 4), ...children]));
}

function makeGen(oper: number, val: number, isRange = false, hi = 127): Uint8Array {
  return isRange
    ? concatBytes([u16le(oper), new Uint8Array([val, hi])])
    : concatBytes([u16le(oper), i16le(val)]);
}

function buildMinimalSf2(): ArrayBuffer {
  // 200 frames of 16-bit sine wave
  const frames = 200;
  const smpl = new Uint8Array(frames * 2);
  const smplView = new DataView(smpl.buffer);
  for (let i = 0; i < frames; i++) {
    smplView.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * i) / 40) * 16384), true);
  }

  // Preset 0: Grand Test (bank 0, prog 0), bag 0 = global (+50 cb attenuation), bag 1 = inst 0 (keyRange 36..84, coarseTune +1)
  const phdr = concatBytes([
    strBytes('Grand Test', 20), u16le(0), u16le(0), u16le(0), u32le(0), u32le(0), u32le(0),
    strBytes('EOP', 20), u16le(0), u16le(0), u16le(2), u32le(0), u32le(0), u32le(0),
  ]);
  const pbag = concatBytes([
    u16le(0), u16le(0),
    u16le(1), u16le(0),
    u16le(4), u16le(0),
  ]);
  const pgen = concatBytes([
    makeGen(48, 50),            // global initialAttenuation +50 cb
    makeGen(43, 36, true, 84),  // keyRange 36..84
    makeGen(51, 1),             // preset coarseTune +1
    makeGen(41, 0),             // instrument 0
  ]);

  // Instrument 0: two velocity-split zones pointing to sample 0
  const inst = concatBytes([
    strBytes('TestInst', 20), u16le(0),
    strBytes('EOI', 20), u16le(2),
  ]);
  const ibag = concatBytes([
    u16le(0), u16le(0),
    u16le(5), u16le(0),
    u16le(9), u16le(0),
  ]);
  const igen = concatBytes([
    // Zone 0: soft layer vel 0..70, sampleMode=1 (loop), rootKey=60, pan=-250
    makeGen(44, 0, true, 70),
    makeGen(54, 1),
    makeGen(58, 60),
    makeGen(17, -250),
    makeGen(53, 0),
    // Zone 1: loud layer vel 71..127, no loop, initialAttenuation=10, pan=+250
    makeGen(44, 71, true, 127),
    makeGen(48, 10),
    makeGen(17, 250),
    makeGen(53, 0),
  ]);

  const shdr = concatBytes([
    strBytes('Sine40', 20),
    u32le(0), u32le(frames),
    u32le(20), u32le(180),
    u32le(44100),
    new Uint8Array([60, -5]), // originalPitch=60, pitchCorrection=-5
    u16le(0), u16le(1),       // link=0, mono=1
    strBytes('EOS', 20),
    new Uint8Array(26),
  ]);

  const info = makeList('INFO', [makeChunk('INAM', strBytes('UnitTestBank\0'))]);
  const sdta = makeList('sdta', [makeChunk('smpl', smpl)]);
  const pdta = makeList('pdta', [
    makeChunk('phdr', phdr),
    makeChunk('pbag', pbag),
    makeChunk('pmod', new Uint8Array(10)),
    makeChunk('pgen', pgen),
    makeChunk('inst', inst),
    makeChunk('ibag', ibag),
    makeChunk('imod', new Uint8Array(10)),
    makeChunk('igen', igen),
    makeChunk('shdr', shdr),
  ]);

  const riffBody = concatBytes([strBytes('sfbk', 4), info, sdta, pdta]);
  return makeChunk('RIFF', riffBody).buffer as ArrayBuffer;
}

describe('SF2 Parser', () => {
  it('converts SF2 unit helpers accurately', () => {
    expect(timecentsToSec(-12000)).toBeCloseTo(0.001, 4);
    expect(timecentsToSec(0)).toBeCloseTo(1.0, 4);
    expect(timecentsToSec(1200)).toBeCloseTo(2.0, 4);
    expect(centsToHz(6900)).toBeCloseTo(440, 0);
    expect(centibelsToGain(0)).toBeCloseTo(1.0, 5);
    expect(centibelsToGain(60)).toBeCloseTo(0.5012, 3);
  });

  it('parses metadata, presets, global zones, velocity layers, and preset deltas from ArrayBuffer and Blob', async () => {
    const buf = buildMinimalSf2();
    const parsedBuf = parseSf2ArrayBuffer(buf);
    const parsedBlob = await parseSf2Blob(new Blob([buf]));

    for (const parsed of [parsedBuf, parsedBlob]) {
      expect(parsed.name).toBe('UnitTestBank');
      expect(parsed.presets).toHaveLength(1);
      expect(parsed.samples).toHaveLength(1);

      const preset = findSf2Preset(parsed, 0, 0);
      expect(preset).not.toBeNull();
      // Bank fallback to GM bank 0
      expect(findSf2Preset(parsed, 8, 0)?.name).toBe('Grand Test');
      expect(findSf2Preset(parsed, 0, 99)).toBeNull();

      // Out-of-range note produces no zones
      expect(resolveSf2Zones(parsed, preset!, 24, 60)).toHaveLength(0);

      // Soft velocity matches zone 0 (looping, global att 50, coarseTune +1, pan -0.5)
      const soft = resolveSf2Zones(parsed, preset!, 60, 50);
      expect(soft).toHaveLength(1);
      expect(soft[0].sampleMode).toBe(1);
      expect(soft[0].attenuationCb).toBe(50);
      expect(soft[0].coarseTune).toBe(1);
      expect(soft[0].pan).toBeCloseTo(-0.5, 4);
      expect(soft[0].startLoop).toBe(20);
      expect(soft[0].endLoop).toBe(180);

      // Loud velocity matches zone 1 (non-looping, global 50 + inst 10 = 60 cb, pan +0.5)
      const loud = resolveSf2Zones(parsed, preset!, 60, 110);
      expect(loud).toHaveLength(1);
      expect(loud[0].sampleMode).toBe(0);
      expect(loud[0].attenuationCb).toBe(60);
      expect(loud[0].pan).toBeCloseTo(0.5, 4);
    }

    // Verify lazy Blob sample decoding matches ArrayBuffer decoding
    const sBuf = await readSf2SampleSlice(buf, parsedBuf, 0, 40);
    const sBlob = await readSf2SampleSlice(new Blob([buf]), parsedBlob, 0, 40);
    expect(sBuf.length).toBe(40);
    expect(sBlob[10]).toBeCloseTo(0.5, 3);
    expect(sBlob[10]).toBeCloseTo(sBuf[10], 6);
  });

  it('rejects non-SF2 data cleanly', () => {
    const bad = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]).buffer;
    expect(() => parseSf2ArrayBuffer(bad)).toThrow(/SF2|SoundFont/i);
  });
});
