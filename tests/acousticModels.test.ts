import { describe, expect, it } from 'vitest';
import {
  buildRealisticPluckBuffer,
  estimateBufferFundamentalHz,
  isAcousticModelActive,
} from '../src/audio/acousticModels';
import { getInstrumentById, INSTRUMENTS } from '../src/core/instruments';

function makeMockAudioContext(sampleRate = 44100): BaseAudioContext {
  return {
    sampleRate,
    createBuffer(channels: number, length: number, sr: number) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        sampleRate: sr,
        length,
        duration: length / sr,
        numberOfChannels: channels,
        getChannelData: (ch: number) => data[ch],
      } as unknown as AudioBuffer;
    },
  } as unknown as BaseAudioContext;
}

describe('Acoustic Synthesis Models', () => {
  it('activates acoustic models for curated real instruments on their default engines', () => {
    const acousticIds = [
      'grand-piano', 'electric-piano', 'harpsichord', 'pipe-organ', 'hammond-organ',
      'celesta', 'vibraphone', 'marimba', 'tubular-bells',
      'nylon-guitar', 'steel-guitar', 'electric-guitar', 'electric-bass', 'concert-harp',
      'violin', 'viola', 'cello', 'contrabass', 'string-ensemble', 'pizzicato',
      'piccolo', 'flute', 'oboe', 'clarinet', 'bassoon', 'alto-sax', 'tenor-sax',
      'trumpet', 'french-horn', 'trombone', 'euphonium', 'tuba',
      'soprano-voice', 'alto-voice', 'tenor-voice', 'bass-voice', 'choir-aah', 'choir-ooh',
      'kalimba', 'koto', 'sitar-pluck', 'steel-drum',
    ];
    for (const id of acousticIds) {
      const inst = getInstrumentById(id);
      expect(isAcousticModelActive(id, inst.patch.engine)).toBe(true);
    }
  });

  it('respects user engine overrides in Sound Lab (e.g. sampler, wavetable, fm4)', () => {
    expect(isAcousticModelActive('violin', 'sampler')).toBe(false);
    expect(isAcousticModelActive('grand-piano', 'wavetable')).toBe(false);
    expect(isAcousticModelActive('nylon-guitar', 'fm4')).toBe(false);
    expect(isAcousticModelActive('trumpet', 'additive')).toBe(false);
    expect(isAcousticModelActive('warm-pad', 'analog')).toBe(false);
    expect(isAcousticModelActive('supersaw-lead', 'analog')).toBe(false);
  });

  it('keeps legacy analog JSON patches compatible with acoustic models', () => {
    expect(isAcousticModelActive('nylon-guitar', 'analog')).toBe(true);
    expect(isAcousticModelActive('pipe-organ', 'analog')).toBe(true);
    expect(isAcousticModelActive('soprano-voice', 'analog')).toBe(true);
  });

  it('keeps all 8 synth engines represented across INSTRUMENTS', () => {
    const engines = new Set(INSTRUMENTS.map((i) => i.patch.engine ?? 'analog'));
    expect(engines).toEqual(new Set(['analog', 'wavetable', 'fm4', 'fm', 'additive', 'pluck', 'formant', 'pad']));
  });

  it('tunes fractional-delay Karplus-Strong plucks accurately across octaves including high notes', () => {
    const ctx = makeMockAudioContext(44100);
    // Test notes where integer rounding previously caused severe sharp/flat tuning errors
    const testFreqs = [110, 220, 440, 659.25, 1046.5, 1318.51];
    for (const targetFreq of testFreqs) {
      const buf = buildRealisticPluckBuffer(ctx, {
        freq: targetFreq,
        durSec: 0.7,
        damping01: 0.72,
        pickPos: 0.19,
        brightness: 0.75,
        decayBase: 0.9965,
      });
      const samples = buf.getChannelData(0);
      let energy = 0;
      for (let i = 0; i < samples.length; i++) {
        expect(Number.isFinite(samples[i])).toBe(true);
        energy += Math.abs(samples[i]);
      }
      expect(energy).toBeGreaterThan(10);

      const estFreq = estimateBufferFundamentalHz(samples, 44100);
      const centsOff = Math.abs(1200 * Math.log2(estFreq / targetFreq));
      expect(centsOff).toBeLessThan(18);
    }
  });

  it('generates finite sitar jawari buzz pluck buffers without clipping/NaN', () => {
    const ctx = makeMockAudioContext(44100);
    const buf = buildRealisticPluckBuffer(ctx, {
      freq: 293.66, // D4
      durSec: 0.9,
      damping01: 0.86,
      pickPos: 0.08,
      brightness: 0.94,
      buzz: 0.75,
      vel01: 0.95,
    });
    const samples = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      expect(Number.isFinite(samples[i])).toBe(true);
      peak = Math.max(peak, Math.abs(samples[i]));
    }
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThanOrEqual(1.05);
  });
});
